"""Same-origin administrator-only API. No session/owner impersonation is accepted."""
import io
import json
import sqlite3
import secrets
from contextlib import ExitStack
from urllib.parse import parse_qs, quote, unquote, urlsplit
from data_control import DataControl, PREFIX, ACTIONS, text
from reviews import ReviewError
from research import ResearchError, stamp, encode
from planning_center import PlanningCenterError


def service(server):
    with server.template_lock:
        if not hasattr(server,'data_control'):
            server.data_control=DataControl(server.settings.data,server.identity)
            if not hasattr(server,'research'):server.research=server.data_control.research
            if not hasattr(server,'reviews'):server.reviews=server.data_control.store
            if not hasattr(server,'planning_center'):server.planning_center=server.data_control.store.pc
        server.data_control.maintenance.start()
        return server.data_control


def filter_page(items,query):
    q=query.get('q',[''])[0].casefold();full=query.get('fullText',['0'])[0] in ('1','true')
    def matches(item):
        if q:
            fields=[item.get('title',''),item.get('name',''),item.get('taskTitle',''),item.get('id',''),item.get('owner',{}).get('name','')]
            if full:fields.extend([item.get('bodyExcerpt',''),item.get('minutesExcerpt',''),item.get('minutesText','')])
            if not any(q in str(v).casefold() for v in fields):return False
        for param,key in (('kind','kind'),('stage','stage'),('status','status'),('partition','partition'),('level','level')):
            value=query.get(param,['all'])[0]
            if value!='all' and item.get(key)!=value:return False
        for param,key in (('department','department'),('accountStatus','accountStatus'),('ownerId','accountId')):
            value=query.get(param,[''])[0]
            if value and item.get('owner',{}).get(key)!=value:return False
        if query.get('overdueOnly',['0'])[0] in ('1','true') and not item.get('overdueDays',0):return False
        effective_date=str(item.get('reviewDate') or item.get('updatedAt') or item.get('createdAt') or '')[:10]
        if query.get('dateFrom') and effective_date<query['dateFrom'][0]:return False
        if query.get('dateTo') and effective_date>query['dateTo'][0]:return False
        return True
    rows=[r for r in items if matches(r)]
    sort=query.get('sort',['updatedAt'])[0]
    if sort not in ('updatedAt','createdAt','title','name','businessVersion','reviewDate','submittedAt','publishedAt','id'):raise ReviewError('排序字段无效。',422)
    rows.sort(key=lambda r:(str(r.get(sort) or ''),r['id']),reverse=query.get('direction',['desc'])[0]!='asc')
    try:page=max(1,int(query.get('page',['1'])[0]));size=min(500,max(1,int(query.get('pageSize',['50'])[0])))
    except ValueError:raise ReviewError('分页参数无效。',422) from None
    return {'items':rows[(page-1)*size:page*size],'total':len(rows),'page':page,'pageSize':size}


