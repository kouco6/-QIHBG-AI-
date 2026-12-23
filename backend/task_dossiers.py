"""Formal task dossiers. The standalone beta database is never opened here."""
import hashlib
import json
import re

from data_control_context import ADMIN
from research_v2 import FORMAT, TOTAL, DossierError, asset, encode, fields, referenced_assets, require, stamp, uid, validate
from review_schema import content_editable
from reviews import ReviewError, required
from unified_tasks import Tasks


# Adapters must preserve both protocol validation and workflow errors, including their status.
TASK_ERRORS = (DossierError, ReviewError)
RECENT_RECEIPTS = 200


def _canonical(value):
    try:
        return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'),
                          allow_nan=False).encode()
    except (TypeError, ValueError, RecursionError) as exc:
        raise DossierError('调研请求无法编码为有效的 JSON。') from exc


def _request(action, pid, body):
    key = body['key']
    require(isinstance(key, str) and re.fullmatch(r'[a-zA-Z0-9_-]{16,128}', key), '请求标识无效。')
    return key, hashlib.sha256(_canonical([action, pid, body])).hexdigest()


def _previous(db, owner, request, table="research_dossier_receipts"):
    key, digest = request
    row = db.execute(f'SELECT digest,result FROM {table} WHERE actor=? AND key=?',
                     (owner, key)).fetchone()
    if row:
        require(row['digest'] == digest, '同一请求标识不能用于不同操作。', 409)
        return json.loads(row['result'])


def _record(db, owner, request, pid, table="research_dossier_receipts", **values):
    result = dict(project=pid, **values)
    db.execute(f'INSERT INTO {table} VALUES(?,?,?,?,?,?)',
               (pid, owner, *request, encode(result), stamp()))
    # The first receipt is always created in the same transaction as the project.
    db.execute(f"""DELETE FROM {table} WHERE project=? AND rowid IN (
                  SELECT rowid FROM {table} WHERE project=?
                  ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET ?)
                  AND rowid <> (SELECT min(rowid) FROM {table} WHERE project=?)""",
               (pid, pid, RECENT_RECEIPTS, pid))
    return result


def rename_task(store, db, pid, actor, before, name):
    """Caller has checked owner/nameRevision or the scoped administrator preflight."""
    if before == name:
        return
    if not db.execute('UPDATE research_dossiers SET name_revision=name_revision+1 WHERE project=?',
                      (pid,)).rowcount:
        raise ReviewError('调研正文缺失，无法改名。')
    db.execute('UPDATE wf_flows SET name=? WHERE id=?', (name, pid))
    db.execute('UPDATE research_projects SET name=? WHERE id=?', (name, pid))
    store.event(db, pid, 'rename', dict(actor=actor, before=before, after=name))


def _budget(db, pid, meta, content, extra=None, table='research_dossier_assets'):
    # Account for staged, active and historical bytes once, even after detaching a picture.
    size = db.execute(f'SELECT coalesce(sum(length(payload)),0) FROM {table} WHERE project=?',
                      (pid,)).fetchone()[0]
    project = dict(meta, format=FORMAT, **content)
    if extra:
        project['assets'] = [*content['assets'], extra]
        size += extra['size']
        validate(project)
    require(size + len(encode(project).encode()) <= TOTAL,
            '正文与项目全部图片（含暂存及历史）合计超过 150 MiB。', 413)


def _check(version, actual):
    require(type(version) is int and actual == version, '版本已变化，请保留本机修改并重新载入。', 409)


def _ready(db):
    if ADMIN.get() is not None:
        raise ReviewError('普通入口不接受管理代理。', 403)
    exists = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='research_dossiers'")
    if not exists.fetchone():
        raise ReviewError('正式调研存储尚未初始化。', 503)


