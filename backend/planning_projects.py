"""Private planning aggregates. No legacy service, global state PUT or admin bypass."""
import copy
import hashlib
import json
import secrets
import sqlite3
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from review_schema import LOCK, guard, subject, metadata

PREFIX = '/platform/v2/planning-projects'
DIMS = [f'DIM-{i:02}' for i in range(1, 13)]


class ProjectError(Exception):
    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


def stamp():
    return datetime.now(timezone.utc).isoformat()


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'))


class Projects:
    def __init__(self, path, clock=time.time):
        self.path, self.clock = path, clock
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.db() as db:
            db.executescript('''
            CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL,
              type TEXT NOT NULL,template TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0,
              archived INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL,updated TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS dimensions(project TEXT NOT NULL,dim TEXT NOT NULL,
              revision INTEGER NOT NULL DEFAULT 0,working TEXT NOT NULL,applied TEXT,
              holder TEXT,token TEXT,expires REAL NOT NULL DEFAULT 0,transfer TEXT,
              PRIMARY KEY(project,dim));
            CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,project TEXT NOT NULL,dim TEXT NOT NULL,
              kind TEXT NOT NULL,content TEXT NOT NULL,template TEXT NOT NULL,actor TEXT NOT NULL,created TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS receipts(project TEXT NOT NULL,dim TEXT NOT NULL,key TEXT NOT NULL,
              digest TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(project,dim,key));
            CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY,project TEXT NOT NULL,content TEXT NOT NULL,created TEXT NOT NULL);
            ''')
        path.chmod(0o600)

    @contextmanager
    def db(self):
        with LOCK:
            db = sqlite3.connect(self.path, timeout=10)
            db.row_factory = sqlite3.Row
            try:
                if (self.path.parent/'research.sqlite3').exists():
                    db.execute('ATTACH DATABASE ? AS research', (str(self.path.parent/'research.sqlite3'),))
                db.execute('BEGIN IMMEDIATE')
                yield db
                db.commit()
            except BaseException:
                db.rollback()
                raise
            finally:
                db.close()

    def owned(self, db, owner, pid, editable=False):
        row = db.execute('SELECT * FROM projects WHERE id=? AND owner=?', (pid, owner)).fetchone()
        if not row:
            raise ProjectError('项目不存在或不可访问。', 404)
        if editable and self.has_workflow(db):
            guard(db,pid,ProjectError,'research')
        if editable and row['archived']:
            raise ProjectError('项目已归档，请恢复后编辑。')
        return dict(row)

    def dimension(self, db, pid, dim):
        if dim not in DIMS:
            raise ProjectError('维度不存在。', 404)
        row = db.execute('SELECT * FROM dimensions WHERE project=? AND dim=?', (pid, dim)).fetchone()
        if not row:
            raise ProjectError('维度不存在。', 404)
        return dict(row)

    def has_workflow(self, db):
        return any(r[1]=='research' for r in db.execute('PRAGMA database_list'))

    def workflow(self, db, p):
        from reviews import summary
        s=summary(subject(db,p['id'],'research')) if self.has_workflow(db) else None
        return {**p, 'workflow':{**s,**metadata(db,p['id'],'research')} if s else None}

    def listing(self, owner):
        with self.db() as db:
            return [self.workflow(db,dict(r)) for r in db.execute('''SELECT p.*, (SELECT count(*) FROM dimensions d
                WHERE d.project=p.id AND d.applied IS NOT NULL) AS appliedCount
                FROM projects p WHERE owner=? ORDER BY updated DESC''', (owner,))]

    def create(self, owner, name, kind, template, initial):
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 120 or kind not in ('single', 'system'):
            raise ProjectError('请填写120字以内的产品名称并选择单品或系统。', 422)
        pid, now = secrets.token_hex(16), stamp()
        with self.db() as db:
            db.execute('INSERT INTO projects(id,owner,name,type,template,created,updated) VALUES(?,?,?,?,?,?,?)',
                       (pid, owner, name.strip(), kind, template, now, now))
            for dim in DIMS:
                db.execute('INSERT INTO dimensions(project,dim,working) VALUES(?,?,?)', (pid, dim, encode(initial[dim])))
        return self.get(owner, pid)

    def get(self, owner, pid):
        with self.db() as db:
            project = self.workflow(db, self.owned(db, owner, pid))
            project['dimensions'] = {r['dim']: {'revision': r['revision'], 'working': json.loads(r['working']),
                'applied': json.loads(r['applied']) if r['applied'] else None,
                'holder': r['holder'] if r['expires'] > self.clock() else None,
                'expires': r['expires'], 'transfer': r['transfer']}
                for r in db.execute('SELECT * FROM dimensions WHERE project=?', (pid,))}
            return project

    def lease(self, owner, pid, dim, body):
        window, action = body.get('window'), body.get('action')
        if not isinstance(window, str) or not 8 <= len(window) <= 128:
            raise ProjectError('窗口标识无效。', 422)
        with self.db() as db:
            p = self.owned(db, owner, pid, True)
            d = self.dimension(db, pid, dim)
            active = d['token'] and d['expires'] > self.clock()
            if action == 'request':
                # Snapshot and fence the old writer atomically, including expired holders.
                if d['token'] and d['holder'] != window:
                    self.version(db, p, dim, d['working'], 'draft', owner)
                    db.execute('UPDATE dimensions SET token=NULL,expires=0 WHERE project=? AND dim=?', (pid, dim))
                    active = False
                action = 'acquire'
            if action == 'acquire':
                if active and d['holder'] != window:
                    raise ProjectError('此维度正在另一窗口编辑，可切换至此窗口。')
                if active:
                    if body.get('token') != d['token']:
                        raise ProjectError('请先核对当前窗口的编辑资格。')
                    token = d['token']
                else:
                    token = secrets.token_urlsafe(32)
                db.execute('UPDATE dimensions SET holder=?,token=?,expires=?,transfer=NULL WHERE project=? AND dim=?',
                           (window, token, self.clock()+120, pid, dim))
                return {'token': token, 'revision': d['revision'], 'working': json.loads(d['working'])}
            self.check_writer(d, body)
            if action == 'heartbeat':
                db.execute('UPDATE dimensions SET expires=? WHERE project=? AND dim=?', (self.clock()+120, pid, dim))
                return {'transfer': d['transfer'], 'revision': d['revision']}
            if action == 'release':
                if body.get('revision') != d['revision']:
                    raise ProjectError('请先确认最后一次暂存结果，再结束编辑。')
                db.execute('UPDATE dimensions SET holder=NULL,token=NULL,expires=0,transfer=NULL WHERE project=? AND dim=?', (pid, dim))
                return {'released': True}
            raise ProjectError('编辑资格操作无效。', 422)

    def check_writer(self, d, body):
        if not d['token'] or d['expires'] <= self.clock() or body.get('token') != d['token'] or body.get('window') != d['holder']:
            raise ProjectError('编辑资格已失效，当前修改可保留为本机恢复副本。')

    def write(self, owner, pid, dim, body, validate):
        action, key = body.get('action'), body.get('key')
        if action not in ('autosave', 'draft', 'apply', 'restore') or not isinstance(key, str) or not 8 <= len(key) <= 128:
            raise ProjectError('保存操作或请求标识无效。', 422)
        digest = hashlib.sha256(encode(body).encode()).hexdigest()
        with self.db() as db:
            p = self.owned(db, owner, pid, True)
            d = self.dimension(db, pid, dim)
            receipt = db.execute('SELECT * FROM receipts WHERE project=? AND dim=? AND key=?', (pid, dim, key)).fetchone()
            if receipt:
                if digest != receipt['digest']:
                    raise ProjectError('同一请求标识不能提交不同内容。')
                return {**json.loads(receipt['result']), 'duplicate': True}
            self.check_writer(d, body)
            if type(body.get('revision')) is not int or body['revision'] != d['revision']:
                raise ProjectError('此维度已有新内容，请保留本机修改并核对最新版。')
            value = body.get('content')
            undo_version = None
            if action == 'restore':
                v = db.execute('SELECT * FROM versions WHERE id=? AND project=? AND dim=?', (body.get('version'), pid, dim)).fetchone()
                if not v or v['template'] != p['template']:
                    raise ProjectError('历史版本不存在或模版不兼容。')
                undo_version = self.version(db, p, dim, d['working'], 'before-restore', owner)
                value = json.loads(v['content'])
            errors = validate(dim, value, action == 'apply')
            if errors:
                raise ProjectError('；'.join(errors[:12]), 422)
            raw = encode(value)
            if action in ('draft', 'apply'):
                last = db.execute('SELECT content FROM versions WHERE project=? AND dim=? AND kind=? ORDER BY created DESC LIMIT 1', (pid, dim, action)).fetchone()
                if not last or last['content'] != raw:
                    self.version(db, p, dim, raw, action, owner)
            db.execute('UPDATE dimensions SET working=?,revision=revision+1,expires=? WHERE project=? AND dim=?', (raw, self.clock()+120, pid, dim))
            if action == 'apply':
                db.execute('UPDATE dimensions SET applied=? WHERE project=? AND dim=?', (raw, pid, dim))
            db.execute('UPDATE projects SET updated=? WHERE id=?', (stamp(), pid))
            result = {'revision': d['revision']+1, 'working': value, 'applied': action == 'apply'}
            if undo_version:
                result['undoVersion'] = undo_version
            db.execute('INSERT INTO receipts VALUES(?,?,?,?,?)', (pid, dim, key, digest, encode(result)))
            return result

    def version(self, db, p, dim, raw, kind, actor):
        version_id = secrets.token_hex(16)
        db.execute('INSERT INTO versions VALUES(?,?,?,?,?,?,?,?)', (version_id, p['id'], dim, kind, raw, p['template'], actor, stamp()))
        return version_id

    def history(self, owner, pid, dim, delete=None):
        with self.db() as db:
            self.owned(db, owner, pid, bool(delete))
            self.dimension(db, pid, dim)
            if delete:
                db.execute('DELETE FROM versions WHERE id=? AND project=? AND dim=?', (delete, pid, dim))
            return [{**dict(r), 'content': json.loads(r['content'])} for r in db.execute('SELECT * FROM versions WHERE project=? AND dim=? ORDER BY created DESC', (pid, dim))]

    def manage(self, owner, pid, body, compatible=None):
        with self.db() as db:
            p = self.owned(db, owner, pid)
            if type(body.get('revision')) is not int or p['revision'] != body['revision']:
                raise ProjectError('项目状态已改变，请重新核对。')
            # Even expired leases require explicit recovery/release before destructive project operations.
            holders = [r['dim'] for r in db.execute('SELECT dim FROM dimensions WHERE project=? AND token IS NOT NULL', (pid,))]
            if holders:
                raise ProjectError('请先保存并结束这些维度的编辑：'+'、'.join(holders))
            action = body.get('action')
            flow = subject(db,pid,'research') if self.has_workflow(db) else None
            if flow and action in ('delete','archive','unarchive'):
                raise ProjectError('请通过流程操作归档或恢复；流程项目不可永久删除。')
            if flow:
                guard(db,pid,ProjectError,'research')
            if action == 'delete':
                if not p['archived'] or body.get('confirmation') != '确认删除':
                    raise ProjectError('仅已归档项目可删除，请输入“确认删除”。', 422)
                for table in ('dimensions', 'versions', 'receipts', 'snapshots'):
                    db.execute(f'DELETE FROM {table} WHERE project=?', (pid,))
                db.execute('DELETE FROM projects WHERE id=?', (pid,))
                return {'deleted': True}
            if action in ('archive', 'unarchive'):
                db.execute('UPDATE projects SET archived=?,revision=revision+1,updated=? WHERE id=?', (int(action == 'archive'), stamp(), pid))
            elif action == 'upgrade' and not p['archived'] and compatible:
                dims = [dict(r) for r in db.execute('SELECT * FROM dimensions WHERE project=?', (pid,))]
                compatible(p['template'], body.get('template'), dims)
                db.execute('INSERT INTO snapshots VALUES(?,?,?,?)', (secrets.token_hex(16), pid, encode({'project': p, 'dimensions': dims}), stamp()))
                db.execute('UPDATE projects SET template=?,revision=revision+1,updated=? WHERE id=?', (body['template'], stamp(), pid))
                db.execute('UPDATE dimensions SET revision=revision+1 WHERE project=?', (pid,))
            else:
                raise ProjectError('项目操作无效。', 422)
            return {'updated': True}