def handle(h,parsed,cookie):
    actor=h.server.identity.current(cookie)
    if not actor:return h._error(401,'请登录平台。')
    if parsed.path==PREFIX+'/clients/sync' and h.command=='POST' and not actor['must_change_password']:
        try:
            body=json.loads(h.rfile.read(h._length(1024*1024)))
            if not (h.server.settings.data/'research.sqlite3').is_file():return h._json(200,{'unavailableProjects':[],'purgedProjects':[],'purgedObjectIds':[]})
            return h._json(200,client_sync(service(h.server),actor,body))
        except (ReviewError,ValueError,TypeError) as error:return h._error(getattr(error,'status',422),str(error))
    if actor['role']!='admin' or actor['must_change_password']:return h._error(403,'需要当前有效的平台管理员权限。')
    try:
        svc=service(h.server);svc.actor(actor['id']);accounts=svc.accounts(cookie)
        parts=[x for x in parsed.path[len(PREFIX):].strip('/').split('/') if x]
        read=h.command in ('GET','HEAD');query=parse_qs(parsed.query)
        if len(parts)>=3 and parts[0]=='workbench' and parts[2]=='proxy':
            return workbench_proxy(h,svc,actor,parts[1],query,cookie)
        if len(parts)>=4 and parts[0]=='resources':
            resource='/platform/v2/'+'/'.join(parts[2:])+('?' + parsed.query if parsed.query else '')
            return workbench_proxy(h,svc,actor,parts[1],{'path':[resource]},cookie)
        body={} if read else json.loads(h.rfile.read(h._length(210*1024*1024)))
        if not isinstance(body,dict):raise ReviewError('请求须为对象。',422)
        if parts==['capabilities'] and read:
            return h._json(200,{'actions':list(ACTIONS),'connected':True,'actorId':actor['id']})
        if parts==['snapshot'] and read:return h._json(200,svc.snapshot(actor,accounts))
        if len(parts)==1 and parts[0] in ('tasks','reviews','outputs','trash','events','executions','people') and read:
            snap=svc.snapshot(actor,accounts)
            if parts[0]=='people':
                rows=[]
                for owner in snap['owners']:
                    tasks=[t for t in snap['tasks'] if t['owner']['accountId']==owner['accountId']]
                    reviews=[r for r in snap['reviews'] if r['owner']['accountId']==owner['accountId']]
                    active=[t for t in tasks if not t['unlinked'] and t['stage'] not in ('paused','archived','completed')]
                    rows.append({'id':owner['accountId'],'owner':owner,'activeResearchCount':sum(t['kind']=='research' for t in active),'activePlanningCount':sum(t['kind']=='planning' for t in active),'pendingReviewCount':len({r['taskId'] for r in reviews if r['status']=='pending' and r['isCurrentEffective'] and r['taskId'] in {t['id'] for t in active}}),'overdueCount':sum(t['overdueDays']>0 for t in active),'tasks':tasks,'reviews':reviews})
                return h._json(200,filter_page(rows,query))
            return h._json(200,filter_page(snap[parts[0]],query))
        if parts==['tasks'] and h.command=='POST':
            request_id=body.get('requestId')
            if not request_id:return h._json(201,svc.create(actor,accounts,body))
            with svc.scope(actor,[]) as db:
                existing=db.execute('SELECT * FROM dc_operations WHERE id=?',(request_id,)).fetchone()
                if existing:
                    if existing['actor']!=actor['id'] or existing['payload']!=encode(body):raise ReviewError('请求标识已用于其他创建内容。')
                    result=json.loads(existing['result'])
                else:
                    result=svc.create(actor,accounts,body)
                    db.execute('INSERT INTO dc_operations VALUES(?,?,?,?,?,?,?,?)',(request_id,actor['id'],'create_task',encode(body),'completed',encode(result),stamp(),stamp()))
            return h._json(201,result)
        if parts==['operations','preflight'] and h.command=='POST':return h._json(200,svc.preflight(actor,accounts,body))
        if parts in (['operations'],['operations','commit']) and h.command=='POST':return h._json(202,svc.submit(actor,body))
        if len(parts)==2 and parts[0] in ('operations','executions') and read:
            with svc.store.db() as db:
                row=next((x for x in svc.executions(db,accounts) if x['id']==parts[1]),None)
                if not row:raise ReviewError('执行记录不存在。',404)
                return h._json(200,row)
        if len(parts)==3 and parts[0] in ('operations','executions') and parts[2]=='retry' and h.command=='POST':
            if parts[1].startswith('legacy:'):
                with svc.store.db() as db:
                    run=db.execute('SELECT * FROM dc_legacy_runs WHERE id=?',(parts[1][7:],)).fetchone()
                    if not run:raise ReviewError('旧稿专项执行不存在。',404)
                    if run['status']!='failed':raise ReviewError('当前旧稿清理不属于可重试失败项。')
                    for pid in json.loads(run['targets']):
                        db.execute("UPDATE dc_cleanup SET status='queued' WHERE project=? AND status='failed'",(pid,))
                    db.execute("UPDATE dc_legacy_runs SET status='queued' WHERE id=?",(run['id'],))
                return h._json(202,{'ok':True,'message':'旧稿清理失败项已重新排队。','executionId':parts[1]})
            if parts[1].startswith('cleanup:'):
                with svc.store.db() as db:
                    cursor=db.execute("UPDATE dc_cleanup SET status='queued' WHERE project=? AND status='failed'",(parts[1][8:],))
                    if cursor.rowcount!=1:raise ReviewError('当前清理不属于可重试失败项。')
                return h._json(202,{'ok':True,'message':'失败清理已重新排队。','executionId':parts[1]})
            with svc.store.db() as db:
                op=db.execute('SELECT * FROM dc_operations WHERE id=?',(parts[1],)).fetchone()
                if not op:raise ReviewError('操作不存在。',404)
                payload=json.loads(op['payload']);results=json.loads(op['result']).get('items',[])
                if payload.get('action')=='purge_now':
                    queued=0
                    for target in payload['targets']:
                        queued+=db.execute("UPDATE dc_cleanup SET status='queued' WHERE project=? AND status='failed'",(target['project'],)).rowcount
                    if queued:return h._json(202,{'ok':True,'message':'失败清理已重新排队。','executionId':parts[1]})
                failed={r['targetId'] for r in results if r['status']!='success'}
                targets=[{'id':t['id']} for t in payload['targets'] if t['id'] in failed]
            pf=svc.preflight(actor,accounts,{'action':payload['action'],'targets':targets,'params':payload['params']})
            return h._json(202,svc.submit(actor,{'requestId':body.get('requestId') or secrets.token_hex(16),'preflightId':pf['preflightId'],'reason':payload['reason']}))
        if len(parts)==2 and parts[0]=='tasks' and read:
            with svc.scope(actor,[parts[1]]) as db:
                s,_=svc.source(db,parts[1]);r=svc.task_record(db,parts[1],accounts)
                r['content']=svc.content(db,s);svc.audit(db,actor,parts[1],'view_detail')
                return h._json(200,r)
        if len(parts)>=2 and parts[0]=='workbench':
            pid=parts[1]
            with svc.scope(actor,[pid]) as db:
                s,_=svc.source(db,pid)
                if not read and db.execute('SELECT 1 FROM dc_trash WHERE project=?',(pid,)).fetchone():raise ReviewError('回收中的任务内容冻结，请先恢复。')
                if read:
                    content=svc.content(db,s)
                    if query.get('versionId'):
                        version=query['versionId'][0].split(':')[-1];major,minor=map(int,version.split('.'))
                        row=db.execute('SELECT content FROM wf_business_versions WHERE project=? AND major=? AND minor=?',(pid,major,minor)).fetchone()
                        if not row:raise ReviewError('历史内容不存在。',404)
                        content=json.loads(row[0])
                    return h._json(200,{'taskId':pid,'ownerId':s['owner'],'kind':s['kind'],'concurrencyRevision':svc.revision(db,pid),'content':content})
                if body.get('concurrencyRevision')!=svc.revision(db,pid):raise ReviewError('内容已更新，请核对后保存。')
                before=svc.content(db,s)
                if s['kind']=='research':
                    node=svc.research.node(db,s['owner'],body.get('nodeId'))
                    result=svc.research.write(s['owner'],node['id'],body.get('nodeBody',{}))
                else:result=svc.store.pc.save_section({'id':s['owner'],'role':'user'},pid,body.get('sectionId'),body.get('sectionBody',{}))
                svc.history(db,actor,pid,'workbench',pid,before,svc.content(db,s),body.get('reason','管理员编辑当前内容'))
                svc.audit(db,actor,pid,'edit_meta',after={'action':'编辑当前内容'})
                return h._json(200,result)
        if len(parts)==3 and parts[0] in ('reviews','outputs','versions') and h.command=='POST':
            action={'reviews':'review_correction','outputs':'output_replace','versions':'revision_edit'}[parts[0]]
            target=parts[1]
            if parts[0]=='versions':target=body['taskId']
            pf=svc.preflight(actor,accounts,{'action':action,'targets':[{'id':target,'concurrencyRevision':body.get('concurrencyRevision')}],'params':body})
            # A missing concurrency token is not silently substituted by the current server state.
            if not all(x['eligible'] for x in pf['targets']):raise ReviewError('内容已变化或不支持本次操作，请重新预检。')
            return h._json(202,svc.submit(actor,{'requestId':body.get('requestId') or secrets.token_hex(16),'preflightId':pf['preflightId'],'reason':body.get('reason') or body.get('note','')}))
        if len(parts)==2 and parts[0] in ('reviews','outputs') and read:
            with svc.store.db() as db:pid=svc.resolve_target(db,parts[1])
            with svc.scope(actor,[pid]) as db:
                s,_=svc.source(db,pid)
                if parts[0]=='reviews':r=svc.store.get(s['owner'],parts[1])
                else:
                    p,revision,raw=svc.material(db,parts[1],int(query['revision'][0]) if 'revision' in query else None)
                    r={'publication':p,'revision':revision,'snapshot':raw}
                svc.audit(db,actor,pid,'view_detail')
                return h._json(200,r)
        if len(parts)>=4 and parts[0]=='materials' and parts[2]=='files' and read:
            with svc.store.db() as db:
                f=db.execute('SELECT f.* FROM wf_files f JOIN wf_materials m ON m.id=f.material WHERE f.material=? AND f.id=?',(parts[1],parts[3])).fetchone()
                if not f:raise ReviewError('材料文件不存在。',404)
                return binary(h,f['payload'],f['mime'],f['filename'],query.get('download')==['1'])
        if len(parts)>=2 and parts[0]=='files' and read:
            with svc.store.db() as db:
                f=db.execute('SELECT * FROM research_files WHERE id=?',(parts[1],)).fetchone()
                if not f:raise ReviewError('附件不存在。',404)
                return binary(h,f['payload'],f['mime'],f['filename'],query.get('download')==['1'])
        if len(parts)==3 and parts[0]=='outputs' and parts[2]=='download' and read:
            oid=parts[1]
            with svc.store.db() as db:pid=svc.resolve_target(db,oid)
            with svc.scope(actor,[pid]) as db:
                s,_=svc.source(db,pid)
                if oid.startswith('process:'):
                    f=svc.research.file(s['owner'],oid[17:]) if oid.startswith('process:research:') else svc.store.pc.get_export_file({'id':s['owner'],'role':'user'},pid,oid[8:])
                    return binary(h,f['payload'],f['mime'],f['filename'],True)
                p,rev,raw=svc.material(db,oid,int(query['revision'][0]) if 'revision' in query else None)
                from dossier_material import frozen_output
                frozen = frozen_output(db, rev['material'], raw, download=True)
                if frozen:
                    return binary(h, frozen['payload'], frozen['mime'], frozen['filename'], True)
                file=raw.get('pptxFile') or raw.get('externalFile')
                if not file and raw.get('file'):
                    import re
                    match=re.search(r'/files/([a-f0-9]{32})/',raw['file'])
                    if match:file={'id':match[1]}
                if file:
                    f=db.execute('SELECT * FROM wf_files WHERE material=? AND id=?',(rev['material'],file['id'])).fetchone()
                    if f:return binary(h,f['payload'],f['mime'],f['filename'],True)
                # Preserve exact frozen material when there is no binary formal file.
                return binary(h,encode(raw).encode(),'application/json','formal-output.json',True)
        if parts==['exports','table'] and h.command=='POST':
            view=body.get('view')
            if view not in ('tasks','reviews','outputs','people'):raise ReviewError('导出视图无效。',422)
            if not isinstance(body.get('rowIds'),list) or not body['rowIds']:raise ReviewError('请选择导出范围。',422)
            if view=='people':
                if any(aid not in accounts for aid in body['rowIds']):raise ReviewError('人员范围已变化，请刷新。')
                request_id=body.get('requestId') or secrets.token_hex(16)
                payload={'action':'export_table','targets':[],'params':body,'reason':''}
                with svc.store.db() as db:
                    old=db.execute('SELECT * FROM dc_operations WHERE id=?',(request_id,)).fetchone()
                    if old and (old['actor']!=actor['id'] or old['payload']!=encode(payload)):raise ReviewError('请求标识已用于不同导出。')
                    if not old:db.execute('INSERT INTO dc_operations VALUES(?,?,?,?,?,?,?,?)',(request_id,actor['id'],'export_table',encode(payload),'queued','{}',stamp(),stamp()))
                return h._json(202,{'ok':True,'message':'人员表格导出已受理。','executionId':request_id})
            pf=svc.preflight(actor,accounts,{'action':'export_table','targets':[{'id':x} for x in body['rowIds']],'params':body})
            return h._json(202,svc.submit(actor,{'requestId':body.get('requestId') or secrets.token_hex(16),'preflightId':pf['preflightId'],'reason':''}))
        if parts in (['exports'],['exports','package']) and h.command=='POST':
            pf=svc.preflight(actor,accounts,{'action':'export_package','targets':body.get('targets') or [{'id':x} for x in body.get('taskIds',[])],'params':body})
            return h._json(202,svc.submit(actor,{'requestId':body.get('requestId') or secrets.token_hex(16),'preflightId':pf['preflightId'],'reason':body.get('reason','')}))
        if len(parts)==3 and parts[0]=='exports' and parts[2]=='download' and read:
            with svc.store.db() as db:path=svc.maintenance.download(db,actor,parts[1])
            return binary(h,path.read_bytes(),'application/zip' if path.suffix=='.zip' else 'text/csv; charset=utf-8',path.name,True)
        if parts==['carriers']:
            with svc.store.db() as db:
                if not read:
                    svc.maintenance.register(db,body['path'],body.get('kind','sqlite'),body.get('reason',''))
                    svc.audit(db,actor,'carriers','edit_meta',body.get('reason',''),after={'action':'登记或核对清理载体'})
                svc.maintenance.inventory(db)
                return h._json(200,{'items':[dict(r) for r in db.execute('SELECT * FROM dc_carriers')]})
        if parts==['clients','sync'] and h.command=='POST':return h._json(200,client_sync(svc,actor,body))
        if parts==['legacy-12dim','purge'] and h.command=='POST':
            required_reason=body.get('reason','')
            from reviews import required
            required(required_reason,'清理原因',2000)
            ids=[]
            with svc.store.db() as db:
                import hashlib
                request_id=body.get('requestId') or secrets.token_hex(16)
                digest=hashlib.sha256(encode(body).encode()).hexdigest()
                previous=db.execute('SELECT * FROM dc_legacy_runs WHERE id=?',(request_id,)).fetchone()
                if previous:
                    if previous['actor']!=actor['id'] or previous['digest']!=digest:raise ReviewError('请求标识已用于不同清理内容。')
                    return h._json(202,{'ok':True,'message':'已查询原旧稿清理请求。','executionId':'legacy:'+request_id})
                ids=[r[0] for r in db.execute("SELECT s.project FROM wf_subjects s LEFT JOIN wf_tasks t ON t.project=s.project WHERE s.kind='planning' AND coalesce(t.engine,'')<>'planning_center'")]
                ids+= [r[0] for r in db.execute('SELECT id FROM planning.projects') if r[0] not in ids]
                from data_control_context import move_to_trash
                for pid in ids:
                    move_to_trash(db,pid,actor['id'],required_reason,'legacy_12dim')
                    svc.maintenance.request_purge(db,pid,actor['id'])
                db.execute('INSERT INTO dc_legacy_runs VALUES(?,?,?,?,?,?)',(request_id,actor['id'],encode(ids),'queued',digest,stamp()))
            return h._json(202,{'ok':True,'message':'旧十二维专项清理已受理，可在执行记录核对。','taskIds':ids,'executionId':'legacy:'+request_id})
        raise ReviewError('数据管控操作不存在。',404)
    except (ReviewError,ResearchError,PlanningCenterError) as e:return h._error(e.status,str(e))
    except (ValueError,TypeError,KeyError,RecursionError):return h._error(422,'请求格式或数据结构无效。')
    except (sqlite3.Error,OSError):return h._error(503,'数据管控存储暂不可用，请保留输入后重试。')


