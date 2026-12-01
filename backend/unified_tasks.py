"""Unified-task protocol, additive to historical workflow storage.

Current content remains editable in review; only ended business versions and
published artifacts are frozen. Old workflow rows are never silently migrated.
"""
import json
import secrets
from research import stamp, encode
from research_content import material_node
from reviews import ReviewError, required, summary
from planning_projects import DIMS

TERMINAL=('ended','established','transferred')

def is_task(db, pid):
    return db.execute('SELECT * FROM wf_tasks WHERE project=?',(pid,)).fetchone()

def live(db, s):
    pid=s['project']
    if s['kind']=='research':
        p=db.execute('SELECT * FROM research_projects WHERE id=?',(pid,)).fetchone()
        nodes=[material_node({**dict(n),'content':json.loads(n['content'])}) for n in db.execute('SELECT * FROM research_nodes WHERE project=? AND deleted=0 ORDER BY position,created,id',(pid,))]
        return {'name':p['name'],'nodes':nodes,'project':{k:p[k] for k in ('created','planning_project_id')},'output':is_task(db,pid)['artifact']}
    p=db.execute('SELECT * FROM planning.projects WHERE id=?',(pid,)).fetchone()
    na={r['dim']:r['reason'] for r in db.execute('SELECT * FROM wf_na WHERE project=?',(pid,))}
    return {'name':p['name'],'type':p['type'],'template':p['template'],'dimensions':{r['dim']:{'applied':json.loads(r['applied']) if r['applied'] else None,'working':json.loads(r['working']),'na':na.get(r['dim'])} for r in db.execute('SELECT * FROM planning.dimensions WHERE project=?',(pid,))}}

def freeze_version(store, db, s):
    task=is_task(db,s['project'])
    snapshot=live(db,s)
    if s['kind']=='research':
        mid=store.freeze_material(db,s,snapshot,all_files=True)
        snapshot=json.loads(db.execute('SELECT content FROM wf_materials WHERE id=?',(mid,)).fetchone()[0])
        snapshot['material']=mid
    db.execute('INSERT INTO wf_business_versions VALUES(?,?,?,?,?,?)',(s['project'],s['major'],s['minor'],task['round'],encode(snapshot),stamp()))

def writable_minutes(db,s,r):
    if s['archived'] or s['state'] in TERMINAL: return False
    if s['kind']=='research' and (r['major'],r['minor']) != (s['major'],s['minor']): return False
    closed=db.execute('SELECT 1 FROM wf_publications WHERE project=? AND round=(SELECT round FROM wf_business_versions WHERE project=? AND major=? AND minor=?)',(s['project'],s['project'],r['major'],r['minor'])).fetchone()
    # A current version has not yet been stored as a closed business version.
    return not closed

