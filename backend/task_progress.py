"""Read-only flow projection and stage-scoped plans; existing workflow owns transitions."""
import json
from datetime import date, datetime, timedelta, timezone
from reviews import ReviewError, summary

TZ = timezone(timedelta(hours=8))
TRANSITIONS = ('created', 'submit', 'decision', 'reopen')

def waiting_days(since, events, now):
    """Exclude the union of pause and recycle periods, including overlapping ones."""
    def day(value):return datetime.fromisoformat(value.replace('Z','+00:00')).astimezone(TZ).date()
    start=day(since);stop=now.astimezone(TZ).date();blocked=set();opened=None;excluded=0
    for event in events:
        action=event['action'];at=day(event['created'])
        if at>stop:continue
        before=bool(blocked)
        if action in ('pause','trash'):blocked.add(action)
        else:blocked.discard('pause' if action=='resume' else 'trash')
        if not before and blocked:opened=max(start,at)
        if before and not blocked:
            excluded+=max(0,(at-opened).days);opened=None
    if opened is not None:excluded+=max(0,(stop-opened).days)
    return max(0,(stop-start).days-excluded)

class Progress:
    def __init__(self, reviews): self.store = reviews

    def row(self, db, owner, fid):
        f=db.execute('SELECT * FROM wf_flows WHERE id=? AND owner=?',(fid,owner)).fetchone()
        if not f: raise ReviewError('任务流程不存在或不可访问。',404)
        f=dict(f)
        s=self.store.owned(db,owner,f['planning'] or fid)
        # Stage identity uses immutable transitions, not mutable subject.updated or minutes edits.
        event=db.execute("SELECT id,created FROM wf_events WHERE project=? AND action IN ('created','submit','decision','reopen','withdraw') ORDER BY created DESC,rowid DESC LIMIT 1",(s['project'],)).fetchone()
        stage=event['id'] if event else 'initial'
        since=event['created'] if event else f['created']
        plan=db.execute('SELECT * FROM wf_plans WHERE project=? AND stage=?',(s['project'],stage)).fetchone()
        due=plan['due'] if plan else None
        today=datetime.now(TZ).date()
        terminal=s['state'] in ('ended','established','transferred')
        timing='finished' if terminal else 'unset' if not due else 'overdue' if date.fromisoformat(due)<today else 'soon' if date.fromisoformat(due)<=today+timedelta(days=2) else 'scheduled'
        latest=db.execute("SELECT id,minutes,submitted FROM wf_reviews WHERE project IN (SELECT project FROM wf_subjects WHERE flow=?) AND status='submitted' ORDER BY submitted DESC LIMIT 1",(fid,)).fetchone()
        pending=db.execute("SELECT id FROM wf_reviews WHERE project=? AND status='pending'",(s['project'],)).fetchone()
        ready=None
        pc_summary=None
        if s['kind']=='planning':
            if s.get('engine')=='planning_center':
                pc_row=db.execute('SELECT id,preset,template_name,template_version,theme_pack_id,updated FROM pc_projects WHERE id=? AND deleted=0',(s['project'],)).fetchone()
                if pc_row:
                    en_cnt=db.execute('SELECT count(*) FROM pc_sections WHERE project_id=? AND enabled=1',(s['project'],)).fetchone()[0]
                    tot_cnt=db.execute('SELECT count(*) FROM pc_sections WHERE project_id=?',(s['project'],)).fetchone()[0]
                    pc_summary={
                        'templateName':(pc_row['template_name'] if 'template_name' in pc_row.keys() else '') or pc_row['preset'],
                        'templateVersion':(pc_row['template_version'] if 'template_version' in pc_row.keys() else '') or '',
                        'enabledCount':en_cnt,
                        'totalCount':tot_cnt,
                    }
            else:
                ready=db.execute('SELECT count(*) FROM planning.dimensions d WHERE d.project=? AND (d.applied IS NOT NULL OR EXISTS(SELECT 1 FROM wf_na n WHERE n.project=d.project AND n.dim=d.dim))',(s['project'],)).fetchone()[0]
        placement=db.execute("SELECT created FROM wf_events WHERE project=? AND action IN ('created','submit','decision','reopen','resume','withdraw') ORDER BY created DESC,rowid DESC LIMIT 1",(s['project'],)).fetchone()
        extra={'placement':placement[0] if placement else f['created'],'unified':bool(s.get('unified')),'planningCenter':pc_summary}
        if s.get('unified'):
            from unified_tasks import is_task
            task=dict(is_task(db,s['project']));extra['task']=task
            completed=db.execute('SELECT created FROM wf_publications WHERE project=? ORDER BY created DESC LIMIT 1',(s['project'],)).fetchone()
            extra['completedAt']=completed[0] if completed else None
            extra['published']=bool(db.execute('SELECT 1 FROM wf_publications WHERE project=?',(s['project'],)).fetchone())
            extra['request']=bool(db.execute("SELECT 1 FROM wf_requests WHERE project=? AND status='pending'",(s['project'],)).fetchone())
            if s.get('engine') == 'dossier':
                meta = db.execute('''SELECT p.updated,p.revision,d.name_revision FROM research_projects p
                                     JOIN research_dossiers d ON d.project=p.id
                                     WHERE p.id=? AND p.owner=? AND p.deleted=0''', (s['project'], owner)).fetchone()
                updated = meta['updated'] if meta else None
                if meta:
                    extra['nameRevision'] = meta['name_revision']
                    extra['projectRevision'] = meta['revision']
            elif s['kind']=='research':
                updated=db.execute('SELECT max(t) FROM (SELECT updated t FROM research_nodes WHERE project=? AND deleted=0 UNION ALL SELECT f.created FROM research_files f JOIN research_nodes n ON n.id=f.node WHERE n.project=? AND n.deleted=0)',(s['project'],s['project'])).fetchone()[0]
            elif s.get('engine')=='planning_center':
                updated=db.execute('SELECT max(t) FROM (SELECT updated t FROM pc_projects WHERE id=? UNION ALL SELECT updated FROM pc_sections WHERE project_id=? UNION ALL SELECT created FROM pc_exports WHERE project_id=?)',(s['project'],s['project'],s['project'])).fetchone()[0]
            else:
                updated=db.execute("SELECT max(t) FROM (SELECT created t FROM planning.versions WHERE project=? AND kind='apply' UNION ALL SELECT created FROM wf_events WHERE project=? AND action='na')",(s['project'],s['project'])).fetchone()[0]
            extra['contentUpdated']=updated or f['created']
            periods=db.execute("SELECT action,created FROM wf_events WHERE project=? AND action IN ('pause','resume','trash','restore') ORDER BY created,rowid",(s['project'],))
            extra['waitDays']=waiting_days(since,periods,datetime.now(TZ))
        return {**f, **extra, 'subject':summary(s), 'stage':stage,'since':since,'days':max(0,(datetime.now(timezone.utc)-datetime.fromisoformat(since.replace('Z','+00:00'))).days),'due':due,'planRevision':plan['revision'] if plan else 0,'timing':timing,'ready':ready,'latest':{'id':latest['id'],'minutes':json.loads(latest['minutes']),'submitted':latest['submitted']} if latest else None,'pending':pending['id'] if pending else None}

    def listing(self, owner):
        with self.store.db() as db:
            return self.ordered(db,owner)

    def detail(self, owner, fid):
        with self.store.db() as db:
            row=self.row(db,owner,fid)
            row['publications']=[dict(r) for r in db.execute('SELECT * FROM wf_publications WHERE project=? ORDER BY created DESC',(row['subject']['project'],))]
            row['versions']=[dict(r) for r in db.execute('SELECT major,minor,round,created FROM wf_business_versions WHERE project=? ORDER BY major DESC,minor DESC',(row['subject']['project'],))]
            if row['subject'].get('engine') == 'dossier':
                row['files'] = [dict(f) for f in db.execute("""SELECT f.id,f.filename FROM wf_files f
                    JOIN wf_materials m ON m.id=f.material WHERE m.project=? AND f.id=f.material
                    AND json_extract(m.content,'$.kind')='dossier-file'
                    AND f.id=(SELECT artifact FROM wf_tasks WHERE project=m.project)""", (fid,))]
            elif row['subject']['kind']=='research':
                row['files']=[dict(r) for r in db.execute('SELECT f.id,f.filename FROM research_files f JOIN research_nodes n ON n.id=f.node WHERE n.project=? AND n.deleted=0',(row['subject']['project'],))]
            elif row['subject'].get('engine')=='planning_center':
                row['files']=[dict(r) for r in db.execute("SELECT id,filename,theme_name,slide_count,size_bytes,note,created FROM pc_exports WHERE project_id=? AND kind='wps_final' ORDER BY created DESC",(row['subject']['project'],))]
            else:
                row['files']=[]
            row['subjects']=[summary(dict(r)) for r in db.execute('SELECT * FROM wf_subjects WHERE flow=? ORDER BY kind DESC',(fid,))]
            row['events']=[{**dict(r),'body':json.loads(r['body'])} for r in db.execute('SELECT e.* FROM wf_events e JOIN wf_subjects s ON s.project=e.project WHERE s.flow=? ORDER BY e.created DESC,e.rowid DESC',(fid,))]
            row['reviews']=[{**dict(r),'minutes':json.loads(r['minutes']) if r['minutes'] else None} for r in db.execute('SELECT r.id,r.project,r.level,r.status,r.major,r.minor,r.created,r.submitted,r.material,r.minutes,s.kind FROM wf_reviews r JOIN wf_subjects s ON s.project=r.project WHERE s.flow=? ORDER BY r.created DESC',(fid,))]
            return row

    def plan(self, owner, fid, body, actor):
        with self.store.db() as db:
            row=self.row(db,owner,fid);s=row['subject']
            self.store.check(s,body)
            if s['archived'] or s['state'] in ('ended','established','transferred'): raise ReviewError('已归档或已结束阶段不可调整计划。')
            if body.get('stage')!=row['stage'] or type(body.get('planRevision')) is not int or body['planRevision']!=row['planRevision']: raise ReviewError('阶段或计划已更新，请刷新后核对。')
            due=body.get('due')
            if due is not None:
                if not isinstance(due,str): raise ReviewError('计划日期无效。',422)
                try:
                    if date.fromisoformat(due).isoformat()!=due: raise ValueError()
                except ValueError: raise ReviewError('计划日期无效。',422)
            if due!=row['due']:
                db.execute('INSERT INTO wf_plans VALUES(?,?,?,?) ON CONFLICT(project,stage) DO UPDATE SET due=excluded.due,revision=excluded.revision',(s['project'],row['stage'],due,row['planRevision']+1))
                self.store.event(db,s['project'],'plan',{'stage':row['stage'],'before':row['due'],'after':due,'actor':owner,'actorName':actor})
        return self.detail(owner,fid)

    def reorder(self, owner, body):
        column=body.get('column');ids=body.get('ids');expected=body.get('expected')
        if column not in ('research','planning','internal','final','done') or not isinstance(ids,list) or not ids or any(not isinstance(i,str) for i in ids) or len(set(ids))!=len(ids): raise ReviewError('排序请求无效。',422)
        with self.store.db() as db:
            rows=self.ordered(db,owner)
            full=[r for r in rows if not r['subject']['archived'] and self.group(r)==column]
            tokens=[r['id']+':'+r['placement'] for r in full]
            if expected!=tokens: raise ReviewError('任务或排序已变化，请刷新后重新排序。')
            if any(i not in {r['id'] for r in full} for i in ids): raise ReviewError('只能在同一列内排序。')
            iterator=iter(ids)
            result=[next(iterator) if r['id'] in ids else r['id'] for r in full]
            placements={r['id']:r['placement'] for r in full}
            db.execute('INSERT INTO wf_orders(owner,column_name,ids) VALUES(?,?,?) ON CONFLICT(owner,column_name) DO UPDATE SET ids=excluded.ids,revision=revision+1',(owner,column,json.dumps([i+':'+placements[i] for i in result])))
        return self.listing(owner)

    @staticmethod
    def group(row):
        s=row['subject']
        return 'done' if s['state'] in ('ended','established','transferred') else s['state'] if s['state'] in ('internal','final') else s['kind']

    def ordered(self, db, owner):
        rows=[]
        for flow in db.execute('SELECT id FROM wf_flows WHERE owner=? AND NOT EXISTS(SELECT 1 FROM dc_trash t JOIN wf_subjects s ON s.project=t.project WHERE s.flow=wf_flows.id) ORDER BY created DESC,id',(owner,)).fetchall():
            try:rows.append(self.row(db,owner,flow['id']))
            except ReviewError as error:
                if error.status==404:continue
                raise
        result=[]
        for column in ('research','planning','internal','final','done'):
            members=sorted([r for r in rows if self.group(r)==column],key=lambda r:r['placement'],reverse=True)
            order=db.execute('SELECT ids FROM wf_orders WHERE owner=? AND column_name=?',(owner,column)).fetchone()
            saved=json.loads(order[0]) if order else []
            position={token:i for i,token in enumerate(saved)}
            members.sort(key=lambda r:position.get(r['id']+':'+r['placement'],-1))
            result.extend(members)
        return result