def binary(h,payload,mime,name,download=False):
    active=mime in ('text/html','image/svg+xml','application/xhtml+xml')
    h._headers(200,mime,len(payload),(('Content-Disposition',('attachment' if download or active else 'inline')+"; filename*=UTF-8''"+quote(name,safe='')),('Content-Security-Policy',"sandbox; default-src 'none'")))
    if h.command!='HEAD':h.wfile.write(payload)


def client_sync(svc,account,body):
    client=body.get('clientId')
    if not isinstance(client,str) or not 8<=len(client)<=100:raise ReviewError('客户端标识无效。',422)
    with svc.store.db() as db:
        db.execute('INSERT INTO dc_clients VALUES(?,?,?) ON CONFLICT(id,account) DO UPDATE SET seen=excluded.seen',(client,account['id'],stamp()))
        for pid in body.get('cleanedProjects',[]):
            if not isinstance(pid,str):raise ReviewError('清理回执无效。',422)
            db.execute('INSERT OR REPLACE INTO dc_client_receipts VALUES(?,?,?,?)',(client,account['id'],pid,stamp()))
        known=body.get('objectIds',[])
        if not isinstance(known,list) or len(known)>10000 or any(not isinstance(x,str) or len(x)>160 for x in known):raise ReviewError('本机资料标识无效。',422)
        object_projects={};denied=set()
        for identifier in known:
            pid=svc.resolve_target(db,identifier)
            node=db.execute('SELECT project FROM research_nodes WHERE id=?',(identifier,)).fetchone()
            if node:pid=node[0]
            row=db.execute('SELECT owner FROM wf_subjects WHERE project=? UNION ALL SELECT owner FROM research_projects WHERE id=? UNION ALL SELECT owner FROM pc_projects WHERE id=?',(pid,pid,pid)).fetchone()
            if row and (row[0]==account['id'] or account['role']=='admin'):
                db.execute('INSERT OR IGNORE INTO dc_client_projects VALUES(?,?,?)',(client,account['id'],pid))
                object_projects[identifier]=pid
            elif row:object_projects[identifier]=pid;denied.add(pid)
        tracked={r[0] for r in db.execute('SELECT project FROM dc_client_projects WHERE client=? AND account=?',(client,account['id']))}
        recycled=[r[0] for r in db.execute('SELECT project FROM dc_trash') if r[0] in tracked]
        unavailable=set(recycled)|denied
        for pid in tracked:
            current=db.execute('SELECT owner FROM wf_subjects WHERE project=? UNION ALL SELECT owner FROM research_projects WHERE id=? UNION ALL SELECT owner FROM pc_projects WHERE id=?',(pid,pid,pid)).fetchone()
            if current and current[0]!=account['id'] and account['role']!='admin':unavailable.add(pid)
    deleted=[];objects=[]
    with sqlite3.connect(svc.maintenance.ledger) as ledger:
        for pid,raw in ledger.execute('SELECT project,detail FROM receipts'):
            related=json.loads(raw).get('objectIds',[pid])
            if pid in tracked or set(related)&set(known):deleted.append(pid);objects.extend(related)
    unavailable.update(deleted)
    return {'unavailableProjects':list(unavailable),'unavailableObjectIds':[identifier for identifier,pid in object_projects.items() if pid in unavailable]+list(set(objects)),'purgedProjects':deleted,'purgedObjectIds':list(set(objects))}