class TaskDossiers:
    def __init__(self, reviews):
        self.store = reviews

    def _owned(self, db, owner, pid, write=False):
        _ready(db)
        subject = self.store.owned(db, owner, pid)
        if subject['kind'] != 'research' or subject.get('engine') != 'dossier' or subject['flow'] != pid:
            raise ReviewError('调研不存在或不可访问。', 404)
        row = db.execute("""SELECT p.id,p.owner,p.name,p.revision,p.created AS created_at,p.updated AS updated_at,
                                   d.name_revision FROM research_projects p JOIN research_dossiers d ON d.project=p.id
                            JOIN wf_flows f ON f.id=p.id AND f.owner=p.owner AND f.name=p.name
                            WHERE p.id=? AND p.owner=? AND p.deleted=0""", (pid, owner)).fetchone()
        if not row:
            raise ReviewError('调研不存在或不可访问。', 404)
        writable = content_editable(subject)
        if write and not writable:
            raise ReviewError('当前调研仅可阅读。', 409)
        return dict(row), writable

    def listing(self, owner):
        from research_management import ResearchManagement
        with self.store.db() as db:
            _ready(db)
            return ResearchManagement(self.store).listing(owner, dossiers=True)

    def create(self, owner, body, actor_name='', package=None):
        fields(body, 'key type name', 'due source')
        from dossier_library import seed_project
        name = required(body['name'], '120字以内的调研名称', 120)
        require(body['type'] in ('single', 'system'), '请选择单品或系统。')
        request = _request('create', None, body if package is None else dict(body, digest=hashlib.sha256(package).hexdigest()))
        with self.store.db() as db:
            _ready(db)
            old = _previous(db, owner, request)
            if old:
                self._owned(db, owner, old['project'])
                return old
            pid, now = uid(), stamp()
            Tasks(self.store).start(db, pid, owner, name, 'research', body['type'], now, 'dossier')
            db.execute('UPDATE research_projects SET revision=1 WHERE id=?', (pid,))
            db.execute('''INSERT INTO research_dossiers(project,content,checkpoint_revision,checkpoint_at)
                          VALUES(?,?,1,?)''', (pid, encode(dict(summary='', nodes=[], assets=[])), now))
            if package is not None or 'source' in body:
                seed_project(self, db, owner, pid, body.get('source'), package)
            if body.get('due') is not None:
                from task_progress import Progress
                progress = Progress(self.store)
                row = progress.row(db, owner, pid)
                # Reviews.db shares the outer transaction, including the plan and its audit event.
                progress.plan(owner, pid, dict(stage=row['stage'], revision=row['subject']['revision'],
                                              planRevision=0, due=body['due']), actor_name)
            return _record(db, owner, request, pid, revision=1)

    def read(self, owner, pid):
        with self.store.db() as db:
            meta, writable = self._owned(db, owner, pid)
            name_revision = meta.pop('name_revision')
            raw = db.execute('SELECT content FROM research_dossiers WHERE project=?', (pid,)).fetchone()[0]
            project = dict(**meta, format=FORMAT, **json.loads(raw))
            return dict(project=project, writable=writable, nameRevision=name_revision)

    def rename(self, owner, pid, body):
        fields(body, 'key nameRevision name')
        name = required(body['name'], '120字以内的调研名称', 120)
        request = _request('rename', pid, body)
        with self.store.db() as db:
            meta, _ = self._owned(db, owner, pid)
            old = _previous(db, owner, request)
            if old:
                return old
            revision = meta['name_revision']
            _check(body['nameRevision'], revision)
            rename_task(self.store, db, pid, owner, meta['name'], name)
            revision += int(name != meta['name'])
            return _record(db, owner, request, pid, nameRevision=revision, name=name)

    def upload(self, owner, pid, revision, filename, mime, raw):
        with self.store.db() as db:
            meta, _ = self._owned(db, owner, pid, write=True)
            _check(revision, meta['revision'])
            item = asset(filename, mime, raw)
            existing = db.execute('SELECT metadata FROM research_dossier_assets WHERE project=? AND sha256=?',
                                  (pid, item['sha256'])).fetchone()
            if existing:
                return json.loads(existing[0])
            meta.pop('name_revision')
            content = db.execute('SELECT content FROM research_dossiers WHERE project=?', (pid,)).fetchone()[0]
            _budget(db, pid, meta, json.loads(content), item)
            db.execute('INSERT INTO research_dossier_assets VALUES(?,?,?,?,?,?)',
                       (pid, item['id'], item['sha256'], encode(item), raw, stamp()))
            return item

    def binary(self, owner, pid, aid):
        with self.store.db() as db:
            self._owned(db, owner, pid)
            row = db.execute('SELECT metadata,payload FROM research_dossier_assets WHERE project=? AND id=?',
                             (pid, aid)).fetchone()
            require(row, '调研图片不存在。', 404)
            return json.loads(row['metadata']), row['payload']

    def save(self, owner, pid, body):
        fields(body, 'key revision nodes summary')
        request = _request('save', pid, body)
        with self.store.db() as db:
            meta, _ = self._owned(db, owner, pid, write=True)
            old = _previous(db, owner, request)
            if old:
                return old
            _check(body['revision'], meta['revision'])
            meta.pop('name_revision')
            raw = db.execute('SELECT content FROM research_dossiers WHERE project=?', (pid,)).fetchone()[0]
            previous = json.loads(raw)
            needed = referenced_assets(previous['nodes'], previous['assets'], body['nodes'])
            assets = [json.loads(r['metadata']) for r in db.execute(
                'SELECT id,metadata FROM research_dossier_assets WHERE project=? ORDER BY rowid', (pid,))
                      if r['id'] in needed]
            content = dict(summary=body['summary'], nodes=body['nodes'], assets=assets)
            changed = _canonical(previous) != _canonical(content)
            if changed:
                meta.update(updated_at=stamp(), revision=meta['revision'] + 1)
            validate(dict(**meta, format=FORMAT, **content))
            if changed:
                _budget(db, pid, meta, content)
                # The grace period starts when an image leaves the live document, even on old projects.
                db.executemany('UPDATE research_dossier_assets SET created=? WHERE project=? AND id=?',
                               ((meta['updated_at'], pid, item['id']) for item in previous['assets']
                                if item['id'] not in needed))
                db.execute('UPDATE research_dossiers SET content=? WHERE project=?', (encode(content), pid))
                db.execute('UPDATE research_projects SET revision=?,updated=? WHERE id=?',
                           (meta['revision'], meta['updated_at'], pid))
            from dossier_history import checkpoint
            checkpoint(db, pid, meta['revision'], stamp())
            return _record(db, owner, request, pid, revision=meta['revision'], updated_at=meta['updated_at'])
