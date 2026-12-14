"""Multiple immutable research templates with separate drafts and explicit activation.

Existing research projects keep their own copied nodes; nothing here rewrites them.
"""
import copy
import json
import secrets
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from research import ResearchError, content as research_content, title as research_title

PREFIX = '/platform/v2/research-templates'
MAX_NODES = 500
MAX_BYTES = 16 * 1024 * 1024
LOCK = threading.RLock()


class ResearchTemplateError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def stamp():
    return datetime.now(timezone.utc).isoformat()


def new_id():
    return secrets.token_hex(16)


def _text(value):
    if value.get('type') == 'text':
        return value.get('text', '')
    return ('\n' if value.get('type') == 'callout' else '').join(_text(c) for c in value.get('content', []))


def _sync(node):
    attrs = node.get('attrs')
    if node.get('type') == 'callout' and isinstance(attrs, dict) and attrs.get('researchInstructions') is True:
        attrs['researchInstructionSource'] = _text(node)
    for child in node.get('content', []) if isinstance(node.get('content'), list) else []:
        _sync(child)


def normalize_nodes(raw):
    """Validate a template tree and refresh instruction snapshots so unedited guidance stays recognizable."""
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_NODES:
        raise ResearchTemplateError('模版须包含1至%d个章节。' % MAX_NODES, 422)
    ids, nodes = set(), []
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get('id'), str) or not 1 <= len(item['id']) <= 64 or item['id'] in ids:
            raise ResearchTemplateError('章节标识无效或重复。', 422)
        ids.add(item['id'])
        parent = item.get('parent')
        if parent is not None and not isinstance(parent, str):
            raise ResearchTemplateError('章节父级无效。', 422)
        try:
            name = research_title(item.get('title'))
            doc = copy.deepcopy(item.get('content'))
            research_content(doc)
        except ResearchError as error:
            raise ResearchTemplateError(str(error), 422) from None
        _sync(doc)
        research_content(doc)
        nodes.append({'id': item['id'], 'parent': parent, 'position': item.get('position', 0), 'title': name, 'content': doc})
    parents = {n['id']: n['parent'] for n in nodes}
    for n in nodes:
        seen, ancestor, depth = {n['id']}, n['parent'], 1
        while ancestor is not None:
            if ancestor not in parents or ancestor in seen:
                raise ResearchTemplateError('章节层级无效或存在循环。', 422)
            seen.add(ancestor)
            ancestor = parents[ancestor]
            depth += 1
            if depth > 80:
                raise ResearchTemplateError('章节层级不能超过80层。', 422)
    # Sibling order is rewritten to consecutive integers while retaining the supplied order.
    ordered = sorted(enumerate(nodes), key=lambda pair: (pair[1]['position'] if type(pair[1]['position']) is int else 0, pair[0]))
    counters = {}
    for _, n in ordered:
        n['position'] = counters.get(n['parent'], 0)
        counters[n['parent']] = n['position'] + 1
    if len(json.dumps(nodes, ensure_ascii=False).encode()) > MAX_BYTES:
        raise ResearchTemplateError('模版内容过大，请精简后重试。', 422)
    return nodes


def _clean(value, label, low, high, blank=False):
    if value is None and blank:
        value = ''
    if not isinstance(value, str) or not low <= len(value.strip()) <= high:
        raise ResearchTemplateError('请填写%s（%d至%d字）。' % (label, low, high) if low else '%s不能超过%d字。' % (label, high), 422)
    return value.strip()