def discard_history_overlay(db):
    db.execute('ROLLBACK TO management_history_editor')
    db.execute('RELEASE management_history_editor')


def workbench_proxy(h,svc,actor,pid,query,cookie):
    """Explicit task-scoped admin endpoint reusing existing dispatch, not identity impersonation."""
    path=query.get('path',[''])[0];parsed=urlsplit(path)
    import re
    decoded=unquote(parsed.path)
    if (parsed.scheme or parsed.netloc or parsed.fragment or not path.startswith('/platform/v2/')
        or '\\' in decoded or re.search(r'%2f|%5c|%25',parsed.path,re.I)
        or any(part in ('.','..') for part in decoded.split('/')) or any(ord(c)<32 for c in decoded)):
        raise ReviewError('工作台资源地址无效。',422)
    with svc.scope(actor,[pid]) as db, ExitStack() as overlay:
        from reviews import reject_dossier
        s,_=svc.source(db,pid);allowed=False
        reject_dossier(s)
        if h.command not in ('GET','HEAD') and db.execute('SELECT 1 FROM dc_trash WHERE project=?',(pid,)).fetchone():raise ReviewError('回收中的任务内容冻结，请先恢复。')
        version_id=query.get('versionId',[None])[0]
        if version_id and '/reviews/' in parsed.path:raise ReviewError('历史内容编辑不执行当前任务流转。',409)
        if version_id:
            import re
            match=re.fullmatch(re.escape(pid)+r':(\d+)\.(\d+)',version_id)
            if not match:raise ReviewError('历史版本标识无效。',422)
            major,minor=map(int,match.groups())
            row=db.execute('SELECT * FROM wf_business_versions WHERE project=? AND major=? AND minor=?',(pid,major,minor)).fetchone()
            if not row:raise ReviewError('历史版本不存在。',404)
            raw=json.loads(row['content'])
            db.execute('SAVEPOINT management_history_editor')
            # Every exit, including list reads and receipt replays, must restore the live draft.
            overlay.callback(discard_history_overlay,db)
            overlay_version(svc,db,s,raw)
            db.execute("UPDATE wf_subjects SET state='content',major=?,minor=?,archived=0 WHERE project=?",(major,minor,pid))
        collection=parsed.path in ('/platform/v2/research/projects','/platform/v2/planning-center/projects')
        if parsed.path.rstrip('/')=='/platform/v2/reviews' and h.command in ('GET','HEAD'):
            return h._json(200,{'items':svc.store.listing(s['owner'],pid)})
        if collection and h.command in ('GET','HEAD'):
            if s['kind']=='research':
                value=svc.research.workflow(db,dict(db.execute('SELECT * FROM research_projects WHERE id=?',(pid,)).fetchone()))
            else:value=svc.store.pc.get_project({'id':s['owner'],'role':'user'},pid)
            return h._json(200,{'items':[rewrite_resources(value,pid,version_id)]})
        if parsed.path.startswith('/platform/v2/research/') and s['kind']=='research':
            from research_http import handle as dispatch
            prefix='/platform/v2/research/';tail=parsed.path[len(prefix):].split('/')
            allowed=tail[:2]==['projects',pid] and not (len(tail)>2 and tail[2]=='manage')
            if tail[0]=='nodes' and len(tail)>1:allowed=bool(db.execute('SELECT 1 FROM research_nodes WHERE id=? AND project=?',(tail[1],pid)).fetchone())
            if tail[0]=='files' and len(tail)>1:allowed=bool(db.execute('SELECT 1 FROM research_files f JOIN research_nodes n ON n.id=f.node WHERE f.id=? AND n.project=?',(tail[1],pid)).fetchone())
            if tail==['config']:allowed=h.command in ('GET','HEAD')
        elif parsed.path.startswith('/platform/v2/planning-center/') and s['kind']=='planning':
            from planning_center_http import handle as dispatch
            tail=parsed.path[len('/platform/v2/planning-center/'):].split('/')
            allowed=tail[:2]==['projects',pid] and not (len(tail)>2 and tail[2]=='manage')
            if h.command in ('GET','HEAD') and tail[0] in ('meta','layouts','packs','chrome'):allowed=True
        elif parsed.path.startswith('/platform/v2/reviews/'):
            from reviews_http import handle as dispatch
            tail=parsed.path[len('/platform/v2/reviews/'):].split('/')
            allowed=tail[0] in ('subjects','progress') and len(tail)>1 and tail[1]==pid
            if len(tail)==1:
                review=db.execute('SELECT project FROM wf_reviews WHERE id=?',(tail[0],)).fetchone()
                allowed=bool(review and review[0]==pid)
            if len(tail)>=4 and tail[0]=='materials' and tail[2]=='files':
                material=db.execute('SELECT project FROM wf_materials WHERE id=?',(tail[1],)).fetchone()
                allowed=bool(material and material[0]==pid) and h.command in ('GET','HEAD')
        else:raise ReviewError('资源不属于此业务工作台。',403)
        if not allowed:raise ReviewError('工作台仅可操作明确授权任务的内容资源。',403)
        original={k:getattr(h,k) for k in ('_json','_error','_headers','wfile','rfile','_length')};response={};buffer=io.BytesIO()
        def capture_headers(status,mime,length=None,headers=()):response.update(status=status,mime=mime,headers=headers)
        def capture_json(status,value,headers=()):response.update(status=status,value=value,headers=headers)
        h._json=capture_json;h._error=lambda status,message:capture_json(status,{'error':message});h._headers=capture_headers;h.wfile=buffer
        h._data_control_scope={'owner':s['owner'],'actor':actor['id'],'project':pid}
        receipt_key=None;request_digest=None
        try:
            if h.command not in ('GET','HEAD') and 'application/json' in h.headers.get('Content-Type',''):
                from data_control_context import canonicalize
                request=json.loads(h.rfile.read(h._length(16*1024*1024)))
                normalized=encode(canonicalize(request)).encode();h.rfile=io.BytesIO(normalized)
                if version_id and isinstance(request,dict) and request.get('key'):
                    import hashlib
                    receipt_key=request['key']
                    if not isinstance(receipt_key,str) or not 8<=len(receipt_key)<=100:raise ReviewError('保存标识无效。',422)
                    request_digest=hashlib.sha256(path.encode()+normalized+h.headers.get('X-Management-Reason','').encode()).hexdigest()
                    previous=db.execute('SELECT * FROM dc_workbench_receipts WHERE project=? AND version=? AND actor=? AND key=?',(pid,version_id,actor['id'],receipt_key)).fetchone()
                    if previous:
                        if previous['digest']!=request_digest:raise ReviewError('保存标识已用于不同历史内容。',409)
                        for key,value in original.items():setattr(h,key,value)
                        return h._json(previous['status'],rewrite_resources(json.loads(previous['response']),pid,version_id))
                def normalized_length(maximum):
                    if len(normalized)>maximum:raise ReviewError('请求超过传输限制。',422)
                    return len(normalized)
                h._length=normalized_length
            before_content=svc.content(db,svc.source(db,pid)[0]) if h.command not in ('GET','HEAD') and not version_id else None
            dispatch(h,parsed,cookie)
            if response.get('status',500)>=400:raise ReviewError((response.get('value') or {}).get('error','工作台操作失败。'),response.get('status',500))
            if version_id and s['kind']=='planning' and isinstance(response.get('value'),dict) and 'sections' in response['value']:
                response['value']['sections']=[section for section in response['value']['sections'] if section.get('enabled')]
            if version_id:
                modified=svc.content(db,svc.source(db,pid)[0])
                modified['_managementProjectRevision']=db.execute('SELECT revision FROM '+('research_projects' if s['kind']=='research' else 'pc_projects')+' WHERE id=?',(pid,)).fetchone()[0]
                overlay.close()  # Only the explicit revision, receipt and audit may persist.
                if h.command not in ('GET','HEAD'):
                    reason=unquote(h.headers.get('X-Management-Reason',''))
                    if not reason.strip():raise ReviewError('请填写历史修订原因。',422)
                    svc.revise(db,actor,pid,{'versionId':version_id,'content':modified},reason)
                    if receipt_key:
                        db.execute('INSERT INTO dc_workbench_receipts VALUES(?,?,?,?,?,?,?)',(pid,version_id,actor['id'],receipt_key,request_digest,response['status'],encode(response['value'])))
            elif before_content is not None:
                svc.history(db,actor,pid,'workbench',pid,before_content,svc.content(db,svc.source(db,pid)[0]),'管理员编辑当前内容')
            svc.audit(db,actor,pid,'open_workbench' if h.command in ('GET','HEAD') else 'edit_meta',after={'resource':parsed.path})
        finally:
            for k,v in original.items():setattr(h,k,v)
            del h._data_control_scope
    if 'value' in response:return h._json(response['status'],rewrite_resources(response['value'],pid,version_id),response.get('headers',()))
    payload=buffer.getvalue();h._headers(response['status'],response.get('mime'),len(payload),response.get('headers',()))
    if h.command!='HEAD':h.wfile.write(payload)


