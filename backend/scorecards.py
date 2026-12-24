"""Owner-scoped scorecards. Each write, revision and replay receipt commits together."""
import hashlib
import json
import re
import sqlite3
import zlib
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from uuid import uuid4

from copy import deepcopy
from scorecard_assets import extract, hydrate
from scorecard_example import soundcard
from scorecard_document import blank, check, shape, text, validate

LIMIT = 4 * 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS scorecard_projects(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, mode TEXT NOT NULL,
 vendors INTEGER NOT NULL, metrics INTEGER NOT NULL, revision INTEGER NOT NULL,
 updated TEXT NOT NULL, deleted INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS scorecard_owner ON scorecard_projects(owner,updated DESC);
CREATE TABLE IF NOT EXISTS scorecard_documents(
 project TEXT PRIMARY KEY REFERENCES scorecard_projects(id), content BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS scorecard_revisions(
 project TEXT REFERENCES scorecard_projects(id), revision INTEGER, updated TEXT NOT NULL,
 name TEXT NOT NULL, action TEXT NOT NULL, content BLOB NOT NULL, PRIMARY KEY(project,revision));
CREATE TABLE IF NOT EXISTS scorecard_operations(
 owner TEXT, request TEXT, digest TEXT NOT NULL, project TEXT REFERENCES scorecard_projects(id),
 revision INTEGER NOT NULL, PRIMARY KEY(owner,request));
CREATE TABLE IF NOT EXISTS scorecard_assets(
 project TEXT REFERENCES scorecard_projects(id), id TEXT, mime TEXT NOT NULL, data BLOB NOT NULL,
 PRIMARY KEY(project,id));
PRAGMA user_version=1;
"""


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True,
                      separators=(',', ':')).encode()


# Creation provenance survives edits and renames. A copy starts with action "copy".
PROJECTS = """
SELECT p.*, r.action='example' AS example
FROM scorecard_projects p
JOIN scorecard_revisions r ON r.project=p.id AND r.revision=1
WHERE p.owner=? """


def metadata(row):
    return {k: bool(row[k]) if k in ('deleted', 'example') else row[k] for k in
            ('id', 'name', 'mode', 'revision', 'vendors', 'metrics', 'updated', 'deleted', 'example')}


class Scorecards:
    def __init__(self, path):
        self.path = path
        with self.connection(True) as db:
            version = db.execute('PRAGMA user_version').fetchone()[0]
            check(version in (0, 1), '跑分库版本不兼容。', 503)
            if not version:
                check(not db.execute("SELECT 1 FROM sqlite_master WHERE type='table'").fetchone(),
                      '请指定独立的跑分库。', 503)
                for statement in SCHEMA.split(";"):
                    if statement.strip():
                        db.execute(statement)
            check(db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='scorecard_projects'").fetchone(),
                  '请指定独立的跑分库。', 503)
            # Journal mode is persistent and must be changed outside the schema transaction.
            db.commit()
            mode = db.execute('PRAGMA journal_mode=WAL').fetchone()[0]
            check(mode == 'wal', '跑分库无法启用并发读写。', 503)

    @contextmanager
    def connection(self, write=False):
        with closing(sqlite3.connect(self.path, timeout=15)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
            yield db

    @staticmethod
    def project(db, owner, pid, deleted=False):
        row = db.execute(PROJECTS + 'AND p.id=? AND p.deleted=?',
                         (owner, pid, deleted)).fetchone()
        check(row, '跑分表不存在或无权访问。', 404)
        return metadata(row)

    def listing(self, owner):
        with self.connection() as db:
            return [metadata(r) for r in db.execute(
                PROJECTS + "AND (p.deleted=0 OR r.action!='example') ORDER BY p.updated DESC", (owner,))]

    @staticmethod
    def content(db, pid, version=None):
        if version is None:
            row = db.execute('SELECT content FROM scorecard_documents WHERE project=?', (pid,)).fetchone()
        else:
            row = db.execute('SELECT content FROM scorecard_revisions WHERE project=? AND revision=?',
                             (pid, version)).fetchone()
        check(row, '未找到该版本。', 404)
        return hydrate(db, pid, json.loads(zlib.decompress(row['content'])))

    def read(self, owner, pid, history=False, version=None):
        with self.connection() as db:
            meta = self.project(db, owner, pid)
            if history:
                return dict(items=[dict(r) for r in db.execute(
                    'SELECT revision,updated,name,action FROM scorecard_revisions '
                    'WHERE project=? ORDER BY revision DESC', (pid,))])
            if version is not None:
                return dict(revision=version, document=self.content(db, pid, version))
            return dict(**meta, document=self.content(db, pid))

    def write(self, owner, action, body, pid=None, version=None):
        request = body.get('requestId')
        check(isinstance(request, str) and re.fullmatch('[a-f0-9]{32}', request), '缺少有效操作标识。')
        digest = hashlib.sha256(encode([action, pid, version, body])).hexdigest()
        with self.connection(True) as db:
            receipt = db.execute('SELECT * FROM scorecard_operations WHERE owner=? AND request=?',
                                 (owner, request)).fetchone()
            if action == 'example':
                shape(body, 'requestId')
                check(pid is None)
            if receipt:
                check(receipt['digest'] == digest, '同一操作标识不能用于不同请求。', 409)
                if action == 'example':
                    check(db.execute(PROJECTS + 'AND p.id=? AND p.deleted=0',
                                     (owner, receipt['project'])).fetchone(), '示例已被删除，请刷新后重新导入。', 409)
                return dict(id=receipt['project'], revision=receipt['revision'])
            # BEGIN IMMEDIATE covers lookup and creation even across browser tabs.
            if action == 'example':
                current = db.execute(PROJECTS + "AND p.deleted=0 AND r.action='example'", (owner,)).fetchone()
                if current:
                    return self.record(db, owner, request, digest, current['id'], current['revision'])
            name, doc, creating = self.prepare(db, owner, pid, action, body, version)
            if creating:
                pid = uuid4().hex
            revision = 1 if creating else body['revision'] + 1
            current = validate(doc)[doc['mode']]
            stored = deepcopy(doc)
            assets = extract(stored)
            raw = encode(stored)
            check(len(raw) <= LIMIT, '跑分表超过容量限制。', 413)
            content = zlib.compress(raw)
            now = datetime.now(timezone.utc).isoformat()
            values = (name, doc['mode'], len(current['vendors']), sum(len(s['rows']) for s in current['sections']),
                      revision, now, action == 'trash', pid, owner)
            if creating:
                db.execute('INSERT INTO scorecard_projects(name,mode,vendors,metrics,revision,updated,deleted,id,owner) '
                           'VALUES(?,?,?,?,?,?,?,?,?)', values)
            else:
                db.execute('UPDATE scorecard_projects SET name=?,mode=?,vendors=?,metrics=?,revision=?,updated=?,deleted=? '
                           'WHERE id=? AND owner=?', values)
            db.executemany('INSERT OR IGNORE INTO scorecard_assets VALUES(?,?,?,?)',
                           ((pid, key, *value) for key, value in assets.items()))
            db.execute('INSERT OR REPLACE INTO scorecard_documents VALUES(?,?)', (pid, content))
            db.execute('INSERT INTO scorecard_revisions VALUES(?,?,?,?,?,?)',
                       (pid, revision, now, name, action, content))
            return self.record(db, owner, request, digest, pid, revision)

    @staticmethod
    def record(db, owner, request, digest, pid, revision):
        db.execute('INSERT INTO scorecard_operations VALUES(?,?,?,?,?)',
                   (owner, request, digest, pid, revision))
        return dict(id=pid, revision=revision)

    def prepare(self, db, owner, pid, action, body, version):
        if action == 'example':
            return '专业直播声卡竞品分析 · 示例', soundcard(), True
        if action == 'import' and not pid:
            shape(body, 'requestId name document')
            return text(body['name']), body['document'], True
        if action == 'create':
            shape(body, 'requestId name mode')
            return text(body['name']), blank(body['mode']), True
        meta = self.project(db, owner, pid, action == 'restore')
        check(not (meta['example'] and action == 'restore'), '已删除的个人示例不能恢复，请重新导入。', 409)
        check(type(body.get('revision')) is int and meta['revision'] == body['revision'],
              '跑分表已在其他窗口修改，请核对最新版本。', 409)
        fields = {'import': ' document', 'copy': ' name structure', 'rename': ' name', 'save': ' document',
                  'snapshot': ' document', 'trash': '', 'restore': '', 'revert': ''}
        check(action in fields)
        shape(body, 'requestId revision' + fields[action])
        name = text(body.get('name', meta['name']))
        doc = body['document'] if 'document' in body else self.content(db, pid, version)
        if action == 'import':
            before = self.content(db, pid)
            other = 'single' if validate(doc)['mode'] == 'system' else 'system'
            check(doc[other] == before[other] and doc['weights'] == before['weights'],
                  '导入不能改动另一模式或共享分值。')
        if action == 'copy':
            check(type(body['structure']) is bool)
            if body['structure']:
                for mode in ('single', 'system'):
                    doc[mode]['vendors'] = []
                    for section in doc[mode]['sections']:
                        section.pop('profiles', None)
                        for row in section['rows']:
                            row['cells'] = {}
        return name, doc, action == 'copy'