class ResearchTemplates:
    def __init__(self, data):
        data = Path(data)
        self.path = data / 'research-templates.sqlite3'
        data.mkdir(parents=True, exist_ok=True)
        with LOCK:
            setup = sqlite3.connect(self.path, timeout=15)
            try:
                setup.executescript('''
                CREATE TABLE IF NOT EXISTS rt_templates(id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
                    enabled INTEGER NOT NULL DEFAULT 0, is_default INTEGER NOT NULL DEFAULT 0, active_version_id TEXT,
                    revision INTEGER NOT NULL DEFAULT 1, builtin INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL, actor TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS rt_versions(id TEXT PRIMARY KEY, template_id TEXT NOT NULL REFERENCES rt_templates(id) ON DELETE CASCADE,
                    version TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', nodes_json TEXT NOT NULL, node_count INTEGER NOT NULL,
                    created TEXT NOT NULL, actor TEXT NOT NULL, UNIQUE(template_id, version));
                CREATE TABLE IF NOT EXISTS rt_drafts(template_id TEXT PRIMARY KEY REFERENCES rt_templates(id) ON DELETE CASCADE,
                    base_version_id TEXT, nodes_json TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, updated TEXT NOT NULL, actor TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS rt_events(id TEXT PRIMARY KEY, template_id TEXT NOT NULL, action TEXT NOT NULL,
                    previous_version TEXT, next_version TEXT, note TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL, created TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS rt_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
                ''')
            finally:
                setup.close()
            with self.db() as db:
                seeded = db.execute("SELECT value FROM rt_meta WHERE key='builtin_seeded'").fetchone()
                if not seeded:
                    if not db.execute('SELECT 1 FROM rt_templates').fetchone():
                        from research_template import TEMPLATE_ID, TEMPLATE_VERSION, TEMPLATE_NAME, TEMPLATE_DESCRIPTION, builtin_nodes
                        now, vid = stamp(), new_id()
                        nodes = normalize_nodes(builtin_nodes())
                        db.execute('INSERT INTO rt_templates VALUES(?,?,?,?,?,?,?,?,?,?,?)', (TEMPLATE_ID, TEMPLATE_NAME, TEMPLATE_DESCRIPTION, 1, 1, vid, 1, 1, now, now, '系统初始化'))
                        db.execute('INSERT INTO rt_versions VALUES(?,?,?,?,?,?,?,?)', (vid, TEMPLATE_ID, TEMPLATE_VERSION, '内置行业调研模板', json.dumps(nodes, ensure_ascii=False), len(nodes), now, '系统初始化'))
                        self._event(db, TEMPLATE_ID, 'init', None, TEMPLATE_VERSION, '内置模版初始化', '系统初始化')
                    db.execute("INSERT OR REPLACE INTO rt_meta(key, value) VALUES('builtin_seeded', '1')")
            self.path.chmod(0o600)

    @contextmanager
    def db(self):
        with LOCK:
            db = sqlite3.connect(self.path, timeout=15, isolation_level=None)
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('BEGIN IMMEDIATE')
            try:
                yield db
                db.execute('COMMIT')
            except BaseException:
                db.execute('ROLLBACK')
                raise
            finally:
                db.close()

    def _event(self, db, tid, action, previous, following, note, actor):
        db.execute('INSERT INTO rt_events VALUES(?,?,?,?,?,?,?,?)', (new_id(), tid, action, previous, following, note, actor, stamp()))

    def _template(self, db, tid):
        row = db.execute('SELECT * FROM rt_templates WHERE id=?', (tid,)).fetchone() if isinstance(tid, str) else None
        if not row:
            raise ResearchTemplateError('调研模版不存在。', 404)
        return row

    def _version_number(self, db, vid):
        row = db.execute('SELECT version FROM rt_versions WHERE id=?', (vid,)).fetchone() if vid else None
        return row['version'] if row else None

    @staticmethod
    def _check(row, revision):
        if type(revision) is not int or revision != row['revision']:
            raise ResearchTemplateError('模版已被其他管理员更新，请刷新后重试。', 409)

    def _visible(self, row, can_manage):
        return can_manage or bool(row['enabled'] and row['active_version_id'])

    def _summary(self, db, row, can_manage):
        item = {'id': row['id'], 'name': row['name'], 'description': row['description'], 'enabled': bool(row['enabled']),
                'isDefault': bool(row['is_default']), 'builtin': bool(row['builtin']), 'revision': row['revision'],
                'created': row['created'], 'updated': row['updated'], 'actor': row['actor'], 'activeVersionId': row['active_version_id'],
                'activeVersion': self._version_number(db, row['active_version_id'])}
        active = db.execute('SELECT node_count FROM rt_versions WHERE id=?', (row['active_version_id'],)).fetchone() if row['active_version_id'] else None
        draft = db.execute('SELECT * FROM rt_drafts WHERE template_id=?', (row['id'],)).fetchone()
        item['versionCount'] = db.execute('SELECT count(*) FROM rt_versions WHERE template_id=?', (row['id'],)).fetchone()[0]
        item['nodeCount'] = active['node_count'] if active else (len(json.loads(draft['nodes_json'])) if draft else 0)
        if can_manage:
            item.update({'hasDraft': bool(draft), 'draftRevision': draft['revision'] if draft else None, 'draftUpdated': draft['updated'] if draft else None})
        return item

    def listing(self, can_manage, selectable_only=False):
        with self.db() as db:
            rows = db.execute('SELECT * FROM rt_templates').fetchall()
            show_all = can_manage and not selectable_only
            items = [self._summary(db, r, can_manage) for r in rows if (show_all or (r['enabled'] and r['active_version_id']))]
        items.sort(key=lambda i: i['updated'], reverse=True)
        items.sort(key=lambda i: (not i['isDefault'], not i['enabled']))
        return {'items': items, 'canManage': bool(can_manage)}

    def detail(self, tid, can_manage):
        with self.db() as db:
            row = self._template(db, tid)
            if not self._visible(row, can_manage):
                raise ResearchTemplateError('调研模版不存在。', 404)
            result = self._summary(db, row, can_manage)
            result['versions'] = [{'id': v['id'], 'version': v['version'], 'note': v['note'], 'nodeCount': v['node_count'], 'created': v['created'], 'actor': v['actor']}
                                  for v in db.execute('SELECT * FROM rt_versions WHERE template_id=? ORDER BY created DESC, rowid DESC', (tid,))]
            result['events'] = [{'action': e['action'], 'previousVersion': e['previous_version'], 'nextVersion': e['next_version'], 'note': e['note'], 'actor': e['actor'], 'created': e['created']}
                                for e in db.execute('SELECT * FROM rt_events WHERE template_id=? ORDER BY created DESC, rowid DESC LIMIT 50', (tid,))]
            active = db.execute('SELECT nodes_json FROM rt_versions WHERE id=?', (row['active_version_id'],)).fetchone() if row['active_version_id'] else None
            result['activeNodes'] = json.loads(active['nodes_json']) if active else None
            result['draft'] = None
            if can_manage:
                draft = db.execute('SELECT * FROM rt_drafts WHERE template_id=?', (tid,)).fetchone()
                if draft:
                    result['draft'] = {'revision': draft['revision'], 'baseVersionId': draft['base_version_id'], 'updated': draft['updated'], 'actor': draft['actor'], 'nodes': json.loads(draft['nodes_json'])}
            return result

    def get_version(self, tid, vid, can_manage):
        with self.db() as db:
            row = self._template(db, tid)
            if not self._visible(row, can_manage):
                raise ResearchTemplateError('调研模版不存在。', 404)
            version = db.execute('SELECT * FROM rt_versions WHERE id=? AND template_id=?', (vid, tid)).fetchone()
            if not version:
                raise ResearchTemplateError('模版版本不存在。', 404)
            return {'id': version['id'], 'version': version['version'], 'note': version['note'], 'created': version['created'], 'actor': version['actor'], 'nodes': json.loads(version['nodes_json'])}

    def _insert_template(self, db, name, description, nodes, actor, action, source=None):
        tid, now = new_id(), stamp()
        db.execute('INSERT INTO rt_templates VALUES(?,?,?,?,?,?,?,?,?,?,?)', (tid, name, description, 0, 0, None, 1, 0, now, now, actor))
        db.execute('INSERT INTO rt_drafts VALUES(?,?,?,?,?,?)', (tid, None, json.dumps(nodes, ensure_ascii=False), 1, now, actor))
        self._event(db, tid, action, None, None, source or '', actor)
        return tid

    def create(self, body, actor):
        name = _clean(body.get('name'), '模版名称', 1, 120)
        description = _clean(body.get('description'), '模版说明', 0, 500, True)
        action = body.get('action', 'create')
        with self.db() as db:
            if action == 'create':
                nodes = normalize_nodes([{'id': new_id(), 'parent': None, 'position': 0, 'title': '第一章', 'content': {'type': 'doc', 'content': [{'type': 'paragraph'}]}}])
                tid = self._insert_template(db, name, description, nodes, actor, 'create')
            elif action == 'duplicate':
                source = self._template(db, body.get('sourceTemplateId'))
                vid = body.get('sourceVersionId') or source['active_version_id']
                if vid:
                    row = db.execute('SELECT nodes_json FROM rt_versions WHERE id=? AND template_id=?', (vid, source['id'])).fetchone()
                else:
                    row = db.execute('SELECT nodes_json FROM rt_drafts WHERE template_id=?', (source['id'],)).fetchone()
                if not row:
                    raise ResearchTemplateError('来源模版没有可复制的内容。', 422)
                nodes = self._reid(json.loads(row['nodes_json']))
                tid = self._insert_template(db, name, description, normalize_nodes(nodes), actor, 'duplicate', '复制自 ' + source['name'])
            elif action == 'import':
                tid = self._insert_template(db, name, description, normalize_nodes(body.get('nodes')), actor, 'import', '导入为新模版')
            else:
                raise ResearchTemplateError('创建方式无效。', 422)
            return self._summary(db, self._template(db, tid), True)

    @staticmethod
    def _reid(nodes):
        mapping = {n['id']: new_id() for n in nodes}
        return [{**n, 'id': mapping[n['id']], 'parent': mapping.get(n.get('parent'))} for n in nodes]

    def update_meta(self, tid, body, actor):
        with self.db() as db:
            row = self._template(db, tid)
            self._check(row, body.get('revision'))
            name = _clean(body.get('name', row['name']), '模版名称', 1, 120)
            description = _clean(body.get('description', row['description']), '模版说明', 0, 500, True)
            db.execute('UPDATE rt_templates SET name=?,description=?,revision=revision+1,updated=?,actor=? WHERE id=?', (name, description, stamp(), actor, tid))
            return self._summary(db, self._template(db, tid), True)

    def draft_action(self, tid, body, actor):
        action = body.get('action')
        with self.db() as db:
            row = self._template(db, tid)
            draft = db.execute('SELECT * FROM rt_drafts WHERE template_id=?', (tid,)).fetchone()
            now = stamp()
            if action == 'open':
                if not draft:
                    vid = body.get('versionId') or row['active_version_id']
                    source = db.execute('SELECT nodes_json FROM rt_versions WHERE id=? AND template_id=?', (vid, tid)).fetchone() if vid else None
                    if not source:
                        raise ResearchTemplateError('没有可用于创建草稿的版本。', 422)
                    db.execute('INSERT INTO rt_drafts VALUES(?,?,?,?,?,?)', (tid, vid, source['nodes_json'], 1, now, actor))
                    db.execute('UPDATE rt_templates SET updated=? WHERE id=?', (now, tid))
            elif action in ('save', 'import'):
                nodes = normalize_nodes(body.get('nodes'))
                if draft:
                    if type(body.get('draftRevision')) is not int or body['draftRevision'] != draft['revision']:
                        raise ResearchTemplateError('草稿已被其他窗口或管理员更新，请保留本机副本后刷新。', 409)
                    db.execute('UPDATE rt_drafts SET nodes_json=?,revision=revision+1,updated=?,actor=? WHERE template_id=?', (json.dumps(nodes, ensure_ascii=False), now, actor, tid))
                elif action == 'import' or body.get('draftRevision') is None:
                    db.execute('INSERT INTO rt_drafts VALUES(?,?,?,?,?,?)', (tid, row['active_version_id'], json.dumps(nodes, ensure_ascii=False), 1, now, actor))
                else:
                    raise ResearchTemplateError('草稿已不存在，请刷新。', 409)
                db.execute('UPDATE rt_templates SET updated=? WHERE id=?', (now, tid))
                if action == 'import':
                    self._event(db, tid, 'import', None, None, '导入到草稿', actor)
            elif action == 'discard':
                if not draft:
                    raise ResearchTemplateError('草稿已不存在。', 409)
                if not db.execute('SELECT 1 FROM rt_versions WHERE template_id=?', (tid,)).fetchone():
                    raise ResearchTemplateError('尚未发布过版本的模版不能只丢弃草稿，请直接删除模版。', 409)
                if type(body.get('draftRevision')) is not int or body['draftRevision'] != draft['revision']:
                    raise ResearchTemplateError('草稿已被更新，请刷新后重试。', 409)
                db.execute('DELETE FROM rt_drafts WHERE template_id=?', (tid,))
                self._event(db, tid, 'discard', None, None, '放弃草稿', actor)
            else:
                raise ResearchTemplateError('草稿操作无效。', 422)
            row = self._template(db, tid)
        return self.detail(tid, True)

    def publish(self, tid, body, actor):
        version = _clean(body.get('version'), '版本号', 1, 60)
        note = _clean(body.get('note'), '版本说明', 0, 2000, True)
        with self.db() as db:
            row = self._template(db, tid)
            draft = db.execute('SELECT * FROM rt_drafts WHERE template_id=?', (tid,)).fetchone()
            if not draft:
                raise ResearchTemplateError('没有可发布的草稿。', 409)
            if type(body.get('draftRevision')) is not int or body['draftRevision'] != draft['revision']:
                raise ResearchTemplateError('草稿已被更新，请刷新后重试。', 409)
            if db.execute('SELECT 1 FROM rt_versions WHERE template_id=? AND version=?', (tid, version)).fetchone():
                raise ResearchTemplateError('该版本号已被使用，请更换版本号。', 409)
            nodes = normalize_nodes(json.loads(draft['nodes_json']))
            vid = new_id()
            now = stamp()
            db.execute('INSERT INTO rt_versions VALUES(?,?,?,?,?,?,?,?)', (vid, tid, version, note, json.dumps(nodes, ensure_ascii=False), len(nodes), now, actor))
            db.execute('DELETE FROM rt_drafts WHERE template_id=?', (tid,))
            apply_now = body.get('applyNow') is True
            if apply_now:
                previous = self._version_number(db, row['active_version_id'])
                next_enabled = 1 if (body.get('enable') is True or not row['active_version_id']) else row['enabled']
                db.execute('UPDATE rt_templates SET active_version_id=?,enabled=?,revision=revision+1,updated=?,actor=? WHERE id=?', (vid, next_enabled, now, actor, tid))
                self._event(db, tid, 'publish', None, version, note, actor)
                self._event(db, tid, 'apply', previous, version, '发布并立即设为当前生效版', actor)
            else:
                db.execute('UPDATE rt_templates SET revision=revision+1,updated=? WHERE id=?', (now, tid))
                self._event(db, tid, 'publish', None, version, note, actor)
        return self.detail(tid, True)

    def apply_version(self, tid, body, actor):
        with self.db() as db:
            row = self._template(db, tid)
            self._check(row, body.get('revision'))
            version = db.execute('SELECT * FROM rt_versions WHERE id=? AND template_id=?', (body.get('versionId'), tid)).fetchone()
            if not version:
                raise ResearchTemplateError('模版版本不存在。', 404)
            previous = self._version_number(db, row['active_version_id'])
            db.execute('UPDATE rt_templates SET active_version_id=?,enabled=?,revision=revision+1,updated=?,actor=? WHERE id=?', (version['id'], 1 if body.get('enable') is True else row['enabled'], stamp(), actor, tid))
            self._event(db, tid, 'apply', previous, version['version'], '', actor)
        return self.detail(tid, True)

    def change_status(self, tid, body, actor):
        action = body.get('action')
        with self.db() as db:
            row = self._template(db, tid)
            self._check(row, body.get('revision'))
            now = stamp()
            if action == 'enable':
                if not row['active_version_id']:
                    raise ResearchTemplateError('请先发布并应用一个版本后再启用。', 422)
                db.execute('UPDATE rt_templates SET enabled=1,revision=revision+1,updated=?,actor=? WHERE id=?', (now, actor, tid))
            elif action == 'disable':
                if row['is_default']:
                    raise ResearchTemplateError('默认模版不可直接停用，请先将其他模版设为默认或取消默认。', 409)
                db.execute('UPDATE rt_templates SET enabled=0,revision=revision+1,updated=?,actor=? WHERE id=?', (now, actor, tid))
            elif action == 'set_default':
                if not (row['enabled'] and row['active_version_id']):
                    raise ResearchTemplateError('只有已启用且有生效版本的模版可设为默认。', 422)
                db.execute('UPDATE rt_templates SET is_default=0 WHERE id<>?', (tid,))
                db.execute('UPDATE rt_templates SET is_default=1,revision=revision+1,updated=?,actor=? WHERE id=?', (now, actor, tid))
            elif action == 'unset_default':
                db.execute('UPDATE rt_templates SET is_default=0,revision=revision+1,updated=?,actor=? WHERE id=?', (now, actor, tid))
            else:
                raise ResearchTemplateError('状态操作无效。', 422)
            self._event(db, tid, action, None, None, '', actor)
        return self.detail(tid, True)

    def delete_template(self, tid, revision):
        with self.db() as db:
            row = self._template(db, tid)
            self._check(row, revision)
            if row['is_default'] or row['enabled']:
                raise ResearchTemplateError('已启用或默认模版不可直接删除，请先取消默认并停用后再删除。', 409)
            for table in ('rt_drafts', 'rt_events', 'rt_versions'):
                db.execute('DELETE FROM %s WHERE %s=?' % (table, 'template_id'), (tid,))
            db.execute('DELETE FROM rt_templates WHERE id=?', (tid,))
        return {'deleted': True}

    def resolve_for_seed(self, template_id=None):
        with self.db() as db:
            if template_id is None:
                row = db.execute('SELECT * FROM rt_templates WHERE is_default=1 AND enabled=1 AND active_version_id IS NOT NULL').fetchone()
                if not row:
                    return None
            else:
                row = db.execute('SELECT * FROM rt_templates WHERE id=?', (template_id,)).fetchone() if isinstance(template_id, str) else None
                if not row or not row['enabled'] or not row['active_version_id']:
                    raise ResearchTemplateError('所选调研模版不可用或已停用，请重新选择。', 422)
            version = db.execute('SELECT * FROM rt_versions WHERE id=?', (row['active_version_id'],)).fetchone()
            return {'id': row['id'], 'name': row['name'], 'version': version['version'], 'nodes': json.loads(version['nodes_json'])}