def rewrite_resources(value,pid,version_id=None):
    if isinstance(value,dict):return {k:rewrite_resources(v,pid,version_id) for k,v in value.items()}
    if isinstance(value,list):return [rewrite_resources(v,pid,version_id) for v in value]
    if isinstance(value,str):
        for kind in ('research','planning-center','reviews'):
            value=value.replace('/platform/v2/'+kind+'/',PREFIX+'/resources/'+pid+'/'+kind+'/')
    return value


def overlay_version(svc,db,s,raw,visual_assets=True):
    """A savepoint-only workspace lets existing editors validate without changing the live draft."""
    pid=s['project']
    if s['kind']=='research':
        from research import content as validate_content
        nodes=raw.get('nodes')
        if not isinstance(nodes,list):raise ReviewError('所选版本没有完整调研正文。')
        if any(not isinstance(node,dict) or not isinstance(node.get('id'),str) for node in nodes):raise ReviewError('历史章节结构无效。',422)
        identifiers={node.get('id') for node in nodes}
        if len(identifiers)!=len(nodes) or any(not isinstance(identifier,str) for identifier in identifiers):raise ReviewError('历史章节标识重复或缺失。',422)
        if any(node.get('parent') and node['parent'] not in identifiers for node in nodes):raise ReviewError('历史章节父级对应错误。',422)
        parents={node['id']:node.get('parent') for node in nodes};checked=set()
        for identifier in parents:
            chain=set();current=identifier
            while current and current not in checked:
                if current in chain:raise ReviewError('历史章节存在循环父级对应。',422)
                chain.add(current);current=parents[current]
            checked.update(chain)
        db.execute('UPDATE research_nodes SET deleted=1 WHERE project=?',(pid,))
        for node in nodes:
            content,plain=validate_content(node['content'])
            current=db.execute('SELECT * FROM research_nodes WHERE id=?',(node['id'],)).fetchone()
            if current and current['project']!=pid:raise ReviewError('历史章节标识与其他任务冲突。',422)
            if not current:db.execute('INSERT INTO research_nodes(id,project,parent,position,title,content,plain,revision,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)',(node['id'],pid,node.get('parent'),node.get('position',0),node['title'],content,plain,node.get('revision',0),node.get('created') or stamp(),stamp()))
            db.execute('UPDATE research_nodes SET title=?,content=?,plain=?,revision=?,deleted=0,parent=?,position=? WHERE id=?',(node['title'],content,plain,node.get('revision',0),node.get('parent'),node.get('position',0),node['id']))
        db.execute('UPDATE research_projects SET revision=? WHERE id=?',(raw.get('_managementProjectRevision',0),pid))
    else:
        sections=raw.get('sections')
        if not isinstance(sections,list):raise ReviewError('所选版本没有完整企划页面。')
        if any(not isinstance(section,dict) or not isinstance(section.get('id'),str) for section in sections) or len({section['id'] for section in sections})!=len(sections):raise ReviewError('历史页面标识缺失或重复。',422)
        columns={'title':'title','code':'code','slots':'slots_json','table':'table_json','richContent':'rich_content_json','contentModel':'content_model_json','layoutId':'layout_id','enabled':'enabled','revision':'revision','layoutType':'layout_type','editorMode':'editor_mode','position':'position','chapter':'chapter','guidance':'guidance','layoutLocked':'layout_locked','chromeMode':'chrome_mode','backgroundOverrideId':'background_override_id','headerOverrideId':'header_override_id','aiFieldSchema':'ai_field_schema_json'}
        columns.update({column:column for column in columns.values()})
        db.execute('UPDATE pc_sections SET enabled=0 WHERE project_id=?',(pid,))
        for sec in sections:
            current=db.execute('SELECT project_id FROM pc_sections WHERE id=?',(sec['id'],)).fetchone()
            if current and current[0]!=pid:raise ReviewError('历史页面标识与其他任务冲突。',422)
            if not current:db.execute('INSERT INTO pc_sections(id,project_id,chapter,code,title,position,updated) VALUES(?,?,?,?,?,?,?)',(sec['id'],pid,sec.get('chapter',''),sec.get('code',sec['id']),sec['title'],sec.get('position',0),stamp()))
            values={column:(encode(sec[key]) if column.endswith('_json') else sec[key]) for key,column in columns.items() if key in sec}
            values.setdefault('enabled',1)
            db.execute('UPDATE pc_sections SET '+','.join(column+'=?' for column in values)+' WHERE id=?',(*values.values(),sec['id']))
        if visual_assets:
            for lid,layout in (raw.get('layouts') or {}).items():
                current=db.execute('SELECT * FROM pc_style_layouts WHERE id=?',(lid,)).fetchone()
                if not current:raise ReviewError('历史版式源文件缺失，无法完整打开该版本。')
                if not layout.get('smartSpec') and current['fingerprint']!=layout.get('fingerprint',current['fingerprint']):raise ReviewError('历史固定版式源文件已变化，请上传与修订内容一致的终稿文件。')
                mapping={'recommendedSections':'recommended_sections_json','slots':'slot_schema_json','tables':'tables_json','images':'images_json','skeleton':'skeleton_json','colorMap':'color_map_json','structureKind':'structure_kind','itemCapacity':'item_capacity','hasImages':'has_images','smartSpec':'smart_spec_json'}
                available={r[1] for r in db.execute('PRAGMA pc.table_info(pc_style_layouts)')}
                values={column:encode(layout[key]) if column.endswith('_json') else layout[key] for key,column in mapping.items() if key in layout and column in available}
                for column in ('name','layout_type','zone','enabled','revision'):
                    if column in layout:values[column]=layout[column]
                if values:db.execute('UPDATE pc_style_layouts SET '+','.join(key+'=?' for key in values)+' WHERE id=?',(*values.values(),lid))
            pack=raw.get('themePack') or {}
            if pack.get('id') and isinstance(pack.get('theme'),dict):db.execute('UPDATE pc_style_packs SET theme_json=? WHERE id=?',(encode(pack['theme']),pack['id']))
            values={column:raw[key] for key,column in (('themePackId','theme_pack_id'),('backgroundId','background_id'),('headerId','header_id')) if key in raw}
            if values:db.execute('UPDATE pc_projects SET '+','.join(key+'=?' for key in values)+' WHERE id=?',(*values.values(),pid))
            for cid,chrome in (raw.get('chromeAssets') or {}).items():
                if isinstance(chrome.get('config'),dict):db.execute('UPDATE pc_chrome_assets SET config_json=?,preset_key=? WHERE id=?',(encode(chrome['config']),chrome.get('preset_key',''),cid))
        db.execute('UPDATE pc_projects SET revision=? WHERE id=?',(raw.get('_managementProjectRevision',0),pid))
