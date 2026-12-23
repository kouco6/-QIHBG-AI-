"""Resumable cleanup/export worker. Completion requires verification, never best effort."""
import csv
import hashlib
import io
import json
import os
import secrets
import shutil
import sqlite3
import threading
import zipfile
from pathlib import Path
from datetime import datetime, timezone
from research import encode, stamp
from reviews import ReviewError
from data_control_context import ADMIN


def tables(db, alias='main'):
    return {r[0] for r in db.execute(f"SELECT name FROM {alias}.sqlite_master WHERE type='table'")}


def scrub(db,pid,alias='main'):
    """Schema-aware relational removal, also usable on historical SQLite snapshots."""
    known=tables(db,alias);prefix=alias+'.'
    def ids(table,column,key,value):
        return [r[0] for r in db.execute(f'SELECT {column} FROM {prefix}{table} WHERE {key}=?',(value,))] if table in known else []
    nodes=ids('research_nodes','id','project',pid)
    versions=[]
    for n in nodes: versions.extend(ids('research_versions','id','node',n))
    snapshots=ids('research_snapshots','id','project',pid)
    reviews=ids('wf_reviews','id','project',pid)
    materials=ids('wf_materials','id','project',pid)
    pubs=ids('wf_publications','id','project',pid)
    flow=ids('wf_subjects','flow','project',pid)
    def delete_in(table,key,values):
        if table in known and values:
            for value in values: db.execute(f'DELETE FROM {prefix}{table} WHERE {key}=?',(value,))
    delete_in('research_snapshot_refs','snapshot',snapshots)
    delete_in('research_snapshot_refs','version',versions)
    for t in ('research_files','research_receipts','research_versions'): delete_in(t,'node',nodes)
    for t in ('wf_minutes_edits','wf_corrections'): delete_in(t,'review',reviews)
    delete_in('wf_files','material',materials)
    for t in ('dc_output_revisions','dc_output_state'): delete_in(t,'publication',pubs)
    # Copies already pinned into other independent tasks remain their own material.
    if 'dc_pins' in known:
        for pub in pubs: db.execute(f"UPDATE {prefix}dc_pins SET source_state='deleted' WHERE publication=?",(pub,))
        delete_in('dc_pins','project',[pid])
    if 'wf_tasks' in known:
        for pub in pubs: db.execute(f'UPDATE {prefix}wf_tasks SET link=NULL WHERE link=?',(pub,))
    if 'pc_projects' in known:
        columns={r[1] for r in db.execute(f'PRAGMA {alias}.table_info(pc_projects)')}
        if 'research_publication_id' in columns:
            for pub in pubs: db.execute(f"UPDATE {prefix}pc_projects SET research_publication_id='',research_project_name='' WHERE research_publication_id=?",(pub,))
    from task_dossier_schema import TABLES as dossier_tables
    for table in dossier_tables:
        delete_in(table, 'project', [pid])
    # Child-before-parent, including later-added snapshots and audit copies.
    for t in ('wf_publications','wf_reviews','wf_materials','wf_events','wf_plans','wf_na','wf_business_versions','wf_requests','wf_research_archives','wf_planning_archives','wf_tasks','wf_subjects','research_snapshots','research_nodes','dc_events','dc_history','dc_workbench_receipts','dc_meta','dc_trash'):
        delete_in(t,'project',[pid])
    if 'wf_flows' in known:
        for fid in flow or [pid]:
            survivor='wf_subjects' in known and db.execute(f'SELECT 1 FROM {prefix}wf_subjects WHERE flow=?',(fid,)).fetchone()
            if survivor:db.execute(f'UPDATE {prefix}wf_flows SET planning=NULL WHERE id=? AND planning=?',(fid,pid))
            else:delete_in('wf_flows','id',[fid])
    delete_in('research_projects','id',[pid])
    for t in ('pc_exports','pc_sections'): delete_in(t,'project_id',[pid])
    delete_in('pc_projects','id',[pid])
    delete_in('dc_project_assets','project',[pid])
    # Legacy 12-dimension database.
    for t in ('dimensions','versions','receipts','snapshots'):
        if t in known:
            cols={r[1] for r in db.execute(f'PRAGMA {alias}.table_info({t})')}
            if 'project' in cols: delete_in(t,'project',[pid])
    delete_in('projects','id',[pid])
    if 'wf_orders' in known:
        for r in db.execute(f'SELECT * FROM {prefix}wf_orders').fetchall():
            db.execute(f'UPDATE {prefix}wf_orders SET ids=? WHERE owner=? AND column_name=?',(encode([x for x in json.loads(r['ids']) if x.split(':')[0]!=pid]),r['owner'],r['column_name']))
    if 'dc_operations' in known:
        for r in db.execute(f'SELECT * FROM {prefix}dc_operations').fetchall():
            payload=json.loads(r['payload']);result=json.loads(r['result']);changed=False
            if result.get('taskId')==pid or payload.get('taskId')==pid:
                payload={'targets':[{'id':pid,'project':pid,'eligible':False,'revision':0}],'params':{},'reason':''}
                result={'items':[{'targetId':pid,'targetLabel':pid,'status':'success','message':'业务内容已彻底清理。'}]}
                changed=True
            for target in payload.get('targets',[]):
                if target.get('project')==pid or target.get('id') in [pid,*reviews,*pubs]:
                    target.clear();target.update(id=pid,project=pid,eligible=False,revision=0);changed=True
            if changed:
                if all(t.get('project')==pid for t in payload.get('targets',[])): payload['params']={};payload['reason']=''
                for item in result.get('items',[]):
                    if item.get('targetId') in [pid,*reviews,*pubs]: item.update(targetId=pid,targetLabel=pid,message='业务内容已彻底清理。')
                db.execute(f'UPDATE {prefix}dc_operations SET payload=?,result=? WHERE id=?',(encode(payload),encode(result),r['id']))
    if 'dc_exports' in known:
        for r in db.execute(f'SELECT id,targets FROM {prefix}dc_exports').fetchall():
            if pid in json.loads(r['targets']):
                db.execute(f'DELETE FROM {prefix}dc_exports WHERE id=?',(r['id'],))
                delete_in('dc_export_scopes','id',[r['id']])
    delete_in('dc_export_scopes','project',[pid])
    if 'dc_preflights' in known:
        for r in db.execute(f'SELECT id,payload FROM {prefix}dc_preflights').fetchall():
            if any(t.get('project')==pid for t in json.loads(r['payload']).get('targets',[])):
                db.execute(f'DELETE FROM {prefix}dc_preflights WHERE id=?',(r['id'],))


