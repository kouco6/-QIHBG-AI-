"""Shared workflow schema and transaction guards. Existing independent records stay independent."""
import threading
LOCK = threading.RLock()


def schema(db):
    from data_control_context import schema as management_schema
    management_schema(db)
    # execute individually: executescript would implicitly commit an in-flight transaction.
    for sql in (
        '''CREATE TABLE IF NOT EXISTS wf_flows(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL,type TEXT NOT NULL,planning TEXT UNIQUE,created TEXT NOT NULL)''',
        '''CREATE TABLE IF NOT EXISTS wf_subjects(project TEXT PRIMARY KEY,flow TEXT NOT NULL,owner TEXT NOT NULL,kind TEXT NOT NULL,major INTEGER NOT NULL DEFAULT 1,minor INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL DEFAULT 'content',last_rejection TEXT,revision INTEGER NOT NULL DEFAULT 0,archived INTEGER NOT NULL DEFAULT 0,updated TEXT NOT NULL)''',
        '''CREATE TABLE IF NOT EXISTS wf_materials(id TEXT PRIMARY KEY,project TEXT NOT NULL,content TEXT NOT NULL,created TEXT NOT NULL)''',
        '''CREATE TABLE IF NOT EXISTS wf_files(id TEXT NOT NULL,material TEXT NOT NULL,filename TEXT NOT NULL,mime TEXT NOT NULL,payload BLOB NOT NULL,PRIMARY KEY(id,material))''',
        '''CREATE TABLE IF NOT EXISTS wf_reviews(id TEXT PRIMARY KEY,project TEXT NOT NULL,owner TEXT NOT NULL,level TEXT NOT NULL,major INTEGER NOT NULL,minor INTEGER NOT NULL,material TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',draft TEXT NOT NULL DEFAULT '{}',minutes TEXT,revision INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL,submitted TEXT)''',
        '''CREATE UNIQUE INDEX IF NOT EXISTS wf_pending ON wf_reviews(project) WHERE status='pending' ''',
        '''CREATE TABLE IF NOT EXISTS wf_corrections(id TEXT PRIMARY KEY,review TEXT NOT NULL,body TEXT NOT NULL,actor TEXT NOT NULL,created TEXT NOT NULL)''',
        '''CREATE TABLE IF NOT EXISTS wf_minutes_edits(id TEXT PRIMARY KEY,review TEXT NOT NULL,actor TEXT NOT NULL,actor_name TEXT NOT NULL,action TEXT NOT NULL,before_content TEXT NOT NULL,after_content TEXT NOT NULL,created TEXT NOT NULL)''',
        '''CREATE INDEX IF NOT EXISTS wf_minutes_edits_review ON wf_minutes_edits(review,created)''',
        '''CREATE TABLE IF NOT EXISTS wf_events(id TEXT PRIMARY KEY,project TEXT NOT NULL,action TEXT NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL)''',
        '''CREATE TABLE IF NOT EXISTS wf_plans(project TEXT NOT NULL,stage TEXT NOT NULL,due TEXT,revision INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(project,stage))''',
        '''CREATE TABLE IF NOT EXISTS wf_na(project TEXT NOT NULL,dim TEXT NOT NULL,reason TEXT NOT NULL,PRIMARY KEY(project,dim))''',
        '''CREATE TABLE IF NOT EXISTS wf_tasks(project TEXT PRIMARY KEY,round INTEGER NOT NULL DEFAULT 1,artifact TEXT,link TEXT,engine TEXT NOT NULL DEFAULT '')''',
        '''CREATE TABLE IF NOT EXISTS wf_research_archives(project TEXT PRIMARY KEY,created TEXT NOT NULL)''',
        '''CREATE TABLE IF NOT EXISTS wf_planning_archives(project TEXT PRIMARY KEY,created TEXT NOT NULL)''',
        '''CREATE TABLE IF NOT EXISTS wf_business_versions(project TEXT NOT NULL,major INTEGER NOT NULL,minor INTEGER NOT NULL,round INTEGER NOT NULL,content TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(project,major,minor))''',
        '''CREATE TABLE IF NOT EXISTS wf_publications(id TEXT PRIMARY KEY,project TEXT NOT NULL,major INTEGER NOT NULL,minor INTEGER NOT NULL,round INTEGER NOT NULL,review TEXT UNIQUE NOT NULL,material TEXT NOT NULL,artifact TEXT NOT NULL,created TEXT NOT NULL)''',
        '''CREATE TABLE IF NOT EXISTS wf_requests(id TEXT PRIMARY KEY,project TEXT NOT NULL,owner TEXT NOT NULL,kind TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',actor TEXT,decision TEXT,created TEXT NOT NULL,decided TEXT)''',
        '''CREATE UNIQUE INDEX IF NOT EXISTS wf_request_pending ON wf_requests(project,kind) WHERE status='pending' ''',
        '''CREATE TABLE IF NOT EXISTS wf_orders(owner TEXT NOT NULL,column_name TEXT NOT NULL,ids TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(owner,column_name))''',
    ): db.execute(sql)
    task_cols = {r[1] for r in db.execute('PRAGMA table_info(wf_tasks)')}
    if 'engine' not in task_cols:
        db.execute("ALTER TABLE wf_tasks ADD COLUMN engine TEXT NOT NULL DEFAULT ''")
    # A real default for research; keep the legacy planning output protocol unchanged.
    db.execute("UPDATE wf_tasks SET artifact='document' WHERE artifact IS NULL AND project IN (SELECT project FROM wf_subjects WHERE kind='research')")
    db.execute("UPDATE wf_tasks SET artifact='document' WHERE artifact IS NULL AND engine='planning_center'")


def subject(db, pid, alias='main'):
    exists = db.execute(f"SELECT 1 FROM {alias}.sqlite_master WHERE type='table' AND name='wf_subjects'").fetchone()
    if not exists: return None
    row = db.execute(f'SELECT * FROM {alias}.wf_subjects WHERE project=?', (pid,)).fetchone()
    if not row: return None
    result=dict(row)
    tasks_exist=db.execute(f"SELECT 1 FROM {alias}.sqlite_master WHERE type='table' AND name='wf_tasks'").fetchone()
    task=db.execute(f'SELECT * FROM {alias}.wf_tasks WHERE project=?',(pid,)).fetchone() if tasks_exist else None
    if task:
        engine = task['engine'] if 'engine' in task.keys() else ''
        result.update(unified=True, round=task['round'], engine=engine or '')
    return result


def content_editable(subject):
    return not subject['archived'] and (subject['state'] == 'content' or
            bool(subject.get('unified')) and subject['state'] in ('internal', 'final'))


def guard(db, pid, error, alias='main', deletion=False):
    from data_control_context import available, authorized
    available(db, pid, error, alias)
    s = subject(db, pid, alias)
    if authorized(pid): return s
    if s and (deletion or not content_editable(s)):
        raise error('流程项目不可删除。' if deletion else '当前流程内容只读；评审不通过退回整改后，或结束后重启，才可修改内容。')
    return s


def metadata(db, pid, alias='main'):
    import json
    if not subject(db,pid,alias): return {}
    r=db.execute(f"SELECT minutes FROM {alias}.wf_reviews WHERE project=? AND status='submitted' ORDER BY submitted DESC LIMIT 1",(pid,)).fetchone()
    minutes=json.loads(r['minutes']) if r else {}
    return {'na':{r['dim']:r['reason'] for r in db.execute(f'SELECT * FROM {alias}.wf_na WHERE project=?',(pid,))},
            'remediation':minutes.get('remediation',''),'outcome':minutes.get('outcome')}