class Tasks:
    def __init__(self, store): self.store=store

    def create(self, owner, body, factory):
        name=required(body.get('name'),'120字以内的任务标题',120)
        kind, product=body.get('kind'),body.get('type')
        if kind not in ('research','planning') or product not in ('single','system'): raise ReviewError('请选择任务类型和产品类型。',422)
        initial=factory(name) if kind=='planning' else None
        pid,now=secrets.token_hex(16),stamp()
        with self.store.db() as db:
            db.execute('INSERT INTO wf_flows(id,owner,name,type,planning,created) VALUES(?,?,?,?,?,?)',(pid,owner,name,product,pid if kind=='planning' else None,now))
            db.execute('INSERT INTO wf_subjects(project,flow,owner,kind,updated) VALUES(?,?,?,?,?)',(pid,pid,owner,kind,now))
            db.execute('INSERT INTO wf_tasks(project,artifact) VALUES(?,?)',(pid,'document' if kind=='research' else None))
            if kind=='research':
                db.execute('INSERT INTO research_projects(id,owner,name,created,updated) VALUES(?,?,?,?,?)',(pid,owner,name,now,now))
                from research_template import seed
                from research_templates import ResearchTemplateError
                try: seed(db,pid,now,self.store.path.parent,body.get('templateId'))
                except ResearchTemplateError as error: raise ReviewError(str(error),error.status) from None
            else:
                template,content=initial
                db.execute('INSERT INTO planning.projects(id,owner,name,type,template,created,updated) VALUES(?,?,?,?,?,?,?)',(pid,owner,name,product,template,now,now))
                for dim in DIMS: db.execute('INSERT INTO planning.dimensions(project,dim,working) VALUES(?,?,?)',(pid,dim,encode(content[dim])))
            self.store.event(db,pid,'created',{'kind':kind,'version':'V1.0'})
        return self.store.info(owner,pid)

    def manage(self, owner, pid, body):
        with self.store.db() as db:
            s=self.store.owned(db,owner,pid);self.store.check(s,body)
            task=is_task(db,pid)
            if not task: raise ReviewError('历史流程按原协议保留，暂不自动迁移。')
            action=body.get('action')
            if action in ('archive','unarchive'):
                # Research-library filing is independent of task pause and publications.
                archived=db.execute('SELECT 1 FROM wf_research_archives WHERE project=?',(pid,)).fetchone()
                if s['kind']!='research' or s['state'] not in TERMINAL or s['archived'] or bool(archived)!=(action=='unarchive'):
                    raise ReviewError('仅已完成的调研项目可归档或取消归档，请刷新后重试。')
                if action=='archive': db.execute('INSERT INTO wf_research_archives VALUES(?,?)',(pid,stamp()))
                else: db.execute('DELETE FROM wf_research_archives WHERE project=?',(pid,))
                db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?',(pid,))
                self.store.event(db,pid,'research_'+action,{})
            elif action in ('pause','resume'):
                if s['state'] in TERMINAL or bool(s['archived'])!=(action=='resume'): raise ReviewError('任务状态已改变，请刷新。')
                if s['kind']=='planning' and db.execute('SELECT 1 FROM planning.dimensions WHERE project=? AND token IS NOT NULL',(pid,)).fetchone(): raise ReviewError('请先保存并结束维度编辑。')
                db.execute('UPDATE wf_subjects SET archived=?,revision=revision+1 WHERE project=?',(int(action=='pause'),pid))
                if s['kind']=='planning': db.execute('UPDATE planning.projects SET archived=?,revision=revision+1 WHERE id=?',(int(action=='pause'),pid))
                self.store.event(db,pid,action,{})
            elif action=='delete':
                if db.execute('SELECT 1 FROM wf_publications WHERE project=?',(pid,)).fetchone(): raise ReviewError('任务曾发布正式成果，永久禁止删除。')
                if body.get('confirmation')!=s['flow']: raise ReviewError('请确认彻底删除任务及全部历史，无法恢复。',422)
                if s['kind']=='planning' and db.execute('SELECT 1 FROM planning.dimensions WHERE project=? AND token IS NOT NULL',(pid,)).fetchone(): raise ReviewError('请先保存并结束维度编辑。')
                self.delete(db,s)
                return {'deleted':True}
            elif action=='reopen_request':
                if s['state'] not in TERMINAL or s['archived']: raise ReviewError('仅已完成任务可以申请重新开启。')
                reason=required(body.get('reason'),'申请原因',2000)
                if db.execute("SELECT 1 FROM wf_requests WHERE project=? AND status='pending'",(pid,)).fetchone(): raise ReviewError('已有待审核申请。')
                db.execute('INSERT INTO wf_requests(id,project,owner,kind,reason,created) VALUES(?,?,?,?,?,?)',(secrets.token_hex(16),pid,owner,'reopen',reason,stamp()))
                db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?',(pid,))
                self.store.event(db,pid,action,{'reason':reason})
            elif action=='artifact':
                if s['state'] not in ('content','internal') or s['archived']: raise ReviewError('请在进入最终评审前指定最终成果。')
                artifact=body.get('artifact')
                if artifact!='document':
                    if s['kind']!='research' or not isinstance(artifact,str) or not db.execute('SELECT 1 FROM research_files f JOIN research_nodes n ON n.id=f.node WHERE n.project=? AND f.id=? AND n.deleted=0',(pid,artifact)).fetchone(): raise ReviewError('最终成果不可访问。',422)
                db.execute('UPDATE wf_tasks SET artifact=? WHERE project=?',(artifact,pid))
                db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?',(pid,))
                self.store.event(db,pid,action,{'artifact':artifact})
            elif action=='link':
                if s['kind']!='planning' or s['state'] in TERMINAL or s['archived']: raise ReviewError('当前不能修改调研关联。')
                publication=body.get('publication')
                if publication is not None and not db.execute("SELECT 1 FROM wf_publications p JOIN wf_subjects s ON s.project=p.project WHERE p.id=? AND s.owner=? AND s.kind='research'",(publication,owner)).fetchone(): raise ReviewError('请选择可访问的正式调研成果。',422)
                db.execute('UPDATE wf_tasks SET link=? WHERE project=?',(publication,pid))
                db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?',(pid,))
                self.store.event(db,pid,action,{'publication':publication})
            else: raise ReviewError('任务操作无效。',422)
        return self.store.info(owner,pid)

    def delete(self,db,s):
        pid=s['project']
        for table,key in [('wf_minutes_edits','review'),('wf_corrections','review')]:
            db.execute(f'DELETE FROM {table} WHERE {key} IN (SELECT id FROM wf_reviews WHERE project=?)',(pid,))
        db.execute('DELETE FROM wf_files WHERE material IN (SELECT id FROM wf_materials WHERE project=?)',(pid,))
        for table in ('wf_reviews','wf_materials','wf_events','wf_plans','wf_na','wf_business_versions','wf_requests','wf_research_archives','wf_tasks','wf_subjects'):
            db.execute(f'DELETE FROM {table} WHERE project=?',(pid,))
        if s['kind']=='research':
            for table,key in [('research_versions','node'),('research_receipts','node'),('research_files','node')]: db.execute(f'DELETE FROM {table} WHERE {key} IN (SELECT id FROM research_nodes WHERE project=?)',(pid,))
            db.execute('DELETE FROM research_nodes WHERE project=?',(pid,));db.execute('DELETE FROM research_projects WHERE id=?',(pid,))
        else:
            for table in ('dimensions','versions','receipts','snapshots'): db.execute(f'DELETE FROM planning.{table} WHERE project=?',(pid,))
            db.execute('DELETE FROM planning.projects WHERE id=?',(pid,))
        db.execute('DELETE FROM wf_flows WHERE id=?',(s['flow'],))

    def publications(self, owner):
        with self.store.db() as db:
            return [dict(r) for r in db.execute('SELECT p.*,f.name,s.kind,f.type FROM wf_publications p JOIN wf_subjects s ON s.project=p.project JOIN wf_flows f ON f.id=s.flow WHERE s.owner=? ORDER BY p.created DESC',(owner,))]

    def requests(self):
        with self.store.db() as db:
            return [dict(r) for r in db.execute('SELECT r.*,f.name,s.kind AS task_kind FROM wf_requests r JOIN wf_subjects s ON s.project=r.project JOIN wf_flows f ON f.id=s.flow ORDER BY r.created DESC')]

    def decide(self, actor, rid, body):
        with self.store.db() as db:
            r=db.execute("SELECT * FROM wf_requests WHERE id=? AND status='pending'",(rid,)).fetchone()
            if not r: raise ReviewError('申请已处理或不存在。')
            decision=body.get('decision')
            if decision not in ('approved','rejected'): raise ReviewError('审核结论无效。',422)
            s=self.store.owned(db,r['owner'],r['project'])
            if s['state'] not in TERMINAL: raise ReviewError('任务状态已经改变。')
            if decision=='approved':
                freeze_version(self.store,db,s)
                db.execute('DELETE FROM wf_research_archives WHERE project=?',(s['project'],))
                db.execute("UPDATE wf_subjects SET state='content',major=major+1,minor=0,last_rejection=NULL,revision=revision+1,updated=? WHERE project=?",(stamp(),s['project']))
                db.execute('UPDATE wf_tasks SET round=round+1,artifact=? WHERE project=?',('document' if s['kind']=='research' else None,s['project']))
                self.store.event(db,s['project'],'reopen',{'request':rid,'actor':actor,'reason':r['reason']})
            db.execute('UPDATE wf_requests SET status=?,actor=?,decision=?,decided=? WHERE id=?',(decision,actor,str(body.get('note',''))[:2000],stamp(),rid))
        return {'status':decision}