class Maintenance:
    def __init__(self,service):
        self.service=service;self.data=service.data
        self.root=self.data/'data-control';self.root.mkdir(exist_ok=True)
        self.ledger=self.root/'deletion-ledger.sqlite3'
        with sqlite3.connect(self.ledger) as db:
            db.execute('CREATE TABLE IF NOT EXISTS receipts(project TEXT PRIMARY KEY,actor TEXT NOT NULL,created TEXT NOT NULL,status TEXT NOT NULL,detail TEXT NOT NULL)')
        self.ledger.chmod(0o600)
        with sqlite3.connect(self.ledger) as db:
            self.tombstones={r[0] for r in db.execute('SELECT project FROM receipts')}
        self.stop=threading.Event();self.thread=None;self.worker_lock=threading.Lock()

    def start(self):
        if self.thread:return
        self.thread=threading.Thread(target=self.run,name='data-control-maintenance',daemon=True);self.thread.start()

    def close(self):
        self.stop.set()
        if self.thread:self.thread.join(timeout=5)

    def run(self):
        while not self.stop.is_set():
            try:self.tick()
            except (OSError,sqlite3.Error,ReviewError,ValueError,TypeError,KeyError):
                # Persisted work stays retryable; never mark a failed sweep complete.
                pass
            self.stop.wait(5)

    def request_purge(self,db,pid,actor,retry=False):
        if not db.execute('SELECT 1 FROM dc_trash WHERE project=?',(pid,)).fetchone(): raise ReviewError('请先将整条任务移入回收站。')
        db.execute("INSERT INTO dc_cleanup VALUES(?,?,'queued','{}',?) ON CONFLICT(project) DO NOTHING",(pid,actor,stamp()))
        if retry:db.execute("UPDATE dc_cleanup SET status='queued' WHERE project=? AND status='failed'",(pid,))

    def receipt(self,pid,actor,status,detail):
        # This independent control-plane ledger is excluded from business restore.
        with sqlite3.connect(self.ledger) as db:
            previous=db.execute('SELECT detail FROM receipts WHERE project=?',(pid,)).fetchone()
            if previous:
                ids=json.loads(previous[0]).get('objectIds',[])
                detail={**detail,'objectIds':list(set(detail.get('objectIds',[])+ids))}
            db.execute('INSERT INTO receipts VALUES(?,?,?,?,?) ON CONFLICT(project) DO UPDATE SET status=excluded.status,detail=excluded.detail,created=excluded.created',(pid,actor,stamp(),status,encode(detail)))
        self.tombstones.add(pid)

    def tick(self):
        if not self.worker_lock.acquire(blocking=False):return
        try:
            s=self.service
            with s.store.db() as db:
                # Restoring a historical business database does not restore erased objects.
                for pid in self.tombstones:
                    present=db.execute('SELECT 1 FROM research_projects WHERE id=? UNION ALL SELECT 1 FROM pc_projects WHERE id=? UNION ALL SELECT 1 FROM planning.projects WHERE id=?',(pid,pid,pid)).fetchone()
                    cleanup=db.execute('SELECT status FROM dc_cleanup WHERE project=?',(pid,)).fetchone()
                    recycled=db.execute('SELECT 1 FROM dc_trash WHERE project=?',(pid,)).fetchone()
                    if present and (not recycled or cleanup and cleanup[0]=='completed'):
                        from data_control_context import move_to_trash
                        move_to_trash(db,pid,'system','已进入彻底清理的对象不能从旧副本恢复','restore_guard')
                        db.execute("INSERT INTO dc_cleanup VALUES(?,'system','queued','{}',?) ON CONFLICT(project) DO UPDATE SET status='queued'",(pid,stamp()))
                for r in db.execute('SELECT * FROM dc_trash WHERE purge<=?',(stamp(),)).fetchall():self.request_purge(db,r['project'],'system')
                ops=[r[0] for r in db.execute("SELECT id FROM dc_operations WHERE status IN ('queued','running','unknown') ORDER BY created")]
            for rid in ops:s.execute(rid)
            with s.store.db() as db:
                cleanup=[dict(r) for r in db.execute("SELECT * FROM dc_cleanup WHERE status IN ('queued','running')")]
            for item in cleanup:self.purge(item)
            with s.store.db() as db:
                for run in db.execute('SELECT * FROM dc_legacy_runs').fetchall():
                    statuses=[db.execute('SELECT status FROM dc_cleanup WHERE project=?',(pid,)).fetchone() for pid in json.loads(run['targets'])]
                    state='completed' if all(row and row[0]=='completed' for row in statuses) else 'failed' if any(row and row[0]=='failed' for row in statuses) else 'running'
                    db.execute('UPDATE dc_legacy_runs SET status=? WHERE id=?',(state,run['id']))
                for r in db.execute("SELECT * FROM dc_exports WHERE expires<=? OR status='invalid'",(stamp(),)).fetchall():
                    path=self.root/r['path'];path.unlink(missing_ok=True)
                    db.execute('DELETE FROM dc_exports WHERE id=?',(r['id'],))
                    db.execute('DELETE FROM dc_export_scopes WHERE id=?',(r['id'],))
                for r in db.execute("SELECT path FROM dc_file_jobs WHERE status='queued'").fetchall():
                    p=Path(r[0]);p.unlink(missing_ok=True)
                    db.execute("UPDATE dc_file_jobs SET status='completed' WHERE path=?",(r[0],))
        finally:self.worker_lock.release()

    def register(self,db,path,kind='sqlite',reason=''):
        supplied=Path(path).absolute()
        if supplied.is_symlink():
            raise ReviewError('登记载体不能经过符号链接。',422)
        path=Path(path).resolve()
        if kind not in ('sqlite','json','zip','opaque','non_business'):raise ReviewError('载体类型无效。',422)
        if kind=='non_business' and not reason.strip():raise ReviewError('标记非业务文件须填写核对依据。',422)
        if path.is_symlink() or not path.is_file():raise ReviewError('登记载体必须是可读取的普通文件。',422)
        if path==self.ledger or self.root in path.parents:raise ReviewError('控制凭证不能作为业务备份清理。',422)
        cid=hashlib.sha256(str(path).encode()).hexdigest()[:32]
        db.execute("INSERT INTO dc_carriers VALUES(?,?,?,'registered','') ON CONFLICT(path) DO NOTHING",(cid,str(path),kind))
        if reason:db.execute("UPDATE dc_carriers SET kind=?,detail=?,status='registered' WHERE path=?",(kind,reason,str(path)))
        return cid

    def inventory(self,db):
        for dirname in ('backups','migrations','maintenance','planning-statistics'):
            root=self.data/dirname
            if not root.exists():continue
            for p in root.rglob('*'):
                if p.is_symlink() or not p.is_file() or p.name.endswith(('-wal','-shm','.sha256')):continue
                suffix=p.suffix.lower()
                if suffix in ('.sqlite3','.db','.sqlite'):kind='sqlite'
                elif suffix=='.json':kind='json'
                elif suffix=='.zip':kind='zip'
                elif suffix in ('.zip','.html','.md','.txt','.log','.png','.jpg','.jpeg','.webp','.pptx','.pdf','.docx'):kind='opaque'
                else:continue
                self.register(db,p,kind)

    def sanitize_database(self,path,pid):
        path=Path(path);before=path.stat();stage=path.with_name('.dc-'+secrets.token_hex(10)+'.sqlite3')
        try:
            with sqlite3.connect(path.as_uri()+'?mode=ro',uri=True) as src,sqlite3.connect(stage) as dst:
                dst.row_factory=sqlite3.Row;src.backup(dst)
                names=tables(dst)
                recognizable=any(required<=names for required in (
                    {'research_projects','research_nodes','research_files'},
                    {'wf_subjects','wf_flows','wf_reviews'},
                    {'pc_projects','pc_sections','pc_exports'},
                    {'projects','dimensions','versions'},
                ))
                if not recognizable:
                    # A source with an opaque business projection requires an explicit adapter.
                    if {'account','grant_module','session','login_limit'}<=names and {'id','login','password','salt'}<={r[1] for r in dst.execute('PRAGMA table_info(account)')}:return
                    raise ReviewError('历史数据库格式尚不能可靠定位目标资料，未清理该载体。')
                dst.execute('PRAGMA foreign_keys=OFF');dst.execute('PRAGMA secure_delete=ON')
                scrub(dst,pid);dst.commit();dst.execute('VACUUM')
                if dst.execute('PRAGMA integrity_check').fetchone()[0]!='ok' or dst.execute('PRAGMA foreign_key_check').fetchone():raise ReviewError('净化副本完整性核验失败，原备份保留。')
            if (path.stat().st_mtime_ns,path.stat().st_size)!=(before.st_mtime_ns,before.st_size):raise ReviewError('备份在清理期间发生变化，请重试。')
            stage.chmod(0o600);os.replace(stage,path)
            for suffix in ('-wal','-shm'):Path(str(path)+suffix).unlink(missing_ok=True)
            path.with_suffix(path.suffix+'.sha256').write_text(hashlib.sha256(path.read_bytes()).hexdigest()+'  '+path.name+'\n')
        finally:stage.unlink(missing_ok=True)

    def sanitize_json(self,path,pid):
        path=Path(path);raw=json.loads(path.read_text())
        if isinstance(raw,dict) and raw.get('format')=='qihbg-data-control-package-v1':
            raw['tasks']=[t for t in raw.get('tasks',[]) if t.get('id')!=pid]
            raw['files']=[f for f in raw.get('files',[]) if pid not in Path(f['path']).parts]
        elif isinstance(raw,dict) and raw.get('format')=='qihbg-research-archive-v1':
            projects={n.get('project') for n in raw.get('nodes',[])}
            if not projects or None in projects or len(projects)!=1:raise ReviewError('调研归档缺少完整归属证据，未自动清理。')
            if projects=={pid}:raw={'format':'qihbg-purged-artifact-v1'}
        elif isinstance(raw,dict) and raw.get('format')=='qihbg-purged-artifact-v1':return
        else:raise ReviewError('历史JSON缺少可验证的业务归属格式，未改写其他业务内容。')
        stage=path.with_name('.dc-'+secrets.token_hex(8)+'.json')
        try:stage.write_text(encode(raw));stage.chmod(0o600);os.replace(stage,path)
        finally:stage.unlink(missing_ok=True)

    def sanitize_zip(self,path,pid):
        path=Path(path);stage=path.with_name('.dc-'+secrets.token_hex(8)+'.zip')
        try:
            with zipfile.ZipFile(path) as src,zipfile.ZipFile(stage,'w',zipfile.ZIP_DEFLATED) as dst:
                names=src.namelist()
                if 'research.json' in names:
                    manifest=json.loads(src.read('research.json'))
                    projects={n.get('project') for n in manifest.get('nodes',[])}
                    if manifest.get('format')!='qihbg-research-archive-v1' or not projects or None in projects or len(projects)!=1:raise ReviewError('调研压缩包缺少完整归属证据，未自动清理。')
                    if projects=={pid}:dst.writestr('purged.json',encode({'format':'qihbg-purged-artifact-v1'}))
                    else:
                        for info in src.infolist():dst.writestr(info,src.read(info.filename))
                    manifest=None
                else:manifest=False
                if manifest is None:pass
                elif names==['purged.json']:
                    dst.writestr('purged.json',src.read('purged.json'));manifest=None
                if manifest is None:
                    pass
                elif 'manifest.json' not in names:raise ReviewError('未登记格式的混合压缩包，无法保证仅清理目标业务。')
                else:
                    manifest=json.loads(src.read('manifest.json'))
                    if manifest.get('format')!='qihbg-data-control-package-v1':raise ReviewError('压缩包缺少可核验的任务归属清单。')
                    manifest['tasks']=[t for t in manifest.get('tasks',[]) if t.get('id')!=pid]
                    manifest['files']=[f for f in manifest.get('files',[]) if pid not in Path(f['path']).parts]
                    for info in src.infolist():
                        if pid in Path(info.filename).parts or info.filename=='manifest.json':continue
                        dst.writestr(info,src.read(info.filename))
                    dst.writestr('manifest.json',encode(manifest))
            with zipfile.ZipFile(stage) as verified:
                if verified.testzip():raise ReviewError('净化压缩包完整性核验失败。')
            stage.chmod(0o600);os.replace(stage,path)
        finally:stage.unlink(missing_ok=True)

    def purge(self,item):
        s=self.service;pid=item['project'];actor=item['actor'];carriers=[];current_carrier=None
        with s.store.db() as db:
            objects=[pid]+[r[0] for r in db.execute('SELECT id FROM research_nodes WHERE project=? UNION ALL SELECT id FROM wf_reviews WHERE project=? UNION ALL SELECT id FROM wf_publications WHERE project=?',(pid,pid,pid))]
        self.receipt(pid,actor,'running',{'objectIds':objects})
        try:
            with s.store.db() as db:
                self.inventory(db)
                registered=[dict(r) for r in db.execute('SELECT * FROM dc_carriers')]
                db.execute("UPDATE dc_cleanup SET status='running' WHERE project=?",(pid,))
                # Revoke temporary mixed packages as a unit; they can be rebuilt from surviving tasks.
                for ex in db.execute('SELECT * FROM dc_exports').fetchall():
                    if pid in json.loads(ex['targets']):
                        (self.root/ex['path']).unlink(missing_ok=True);db.execute('DELETE FROM dc_exports WHERE id=?',(ex['id'],))
            for carrier in registered:
                current_carrier=carrier
                path=Path(carrier['path'])
                if not path.exists():continue
                if carrier['kind']=='sqlite':self.sanitize_database(path,pid)
                elif carrier['kind']=='json':self.sanitize_json(path,pid)
                elif carrier['kind']=='zip':self.sanitize_zip(path,pid)
                elif carrier['kind']=='non_business':pass
                else:
                    if pid in str(path):
                        # Only a project-exclusive directory can be removed without affecting unrelated data.
                        if pid not in path.parts:raise ReviewError('文件归属尚未可靠核对，清理未完成。')
                        path.unlink()
                    else:raise ReviewError('文件尚无可核验的业务归属，须先登记净化适配或明确非业务核对依据。')
                carriers.append({'id':carrier['id'],'group':'server_backup','label':'登记业务副本','status':'completed','plainStatusNote':'目标关联已净化并核验','technicalDetail':''})
                current_carrier=None
            with s.store.db() as db:
                # Secure-delete pages in all attached databases; vacuum separately after commit.
                for alias in ('main','planning','pc'):db.execute(f'PRAGMA {alias}.secure_delete=ON')
                scrub(db,pid);scrub(db,pid,'planning');scrub(db,pid,'pc')
            for group in ('project-media','exports','uploads'):
                target=s.store.pc.assets_dir/group/pid
                if target.exists():shutil.rmtree(target)
            # Compact after committed removal, never inside the business transaction.
            from review_schema import LOCK
            from planning_center import LOCK as PC_LOCK
            with LOCK,PC_LOCK:
                for path in (s.store.path,self.data/'planning-projects.sqlite3',self.data/'planning-center.sqlite3'):
                    with sqlite3.connect(path) as db:db.execute('PRAGMA wal_checkpoint(TRUNCATE)');db.execute('VACUUM')
            detail={'serverCarriers':carriers+[{'id':'live','group':'server_backup','label':'平台在线业务及专属文件','status':'completed','plainStatusNote':'已完成关系清理与存储核验','technicalDetail':''}]}
            self.receipt(pid,actor,'completed',detail)
            with s.store.db() as db:db.execute("UPDATE dc_cleanup SET status='completed',detail=? WHERE project=?",(encode(detail),pid))
        except (OSError,sqlite3.Error,ValueError,ReviewError) as error:
            if current_carrier:carriers.append({'id':current_carrier['id'],'group':'server_backup','label':'登记业务副本','status':'failed','plainStatusNote':str(error) if isinstance(error,ReviewError) else '该副本清理或校验未完成。','technicalDetail':current_carrier['path']})
            detail={'message':str(error) if isinstance(error,ReviewError) else '载体清理或完整性校验失败，原资料保持不可访问，等待重试。','serverCarriers':carriers}
            self.receipt(pid,actor,'failed',detail)
            with s.store.db() as db:db.execute("UPDATE dc_cleanup SET status='failed',detail=? WHERE project=?",(encode(detail),pid))

    def remove_export(self,db,pid,eid):
        row=db.execute('SELECT file_relpath FROM pc_exports WHERE id=? AND project_id=?',(eid,pid)).fetchone()
        if not row:raise ReviewError('过程文件不存在。',404)
        path=(self.service.store.pc.assets_dir/row[0]).resolve()
        if not path.is_relative_to(self.service.store.pc.assets_dir.resolve()):raise ReviewError('文件路径无效。',422)
        db.execute('INSERT OR IGNORE INTO dc_file_jobs VALUES(?,?)',(str(path),'queued'))
        db.execute('DELETE FROM pc_exports WHERE id=?',(eid,))

    def export(self,db,actor,pids,params,action='export_package'):
        from data_control import future
        if action == 'export_package':
            from reviews import reject_dossier
            for pid in pids:
                reject_dossier(self.service.source(db, pid)[0])
        identifier=secrets.token_hex(16);filename=identifier+('.csv' if action=='export_table' else '.zip')
        path=self.root/filename;manifest={'format':'qihbg-data-control-package-v1','actor':actor['id'],'generatedAt':stamp(),'tasks':[],'files':[]}
        try:
            if action=='export_table':
                from dingtalk_directory import profile_for
                with self.service.identity.db() as idb:
                    accounts={r['id']:self.service.identity.public(r)|{'profile':profile_for(idb,r['id'])} for r in idb.execute('SELECT * FROM account')}
                snapshot=self.service.snapshot(actor,accounts)
                view=params.get('view','tasks')
                ids=params.get('_recordIds') or params.get('rowIds') or pids
                if view=='people':
                    ids=params.get('rowIds',[]);rows=[]
                    for owner in snapshot['owners']:
                        tasks=[t for t in snapshot['tasks'] if t['owner']['accountId']==owner['accountId'] and not t['unlinked'] and t['stage'] not in ('paused','archived','completed')]
                        reviews=[r for r in snapshot['reviews'] if r['owner']['accountId']==owner['accountId'] and r['status']=='pending' and r['isCurrentEffective'] and r['taskId'] in {t['id'] for t in tasks}]
                        rows.append({'id':owner['accountId'],'owner':owner,'activeResearchCount':sum(t['kind']=='research' for t in tasks),'activePlanningCount':sum(t['kind']=='planning' for t in tasks),'pendingReviewCount':len({r['taskId'] for r in reviews}),'overdueCount':sum(t['overdueDays']>0 for t in tasks)})
                else:rows=snapshot[view]
                by_id={row['id']:row for row in rows}
                if any(identifier not in by_id for identifier in ids):raise ReviewError('导出记录范围已变化，请重新核对。')
                rows=[by_id[identifier] for identifier in ids]
                columns=params.get('columns') or [{'id':key,'title':key} for key in ('id','title','kind','owner','businessVersion')]
                columns=[{'id':c,'title':c} if isinstance(c,str) else c for c in columns]
                allowed={'id','title','name','taskTitle','category','owner','department','accountStatus','stage','level','status','businessVersion','taskRound','planDate','linkedResearch','outputCount','createdAt','updatedAt','format','outputRevision','validity','references','disposition','adminCorrected','reviewDate','submittedAt','activeResearchCount','activePlanningCount','pendingReviewCount','overdueCount'}
                if any(not isinstance(c,dict) or c.get('id') not in allowed or not isinstance(c.get('title'),str) for c in columns):raise ReviewError('导出字段无效。',422)
                labels={'researching':'调研中','planning':'企划中','internal_review':'内部评审','final_review':'最终评审','completed':'已完成','paused':'已暂停','archived':'已归档','pending':'待评审','passed':'已通过','failed':'不通过','withdrawn':'已撤回','superseded':'已被改判替代','internal':'内部评审','final':'最终评审','active':'正常','disabled':'已停用','departed':'已离职','deleted':'已删除','unknown':'未记录','single':'单品','system':'系统','latest':'有效最新','historical':'历史版本','invalidated':'已失效','platform_research':'平台调研','platform_planning':'平台企划稿'}
                def cell(row,key):
                    if key in ('owner','department','accountStatus'):
                        owner=row.get('owner',{});value=owner.get({'owner':'name','department':'department','accountStatus':'accountStatus'}[key],'未记录')
                    elif key=='linkedResearch':value=row.get('linkedResearchTitle')
                    elif key=='references':value=len(row.get('references',[]))
                    else:value=row.get(key)
                    if isinstance(value,bool):return '是' if value else '否'
                    value=labels.get(str(value),value) if value is not None else '未记录'
                    value=str(value)
                    return "'"+value if value.startswith(('=','+','-','@')) else value
                with path.open('w',encoding='utf-8-sig',newline='') as f:
                    writer=csv.writer(f);writer.writerow(["'"+c['title'] if c['title'].startswith(('=','+','-','@')) else c['title'] for c in columns])
                    writer.writerows([cell(row,c['id']) for c in columns] for row in rows)
            else:
                with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as z:
                    for pid in pids:
                        s,p=self.service.source(db,pid)
                        raw=self.service.content(db,s)
                        z.writestr(pid+'/current.json',encode(raw))
                        for table,key in (('wf_subjects','project'),('wf_tasks','project'),('wf_plans','project'),('wf_events','project'),('wf_requests','project'),('wf_business_versions','project'),('wf_reviews','project'),('dc_history','project'),('dc_meta','project'),('dc_trash','project'),('dc_pins','project'),('wf_publications','project')):
                            z.writestr(pid+'/'+table+'.json',encode([dict(r) for r in db.execute(f'SELECT * FROM {table} WHERE {key}=?',(pid,))]))
                        z.writestr(pid+'/wf_flows.json',encode([dict(r) for r in db.execute('SELECT * FROM wf_flows WHERE id=?',(s.get('flow',pid),))]))
                        z.writestr(pid+'/output_revisions.json',encode([dict(r) for r in db.execute('SELECT r.* FROM dc_output_revisions r JOIN wf_publications p ON p.id=r.publication WHERE p.project=?',(pid,))]))
                        if s['kind']=='planning':
                            z.writestr(pid+'/pc_project.json',encode(dict(p)))
                            z.writestr(pid+'/pc_sections.json',encode([dict(r) for r in db.execute('SELECT * FROM pc_sections WHERE project_id=? ORDER BY position',(pid,))]))
                            z.writestr(pid+'/pc_exports.json',encode([dict(r) for r in db.execute('SELECT * FROM pc_exports WHERE project_id=?',(pid,))]))
                            if raw.get('sections') and raw.get('outputMode')!='external':
                                composed=self.service.store.pc._compose_project_pptx(db,{'id':s['owner'],'role':'user'},p)
                                z.writestr(pid+'/current.pptx',composed['pptxBytes'])
                        for table,key in (('research_nodes','project'),('research_snapshots','project')):
                            z.writestr(pid+'/'+table+'.json',encode([dict(r) for r in db.execute('SELECT * FROM '+table+' WHERE '+key+'=?',(pid,))]))
                        z.writestr(pid+'/research_versions.json',encode([dict(r) for r in db.execute('SELECT v.* FROM research_versions v JOIN research_nodes n ON n.id=v.node WHERE n.project=?',(pid,))]))
                        z.writestr(pid+'/research_snapshot_refs.json',encode([dict(r) for r in db.execute('SELECT r.* FROM research_snapshot_refs r JOIN research_snapshots s ON s.id=r.snapshot WHERE s.project=?',(pid,))]))
                        for r in db.execute('SELECT * FROM wf_materials WHERE project=?',(pid,)):
                            z.writestr(pid+'/materials/'+r['id']+'.json',r['content'])
                        for r in db.execute('SELECT f.* FROM research_files f JOIN research_nodes n ON n.id=f.node WHERE n.project=?',(pid,)):
                            name=pid+'/research-files/'+r['id']+'/'+Path(r['filename']).name;z.writestr(name,r['payload']);manifest['files'].append({'path':name,'sha256':hashlib.sha256(r['payload']).hexdigest()})
                        for r in db.execute('SELECT f.* FROM wf_files f JOIN wf_materials m ON m.id=f.material WHERE m.project=?',(pid,)):
                            name=pid+'/material-files/'+r['material']+'/'+r['id']+'/'+Path(r['filename']).name;z.writestr(name,r['payload']);manifest['files'].append({'path':name,'sha256':hashlib.sha256(r['payload']).hexdigest()})
                        for group in ('project-media','exports','uploads'):
                            folder=self.service.store.pc.assets_dir/group/pid
                            if folder.exists():
                                for asset in folder.rglob('*'):
                                    if asset.is_symlink():raise ReviewError('项目文件包含无法核验的外部引用。')
                                    if asset.is_file():z.write(asset,pid+'/assets/'+group+'/'+asset.relative_to(folder).as_posix())
                        for r in db.execute('SELECT * FROM pc_exports WHERE project_id=?',(pid,)):
                            file=self.service.store.pc.assets_dir/r['file_relpath']
                            if not file.is_file():raise ReviewError('资料包所需的过程或外部终稿文件缺失。')
                            z.write(file,pid+'/exports/'+r['id']+'/'+Path(r['filename']).name)
                        manifest['tasks'].append({'id':pid,'name':p['name'],'kind':s['kind']})
                    manifest['files']=[{'path':info.filename,'sha256':hashlib.sha256(z.read(info.filename)).hexdigest(),'size':info.file_size} for info in z.infolist() if not info.is_dir()]
                    z.writestr('manifest.json',encode(manifest))
                with zipfile.ZipFile(path) as z:
                    if z.testzip():raise ReviewError('资料包完整性核验失败。')
            path.chmod(0o600)
            db.execute('INSERT INTO dc_exports VALUES(?,?,?,?,?,?,?)',(identifier,actor['id'],encode(pids),filename,stamp(),future(168),'ready'))
            for pid in pids:
                trash=db.execute('SELECT deleted FROM dc_trash WHERE project=?',(pid,)).fetchone()
                db.execute('INSERT INTO dc_export_scopes VALUES(?,?,?)',(identifier,pid,trash[0] if trash else 'active'))
            return identifier
        except BaseException:path.unlink(missing_ok=True);raise

    def download(self,db,actor,identifier):
        row=db.execute("SELECT * FROM dc_exports WHERE id=? AND status='ready'",(identifier,)).fetchone()
        if not row or row['expires']<=stamp():raise ReviewError('临时文件已过期或失效。',410)
        for pid in json.loads(row['targets']):
            trash=db.execute('SELECT deleted FROM dc_trash WHERE project=?',(pid,)).fetchone()
            scope=db.execute('SELECT state FROM dc_export_scopes WHERE id=? AND project=?',(identifier,pid)).fetchone()
            if not scope or scope[0]!=(trash[0] if trash else 'active'):raise ReviewError('来源资料状态已改变，请按当前范围重新生成。',410)
            self.service.source(db,pid)
        return self.root/row['path']
