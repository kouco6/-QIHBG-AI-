"""Reviews use the same live identity and module checks as projects on every request."""
import json
import sqlite3
from urllib.parse import quote, parse_qs
from reviews import Reviews, ReviewError, PREFIX
from planning_templates import Templates, TemplateError, archive
from project_content import blank_content
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]


def planning_factory(h):
    with h.server.template_lock:
        if not hasattr(h.server,'templates_v2'):
            baseline=lambda:archive({p.relative_to(ROOT/'baseline').as_posix():p.read_bytes() for p in (ROOT/'baseline').rglob('*') if p.is_file()})
            h.server.templates_v2=Templates(h.server.settings.data/'planning-templates',ROOT/'backend/template-contract',baseline)
    registry=h.server.templates_v2
    def factory(name):
        catalog=registry.listing()
        version=next(v for v in catalog['items'] if v['id']==catalog['active'])
        if version.get('projectWorkspace')!=1: raise ReviewError('请管理员先导入并应用支持空结构的新版模版。')
        samples={dim:json.loads(registry.asset(version['id'],record['sample']).read_text()) for dim,record in version['dimensions'].items()}
        return version['id'],blank_content(samples,name)
    return factory


def handle(h, parsed, cookie):
    current = h.server.identity.current(cookie)
    if not current: return h._error(401,'请登录平台。')
    if current['must_change_password'] or 'bg' not in current['modules']: return h._error(403,'当前账号没有企划模块权限。')
    try:
        with h.server.template_lock:
            if not hasattr(h.server,'reviews'): h.server.reviews=Reviews(h.server.settings.data)
        store, owner = h.server.reviews,current['id']
        management = getattr(h, '_data_control_scope', None)
        if management: owner = management['owner']
        parts=parsed.path[len(PREFIX):].strip('/').split('/')
        read=h.command in ('GET','HEAD')
        if parts[0] == 'dossiers':
            if management:
                return h._error(403, '普通调研入口不接受管理代理。')
            from task_dossiers_http import handle_dossiers
            return handle_dossiers(h, store, current, cookie, parts[1:])
        if read and len(parts)>=5 and parts[0]=='materials' and parts[2]=='files':
            f=store.file(owner,parts[1],parts[3])
            allowed_mimes={'image/png','image/jpeg','image/gif','image/webp','image/avif','image/svg+xml','application/pdf','video/mp4','video/webm','audio/mpeg','audio/ogg','audio/wav','application/vnd.openxmlformats-officedocument.presentationml.presentation'}
            mime=f['mime'] if f['mime'] in allowed_mimes else 'application/octet-stream'
            disp='attachment' if mime=='application/vnd.openxmlformats-officedocument.presentationml.presentation' or parse_qs(parsed.query).get('download')==['1'] else 'inline'
            h._headers(200,mime,len(f['payload']),(('Content-Disposition',f"{disp}; filename*=UTF-8''"+quote(f['filename'],safe='')),('Content-Security-Policy',"sandbox; default-src 'none'")))
            if h.command!='HEAD': h.wfile.write(f['payload'])
            return
        body={} if read else json.loads(h.rfile.read(h._length(512*1024)))
        if not read:
            latest = h.server.identity.current(cookie)
            if not latest or latest['id'] != current['id'] or latest['must_change_password'] or 'bg' not in latest['modules']:
                return h._error(403, '会话已变化，请刷新后重试。')
            current = latest
        if h.headers.get('X-Account-Id', current['id']) != current['id']:
            return h._error(403, '账号已切换，请刷新页面。')
        if not isinstance(body,dict): raise ReviewError('请求须为对象。',422)
        from unified_tasks import Tasks
        tasks=Tasks(store)
        if parts==['tasks'] and h.command=='POST':
            return h._json(201,tasks.create(owner,body,account=current))
        if parts[0]=='publications':
            if len(parts)==1 and read: return h._json(200,{'items':tasks.publications(owner)})
            if len(parts)==2 and read:
                with store.db() as db:
                    row=db.execute('SELECT p.*,f.name,s.kind FROM wf_publications p JOIN wf_subjects s ON s.project=p.project JOIN wf_flows f ON f.id=s.flow WHERE p.id=? AND s.owner=?',(parts[1],owner)).fetchone()
                    if not row: raise ReviewError('正式成果不可访问。',404)
                    store.owned(db,owner,row['project'])
                    invalid=db.execute('SELECT invalid FROM dc_output_state WHERE publication=?',(row['id'],)).fetchone()
                    if invalid and invalid[0]: raise ReviewError('正式成果已失效。',410)
                    revision=db.execute('SELECT * FROM dc_output_revisions WHERE publication=? ORDER BY number DESC LIMIT 1',(row['id'],)).fetchone()
                    mid=revision['material'] if revision else row['material']
                    result=dict(row);result['material']=mid;result['outputRevision']=revision['number'] if revision else 1
                    result['adminRevisedUnreviewed']=bool(revision and not revision['reviewed'])
                    result['snapshot']=json.loads(db.execute('SELECT content FROM wf_materials WHERE id=?',(mid,)).fetchone()[0].replace('/platform/v2/data-control/materials/','/platform/v2/reviews/materials/'))
                    from research_v2 import FORMAT
                    if result['snapshot'].get('kind') == 'dossier' or result['snapshot'].get('format') == FORMAT:
                        from dossier_material import current_title
                        current_title(result['snapshot'], result['name'])
                    return h._json(200,result)
        if parts[0]=='requests':
            if current['role']!='admin': return h._error(403,'需要当前平台管理员权限。')
            if len(parts)==1 and read:
                items=tasks.requests()
                labels=h.server.identity.owner_labels(cookie,[r['owner'] for r in items])
                return h._json(200,{'items':[r|{'owner_label':labels.get(r['owner'])} for r in items]})
            if len(parts)==2 and h.command=='POST': return h._json(200,tasks.decide(owner,parts[1],body))
        if parts[0]=='progress':
            from task_progress import Progress
            progress=Progress(store)
            if len(parts)==1 and read: return h._json(200,{'items':progress.listing(owner),'ownerName':current['name']})
            if parts==['progress','order'] and h.command=='POST': return h._json(200,{'items':progress.reorder(owner,body),'ownerName':current['name']})
            if len(parts)==3 and parts[2]=='versions' and read:
                from research_management import ResearchManagement
                return h._json(200,{'items':ResearchManagement(store).versions(owner,parts[1])})
            if len(parts)==4 and parts[2]=='versions' and read:
                from research_management import ResearchManagement
                major,minor=map(int,parts[3].split('.'))
                return h._json(200,ResearchManagement(store).version(owner,parts[1],major,minor))
            if len(parts)==2 and read: return h._json(200,progress.detail(owner,parts[1]))
            if len(parts)==3 and parts[2]=='plan' and h.command=='POST': return h._json(200,progress.plan(owner,parts[1],body,current['name']))
            return h._error(404,'任务进度操作不存在。')
        if parts==[''] and read:
            query=parse_qs(parsed.query)
            project=query.get('project',[None])[0]
            raw_version=query.get('version',[None])[0]
            version=tuple(map(int,raw_version.split('.'))) if raw_version else None
            if version is not None and (len(version)!=2 or min(version)<0): raise ReviewError('评审版本无效。',422)
            return h._json(200,{'items':store.listing(owner,project,version)})
        if parts[0]=='subjects' and len(parts) in (2,3):
            pid=parts[1]
            if len(parts)==2 and read: return h._json(200,store.info(owner,pid))
            if len(parts)==3 and h.command=='POST':
                if parts[2]=='submit': return h._json(201,store.submit(owner,pid,body))
                if parts[2]=='manage': return h._json(200,store.manage(owner,pid,body))
        if len(parts)==1:
            if read:
                result=store.get(owner,parts[0])
                version=parse_qs(parsed.query).get('version',[None])[0]
                if version:
                    major,minor=map(int,version.split('.'))
                    if (result['major'],result['minor'])!=(major,minor): raise ReviewError('评审不属于此调研版本。',404)
                    result['history']=[r for r in result['history'] if (r['major'],r['minor'])==(major,minor)]
                return h._json(200,result)
            if h.command=='POST':
                factory=planning_factory(h)
                return h._json(200,store.act(owner,parts[0],body,factory,actor_name=current['name']))
        return h._error(404,'评审操作不存在。')
    except (ReviewError,TemplateError) as e: return h._error(e.status,str(e))
    except (ValueError,TypeError,KeyError,RecursionError): return h._error(422,'评审内容或请求无效。')
    except (sqlite3.Error,OSError): return h._error(503,'评审存储暂不可用，请保留修改后重试。')
