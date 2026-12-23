"""Platform-owned research data adapter for the AGPL Docmost editor.

No Docmost account, workspace, JWT or enterprise service is used here.
"""
import base64
import hashlib
import json
import secrets
import sqlite3
import zlib
from contextlib import contextmanager
from datetime import datetime, timezone
from review_schema import LOCK, schema, guard, subject, metadata

PREFIX = '/platform/v2/research'
ALLOWED_NODES = set('doc text paragraph heading hardBreak horizontalRule bulletList orderedList listItem taskList taskItem blockquote codeBlock table tableCell tableHeader tableRow image video audio attachment excalidraw drawio pdf details detailsSummary detailsContent callout mathBlock mathInline columns column tabs tab tabLabel tabPanel status footnotes footnote footnoteReference pageBreak embed youtube'.split())
EMPTY = {'type': 'doc', 'content': [{'type': 'paragraph'}]}
RECENT_FINE_SAVES = 3
SAVE_COALESCE_SECONDS = 300
MAX_SAVE_VERSIONS = 20
MAX_RECEIPTS_PER_NODE = 20
MAX_SNAPSHOTS_PER_PROJECT = 50
ZLIB_PREFIX = 'z:'


def pack_version_content(raw):
    raw_bytes = raw.encode('utf-8')
    if len(raw_bytes) < 256:
        return raw
    compressed = ZLIB_PREFIX + base64.b64encode(zlib.compress(raw_bytes, 6)).decode('ascii')
    return compressed if len(compressed) < len(raw) else raw


def unpack_version_content(stored):
    if isinstance(stored, str) and stored.startswith(ZLIB_PREFIX):
        return zlib.decompress(base64.b64decode(stored[2:])).decode('utf-8')
    return stored


class ResearchError(Exception):
    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'))


def stamp():
    return datetime.now(timezone.utc).isoformat()


def title(value):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 160:
        raise ResearchError('请输入160字以内的名称。', 422)
    return value.strip()


def content(value):
    if not isinstance(value, dict) or value.get('type') != 'doc':
        raise ResearchError('正文须为编辑器文档。', 422)
    try:
        raw = encode(value)
        if len(raw.encode()) > 2 * 1024 * 1024:
            raise ValueError()
        text, count = [], 0
        def walk(node, depth=0):
            nonlocal count
            count += 1
            if depth > 80 or count > 30000 or not isinstance(node, dict) or node.get('type') not in ALLOWED_NODES:
                raise ValueError()
            if node.get('type') == 'text':
                if not isinstance(node.get('text'), str):
                    raise ValueError()
                text.append(node['text'])
            attrs = node.get('attrs', {})
            if not isinstance(attrs, dict):
                raise ValueError()
            for key in ('alt', 'name', 'title', 'latex', 'text'):
                if isinstance(attrs.get(key), str):
                    text.append(attrs[key])
            if node['type'] in ('tableCell', 'tableHeader'):
                for dimension in ('colspan','rowspan'):
                    if dimension in attrs and (type(attrs[dimension]) is not int or not 1<=attrs[dimension]<=100):
                        raise ValueError()
                widths=attrs.get('colwidth')
                if widths is not None and (not isinstance(widths,list) or any(type(w) is not int or w<=0 for w in widths)):
                    raise ValueError()
            for key in ('src', 'url', 'href', 'draftSrc'):
                val = attrs.get(key)
                if val and (not isinstance(val, str) or val.strip().lower().startswith(('javascript:', 'data:text/html', 'vbscript:'))):
                    raise ValueError()
            for mark in node.get('marks', []):
                if not isinstance(mark, dict):
                    raise ValueError()
                href = mark.get('attrs', {}).get('href', '')
                if href and (not isinstance(href, str) or href.strip().lower().startswith(('javascript:', 'vbscript:', 'data:'))):
                    raise ValueError()
            children = node.get('content', [])
            if not isinstance(children, list):
                raise ValueError()
            for child in children:
                walk(child, depth + 1)
        walk(value)
        return raw, ' '.join(text)
    except (ValueError, TypeError, RecursionError):
        raise ResearchError('正文结构无效或过大，请分成多个节点。', 422)


class Research:
    def __init__(self, path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.db() as db:
            db.executescript('''
            CREATE TABLE IF NOT EXISTS research_projects(
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL,
                planning_project_id TEXT, revision INTEGER NOT NULL DEFAULT 0,
                deleted INTEGER NOT NULL DEFAULT 0, deleted_at TEXT,
                created TEXT NOT NULL, updated TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS research_nodes(
                id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES research_projects(id),
                parent TEXT, position INTEGER NOT NULL, title TEXT NOT NULL,
                content TEXT NOT NULL, plain TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 0,
                deleted INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS research_tree ON research_nodes(project,parent,position);
            CREATE TABLE IF NOT EXISTS research_versions(
                id TEXT PRIMARY KEY, node TEXT NOT NULL REFERENCES research_nodes(id),
                title TEXT NOT NULL, content TEXT NOT NULL, revision INTEGER NOT NULL,
                kind TEXT NOT NULL, created TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS research_receipts(
                node TEXT NOT NULL,key TEXT NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL,
                PRIMARY KEY(node,key));
            CREATE TABLE IF NOT EXISTS research_files(
                id TEXT PRIMARY KEY,node TEXT NOT NULL REFERENCES research_nodes(id),
                filename TEXT NOT NULL,mime TEXT NOT NULL, size INTEGER NOT NULL,sha256 TEXT NOT NULL,
                payload BLOB NOT NULL,created TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS research_snapshots(
                id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES research_projects(id),
                label TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
                manifest TEXT NOT NULL, node_count INTEGER NOT NULL DEFAULT 0,
                created TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS research_snapshots_project ON research_snapshots(project,created);
            CREATE TABLE IF NOT EXISTS research_snapshot_refs(
                snapshot TEXT NOT NULL REFERENCES research_snapshots(id) ON DELETE CASCADE,
                version TEXT NOT NULL REFERENCES research_versions(id),
                PRIMARY KEY(snapshot,version));
            CREATE INDEX IF NOT EXISTS research_snapshot_refs_version ON research_snapshot_refs(version);
            ''')
            for table_name, fields in {
                'research_projects': [('template_id', "TEXT"), ('template_version', "TEXT"), ('template_name', "TEXT")],
                'research_nodes': [('requirements', "TEXT NOT NULL DEFAULT ''")],
                'research_versions': [('requirements', "TEXT NOT NULL DEFAULT ''")],
            }.items():
                present = {r['name'] for r in db.execute('PRAGMA table_info('+table_name+')')}
                for field, definition in fields:
                    if field not in present:
                        db.execute('ALTER TABLE '+table_name+' ADD COLUMN '+field+' '+definition)
            schema(db)
            columns = {r['name'] for r in db.execute('PRAGMA table_info(research_projects)')}
            if 'deleted' not in columns:
                db.execute('ALTER TABLE research_projects ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0')
            if 'deleted_at' not in columns:
                db.execute('ALTER TABLE research_projects ADD COLUMN deleted_at TEXT')
        path.chmod(0o600)

    @contextmanager
    def db(self):
        from data_control_context import TRANSACTION
        active = TRANSACTION.get()
        if active is not None and active[0] == self.path.parent:
            yield active[1]
            return
        with LOCK:
            db = sqlite3.connect(self.path, timeout=15)
            db.row_factory = sqlite3.Row
            try:
                db.execute('PRAGMA foreign_keys=ON')
                db.execute('BEGIN IMMEDIATE')
                yield db
                db.commit()
            except BaseException:
                db.rollback()
                raise
            finally:
                db.close()

    def owned(self, db, owner, pid, include_deleted=False):
        from data_control_context import available
        available(db, pid, ResearchError)
        row = db.execute('SELECT * FROM research_projects WHERE id=? AND owner=? '
                         "AND NOT EXISTS(SELECT 1 FROM wf_tasks WHERE project=research_projects.id AND engine='dossier')", (pid, owner)).fetchone()
        if not row or (row['deleted'] and not include_deleted):
            raise ResearchError('调研项目不存在或不可访问。', 404)
        return dict(row)

    def node(self, db, owner, nid, deleted=False):
        row = db.execute('SELECT n.* FROM research_nodes n JOIN research_projects p ON p.id=n.project WHERE n.id=? AND p.owner=? AND p.deleted=0', (nid, owner)).fetchone()
        if not row or (row['deleted'] and not deleted):
            raise ResearchError('节点不存在或不可访问。', 404)
        from data_control_context import available
        available(db, row['project'], ResearchError)
        return dict(row)

    def check(self, row, revision):
        if type(revision) is not int or revision != row['revision']:
            raise ResearchError('内容已在其他窗口更新，请保留本机副本并重新载入。', 409)

    def pack(self, node):
        return {**node, 'content': json.loads(unpack_version_content(node['content']))}

    def workflow(self, db, p):
        from reviews import summary
        s=summary(subject(db,p['id']))
        return {**p, 'workflow':{**s,**metadata(db,p['id'])} if s else None}

    def listing(self, owner, deleted=False):
        with self.db() as db:
            from data_control_context import available
            result=[]
            for row in db.execute('SELECT p.*, (SELECT count(*) FROM research_nodes n WHERE n.project=p.id AND n.deleted=0) AS node_count FROM research_projects p WHERE p.owner=? AND p.deleted=? AND NOT EXISTS(SELECT 1 FROM dc_trash t WHERE t.project=p.id) '
                                  "AND NOT EXISTS(SELECT 1 FROM wf_tasks WHERE project=p.id AND engine='dossier') "
                                  'ORDER BY p.updated DESC', (owner, int(deleted))):
                try:available(db,row['id'],ResearchError)
                except ResearchError as error:
                    if error.status==404:continue
                    raise
                result.append(self.workflow(db,dict(row)))
            return result

    def manage(self, owner, pid, body):
        action = body.get('action')
        if action not in ('delete', 'restore'):
            raise ResearchError('调研项目操作无效。', 422)
        with self.db() as db:
            project = self.owned(db, owner, pid, include_deleted=True)
            guard(db, pid, ResearchError, deletion=True)
            self.check(project, body.get('revision'))
            deleting = action == 'delete'
            if bool(project['deleted']) == deleting:
                raise ResearchError('项目状态已变化，请刷新列表。', 409)
            now = stamp()
            if deleting:
                from data_control_context import move_to_trash
                move_to_trash(db,pid,owner,'用户删除独立调研','research')
                db.execute('UPDATE research_projects SET revision=revision+1,updated=? WHERE id=?',(now,pid))
                return {'id':pid,'deleted':True,'recycled':True,'revision':project['revision']+1}
            db.execute('UPDATE research_projects SET deleted=?,deleted_at=?,revision=revision+1,updated=? WHERE id=?', (int(deleting), now if deleting else None, now, pid))
        return {'id': pid, 'deleted': deleting, 'revision': project['revision']+1}

    def create(self, owner, body):
        pid, now = secrets.token_hex(16), stamp()
        name = title(body.get('name'))
        standard = body.get('standardFlow') is True
        if standard and (len(name)>120 or body.get('type') not in ('single', 'system') or body.get('planningProjectId')):
            raise ResearchError('标准流程请选产品类型并从独立调研开始。', 422)
        with self.db() as db:
            db.execute('INSERT INTO research_projects(id,owner,name,planning_project_id,created,updated) VALUES(?,?,?,?,?,?)', (pid, owner, name, body.get('planningProjectId'), now, now))
            if standard:
                from research_template import seed
                from research_templates import ResearchTemplateError
                try:
                    seed(db, pid, now, self.path.parent, body.get('templateId'))
                except ResearchTemplateError as error:
                    raise ResearchError(str(error), error.status) from None
                db.execute('INSERT INTO wf_flows(id,owner,name,type,created) VALUES(?,?,?,?,?)', (pid,owner,name,body['type'],now))
                db.execute('INSERT INTO wf_subjects(project,flow,owner,kind,updated) VALUES(?,?,?,?,?)',(pid,pid,owner,'research',now))
        return self.get(owner, pid)

    def get(self, owner, pid):
        with self.db() as db:
            project = self.workflow(db, self.owned(db, owner, pid))
            if project.get('template_id') == 'industry-research' and not project.get('template_name'):
                project['template_name'] = '行业调研模板'
            project['nodes'] = [self.pack(dict(r)) for r in db.execute('SELECT * FROM research_nodes WHERE project=? AND deleted=0 ORDER BY position,created,id', (pid,))]
            return project

    def version(self, db, node, kind):
        vid = secrets.token_hex(16)
        stored = pack_version_content(node['content'])
        db.execute('INSERT INTO research_versions(id,node,title,content,revision,kind,created,requirements) VALUES(?,?,?,?,?,?,?,?)', (vid, node['id'], node['title'], stored, node['revision'], kind, stamp(), node.get('requirements', '')))
        return vid

    def compact_versions(self, db, nid):
        """Keep the 3 most recent immutable saves, coalesce older saves per 5-minute window, cap unpinned auto-saves at 20, and never drop snapshot-pinned rows."""
        rows = db.execute(
            "SELECT id, created FROM research_versions WHERE node=? AND kind='save' ORDER BY rowid DESC",
            (nid,),
        ).fetchall()
        if len(rows) <= RECENT_FINE_SAVES:
            return
        pinned_ids = {
            r['version']
            for r in db.execute(
                'SELECT DISTINCT r.version FROM research_snapshot_refs r JOIN research_versions v ON v.id=r.version WHERE v.node=?',
                (nid,),
            )
        }
        keep_ids = {r['id'] for r in rows[:RECENT_FINE_SAVES]} | pinned_ids
        seen_buckets = set()
        for r in rows[RECENT_FINE_SAVES:]:
            if len(keep_ids - pinned_ids) >= MAX_SAVE_VERSIONS:
                break
            try:
                ts = int(datetime.fromisoformat(r['created']).timestamp())
                bucket = ts // SAVE_COALESCE_SECONDS
            except (ValueError, TypeError):
                bucket = r['id']
            if bucket not in seen_buckets:
                seen_buckets.add(bucket)
                keep_ids.add(r['id'])
        drop_ids = [r['id'] for r in rows if r['id'] not in keep_ids]
        if drop_ids:
            placeholders = ','.join('?' for _ in drop_ids)
            db.execute(f"DELETE FROM research_versions WHERE node=? AND id IN ({placeholders})", [nid, *drop_ids])

    def prune_receipts(self, db, nid):
        db.execute(
            'DELETE FROM research_receipts WHERE node=? AND rowid NOT IN (SELECT rowid FROM research_receipts WHERE node=? ORDER BY rowid DESC LIMIT ?)',
            (nid, nid, MAX_RECEIPTS_PER_NODE),
        )

    def structure(self, owner, pid, body):
        with self.db() as db:
            p = self.owned(db, owner, pid)
            guard(db,pid,ResearchError)
            if subject(db,pid) and body.get('action')=='rename-project':
                raise ResearchError('流程产品名称创建后锁定。')
            self.check(p, body.get('revision'))
            rows = {r['id']: dict(r) for r in db.execute('SELECT * FROM research_nodes WHERE project=? AND deleted=0', (pid,))}
            action, nid, parent = body.get('action'), body.get('nodeId'), body.get('parent')
            now = stamp()
            if action == 'rename-project':
                db.execute('UPDATE research_projects SET name=? WHERE id=?', (title(body.get('name')), pid))
            elif action == 'create':
                if len(rows) >= 1000:
                    raise ResearchError('每个调研项目最多1000个节点。', 422)
                if parent is not None and parent not in rows:
                    raise ResearchError('上级节点不存在。', 422)
                ancestor, depth = parent, 0
                while ancestor is not None:
                    ancestor=rows[ancestor]['parent'];depth+=1
                    if depth>=80:
                        raise ResearchError('目录层级过深，请调整目录。',422)
                nid = secrets.token_hex(16)
                init_raw, init_plain = content(body['content']) if 'content' in body and body['content'] is not None else (encode(EMPTY), '')
                init_req = body.get('requirements', '')
                if not isinstance(init_req, str) or len(init_req) > 16000:
                    raise ResearchError('填写要求须为16000字以内的文字。', 422)
                if sum(len(r['content'].encode()) for r in rows.values()) + len(init_raw.encode()) > 32 * 1024 * 1024:
                    raise ResearchError('项目正文过大，请拆分调研项目。', 422)
                after_id = body.get('afterNodeId')
                siblings = sorted((r for r in rows.values() if r['parent'] == parent), key=lambda r: (r['position'], r['created'], r['id']))
                if isinstance(after_id, str) and any(r['id'] == after_id for r in siblings):
                    pos = next(i for i, r in enumerate(siblings) if r['id'] == after_id) + 1
                    for i, r in enumerate(siblings):
                        db.execute('UPDATE research_nodes SET position=? WHERE id=?', (i if i < pos else i + 1, r['id']))
                else:
                    pos = max([r['position'] for r in siblings] + [-1]) + 1
                db.execute('INSERT INTO research_nodes(id,project,parent,position,title,content,plain,requirements,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)', (nid, pid, parent, pos, title(body.get('title')), init_raw, init_plain, init_req, now, now))
                self.version(db, dict(db.execute('SELECT * FROM research_nodes WHERE id=?', (nid,)).fetchone()), 'create')
            elif action == 'duplicate':
                if nid not in rows:
                    raise ResearchError('节点不存在。', 404)
                ids = [nid]
                for source in ids:
                    ids.extend(r['id'] for r in sorted(rows.values(), key=lambda r:(r['position'],r['created'],r['id'])) if r['parent'] == source)
                expected = body.get('nodes')
                if not isinstance(expected, dict) or any(type(expected.get(i)) is not int or expected[i] != rows[i]['revision'] for i in ids):
                    raise ResearchError('待复制的章节已更新，请刷新并确认保存后重试。')
                if len(rows) + len(ids) > 1000:
                    raise ResearchError('复制后节点数超过1000。', 422)
                if sum(len(r['content'].encode()) for r in rows.values()) + sum(len(rows[i]['content'].encode()) for i in ids) > 32*1024*1024:
                    raise ResearchError('复制后项目正文超过32MB。', 422)
                node_map = {i: secrets.token_hex(16) for i in ids}
                placeholders = ','.join('?' for _ in ids)
                file_size = db.execute('SELECT coalesce(sum(size),0) FROM research_files WHERE node IN ('+placeholders+')', ids).fetchone()[0]
                if file_size > 150*1024*1024:
                    raise ResearchError('待复制附件超过150MB，请按更小章节复制。', 422)
                files = [dict(f) for f in db.execute('SELECT * FROM research_files WHERE node IN ('+placeholders+')', ids)]
                file_map = {f['id']: secrets.token_hex(16) for f in files}
                def remap(value):
                    if isinstance(value, list): return [remap(v) for v in value]
                    if not isinstance(value, dict): return value
                    result = {k:remap(v) for k,v in value.items()}
                    if isinstance(result.get('attrs'), dict):
                        for k,v in result['attrs'].items():
                            if isinstance(v, str):
                                for old,new in {**node_map, **file_map}.items(): v=v.replace(old,new)
                                result['attrs'][k]=v
                    return result
                root = rows[nid]
                siblings = sorted((r for r in rows.values() if r['parent']==root['parent']), key=lambda r:(r['position'],r['created'],r['id']))
                index = next(i for i,r in enumerate(siblings) if r['id']==nid)+1
                for i,r in enumerate(siblings):
                    db.execute('UPDATE research_nodes SET position=? WHERE id=?', (i if i<index else i+1,r['id']))
                for source in ids:
                    r=rows[source];raw,plain=content(remap(json.loads(r['content'])))
                    db.execute('INSERT INTO research_nodes(id,project,parent,position,title,content,plain,requirements,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)',
                        (node_map[source],pid,root['parent'] if source==nid else node_map[r['parent']],index if source==nid else r['position'],(r['title'][:157]+' 副本') if source==nid else r['title'],raw,plain,r['requirements'],now,now))
                    self.version(db,dict(db.execute('SELECT * FROM research_nodes WHERE id=?',(node_map[source],)).fetchone()),'duplicate')
                for f in files:
                    db.execute('INSERT INTO research_files VALUES(?,?,?,?,?,?,?,?)',(file_map[f['id']],node_map[f['node']],f['filename'],f['mime'],f['size'],f['sha256'],f['payload'],now))
                nid=node_map[nid]
            elif action in ('move', 'delete'):
                if nid not in rows:
                    raise ResearchError('节点不存在。', 404)
                if action == 'delete':
                    ids = [nid]
                    for n in ids:
                        ids.extend(r['id'] for r in rows.values() if r['parent'] == n)
                    for n in ids:
                        self.version(db, rows[n], 'delete')
                        db.execute('UPDATE research_nodes SET deleted=1,revision=revision+1,updated=? WHERE id=?', (now, n))
                else:
                    if parent is not None and parent not in rows:
                        raise ResearchError('上级节点不存在。', 422)
                    ancestor, depth = parent, 0
                    while ancestor is not None:
                        if ancestor == nid:
                            raise ResearchError('不能将节点移动到自身或其下级。', 422)
                        ancestor = rows[ancestor]['parent']
                        depth += 1
                        if depth > 80:
                            raise ResearchError('目录层级过深。', 422)
                    siblings = sorted((r for r in rows.values() if r['parent'] == parent and r['id'] != nid), key=lambda r:(r['position'], r['created'], r['id']))
                    index = body.get('index')
                    if type(index) is not int or not 0 <= index <= len(siblings):
                        raise ResearchError('节点排序位置无效。', 422)
                    siblings.insert(index, rows[nid])
                    for position, row in enumerate(siblings):
                        db.execute('UPDATE research_nodes SET parent=?,position=?,updated=? WHERE id=?', (parent, position, now, row['id']))
            else:
                raise ResearchError('目录操作无效。', 422)
            db.execute('UPDATE research_projects SET revision=revision+1,updated=? WHERE id=?', (now, pid))
        result = self.get(owner, pid)
        result['selectedNodeId'] = nid
        return result

    def write(self, owner, nid, body):
        key = body.get('key')
        if not isinstance(key, str) or not 8 <= len(key) <= 100:
            raise ResearchError('保存请求标识无效。', 422)
        digest = hashlib.sha256(encode(body).encode()).hexdigest()
        with self.db() as db:
            n = self.node(db, owner, nid)
            guard(db,n['project'],ResearchError)
            receipt = db.execute('SELECT * FROM research_receipts WHERE node=? AND key=?', (nid, key)).fetchone()
            if receipt:
                if receipt['digest'] != digest:
                    raise ResearchError('保存标识重复，请保留修改后重试。')
                return json.loads(receipt['result'])
            self.check(n, body.get('revision'))
            name, value = title(body.get('title')), body.get('content')
            requirement = body.get('requirements', n['requirements'])
            if not isinstance(requirement, str) or len(requirement) > 16000:
                raise ResearchError('填写要求须为16000字以内的文字。', 422)
            if body.get('restore'):
                v = db.execute('SELECT * FROM research_versions WHERE id=? AND node=?', (body['restore'], nid)).fetchone()
                if not v:
                    raise ResearchError('历史版本不存在。', 404)
                name, value, requirement = v['title'], json.loads(unpack_version_content(v['content'])), v['requirements']
            raw, plain = content(value)
            # Skip redundant version writes when content/title/requirements are byte-identical to an already-saved revision.
            if not body.get('restore') and name == n['title'] and raw == n['content'] and requirement == n['requirements']:
                latest_ver = db.execute('SELECT kind FROM research_versions WHERE node=? ORDER BY rowid DESC LIMIT 1', (nid,)).fetchone()
                if latest_ver and latest_ver['kind'] == 'save':
                    result = self.pack(n)
                    db.execute('INSERT INTO research_receipts VALUES(?,?,?,?)', (nid, key, digest, encode(result)))
                    self.prune_receipts(db, nid)
                    return result
            total = db.execute('SELECT coalesce(sum(length(cast(content as blob))),0) FROM research_nodes WHERE project=? AND id<>? AND deleted=0', (n['project'], nid)).fetchone()[0]
            if total + len(raw.encode()) > 32 * 1024 * 1024:
                raise ResearchError('项目正文过大，请拆分调研项目。', 422)
            if body.get('restore'):
                self.version(db, n, 'before-restore')
            else:
                has_baseline = db.execute('SELECT 1 FROM research_versions WHERE node=? AND revision=? LIMIT 1', (nid, n['revision'])).fetchone()
                if not has_baseline:
                    self.version(db, n, 'before-save')
            now = stamp()
            db.execute('UPDATE research_nodes SET title=?,content=?,plain=?,requirements=?,revision=revision+1,updated=? WHERE id=?', (name, raw, plain, requirement, now, nid))
            db.execute('UPDATE research_projects SET updated=? WHERE id=?', (now, n['project']))
            updated = dict(db.execute('SELECT * FROM research_nodes WHERE id=?', (nid,)).fetchone())
            self.version(db, updated, 'restore' if body.get('restore') else 'save')
            if not body.get('restore'):
                self.compact_versions(db, nid)
            result = self.pack(updated)
            db.execute('INSERT INTO research_receipts VALUES(?,?,?,?)', (nid, key, digest, encode(result)))
            self.prune_receipts(db, nid)
            return result

    def history(self, owner, nid, vid=None):
        with self.db() as db:
            self.node(db, owner, nid, deleted=True)
            if vid:
                v = db.execute('SELECT * FROM research_versions WHERE node=? AND id=?', (nid, vid)).fetchone()
                if not v:
                    raise ResearchError('历史版本不存在。', 404)
                return self.pack(dict(v))
            return [dict(r) for r in db.execute('SELECT id,node,title,revision,kind,created FROM research_versions WHERE node=? ORDER BY rowid DESC', (nid,))]

    def search(self, owner, pid, query):
        if not isinstance(query, str) or not 1 <= len(query.strip()) <= 200:
            raise ResearchError('请输入200字以内的关键词。', 422)
        with self.db() as db:
            self.owned(db, owner, pid)
            return [dict(r) for r in db.execute('SELECT id,title,substr(plain,1,300) AS excerpt FROM research_nodes WHERE project=? AND deleted=0 AND (instr(lower(title),lower(?))>0 OR instr(lower(plain),lower(?))>0) ORDER BY position LIMIT 100', (pid, query.strip(), query.strip()))]

    def upload(self, owner, nid, filename, mime, payload, replacing=None):
        if not isinstance(filename, str) or not filename or len(filename) > 240 or any(c in filename for c in '\r\n/\\\x00'):
            raise ResearchError('文件名无效。', 422)
        if not payload or len(payload) > 50 * 1024 * 1024:
            raise ResearchError('附件须为1字节至50MB。', 422)
        fid, now = secrets.token_hex(16), stamp()
        with self.db() as db:
            n = self.node(db, owner, nid)
            guard(db,n['project'],ResearchError)
            if replacing:
                prev = db.execute('SELECT node FROM research_files WHERE id=?', (replacing,)).fetchone()
                if not prev or prev['node'] != nid:
                    raise ResearchError('原附件不可访问。', 404)
            # Always immutable: historical drawings and document versions retain their original bytes.
            db.execute('INSERT INTO research_files VALUES(?,?,?,?,?,?,?,?)', (fid, nid, filename, mime, len(payload), hashlib.sha256(payload).hexdigest(), payload, now))
        return {'id': fid, 'pageId': nid, 'fileName': filename, 'fileSize': len(payload), 'mimeType': mime, 'createdAt': now, 'updatedAt': now}

    def file(self, owner, fid):
        with self.db() as db:
            r = db.execute('SELECT f.* FROM research_files f JOIN research_nodes n ON n.id=f.node JOIN research_projects p ON p.id=n.project WHERE f.id=? AND p.owner=? AND p.deleted=0', (fid, owner)).fetchone()
            if not r:
                raise ResearchError('附件不存在或不可访问。', 404)
            node = db.execute('SELECT project FROM research_nodes WHERE id=?',(r['node'],)).fetchone()
            from data_control_context import available
            available(db,node[0],ResearchError)
            return dict(r)

    @staticmethod
    def _table_exists(db, name):
        return bool(db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone())

    @staticmethod
    def _collect_subtree_ids(rows_by_id, root_id):
        if root_id not in rows_by_id:
            return []
        ids = [root_id]
        for cur in ids:
            ids.extend(nid for nid, row in rows_by_id.items() if row.get('parent') == cur)
        return ids

    def _create_snapshot_in_db(self, db, pid, label, note='', auto_evict_if_full=False):
        count = db.execute('SELECT count(*) FROM research_snapshots WHERE project=?', (pid,)).fetchone()[0]
        if count >= MAX_SNAPSHOTS_PER_PROJECT:
            if auto_evict_if_full:
                oldest = db.execute(
                    "SELECT id FROM research_snapshots WHERE project=? AND label LIKE '%自动备份%' ORDER BY rowid ASC LIMIT 1",
                    (pid,),
                ).fetchone()
                if oldest:
                    db.execute('DELETE FROM research_snapshot_refs WHERE snapshot=?', (oldest['id'],))
                    db.execute('DELETE FROM research_snapshots WHERE id=?', (oldest['id'],))
                else:
                    return None
            else:
                raise ResearchError(f'单个调研最多保留 {MAX_SNAPSHOTS_PER_PROJECT} 个手动保存版本，请先删除不再需要的旧版本。', 422)
        nodes = [dict(r) for r in db.execute('SELECT * FROM research_nodes WHERE project=? AND deleted=0 ORDER BY position,created,id', (pid,))]
        manifest = []
        ref_ids = []
        for n in nodes:
            existing = db.execute(
                'SELECT id FROM research_versions WHERE node=? AND revision=? ORDER BY rowid DESC LIMIT 1',
                (n['id'], n['revision']),
            ).fetchone()
            vid = existing['id'] if existing else self.version(db, n, 'snapshot')
            manifest.append({
                'node': n['id'],
                'parent': n['parent'],
                'position': n['position'],
                'title': n['title'],
                'revision': n['revision'],
                'version': vid,
            })
            ref_ids.append(vid)
        sid, now = secrets.token_hex(16), stamp()
        db.execute(
            'INSERT INTO research_snapshots(id,project,label,note,manifest,node_count,created) VALUES(?,?,?,?,?,?,?)',
            (sid, pid, label, note, pack_version_content(encode(manifest)), len(manifest), now),
        )
        for vid in set(ref_ids):
            db.execute('INSERT OR IGNORE INTO research_snapshot_refs(snapshot,version) VALUES(?,?)', (sid, vid))
        return {'id': sid, 'project': pid, 'label': label, 'note': note, 'nodeCount': len(manifest), 'created': now}

    @staticmethod
    def _collapse_timeline_saves(versions):
        """Collapse rapid auto-saves of the same node within a 5-minute window to 1 clean display entry while keeping immutable rows in DB."""
        out = []
        seen_save_buckets = set()
        for item in versions:
            if item['kind'] == 'save':
                try:
                    bucket = (item['nodeId'], int(datetime.fromisoformat(item['created']).timestamp()) // SAVE_COALESCE_SECONDS)
                except (ValueError, TypeError):
                    bucket = (item['nodeId'], item['id'])
                if bucket in seen_save_buckets:
                    continue
                seen_save_buckets.add(bucket)
            out.append(item)
        return out

    def _query_timeline_versions(self, db, pid, where_sql, params, limit):
        rows = db.execute(
            f'''SELECT v.id, v.node, v.title, v.revision, v.kind, v.created,
                       n.title AS node_title, n.deleted AS node_deleted, n.revision AS node_revision
                FROM research_versions v
                JOIN research_nodes n ON n.id=v.node
                WHERE n.project=? AND {where_sql}
                ORDER BY v.rowid DESC LIMIT ?''',
            [pid, *params, limit * 3],
        )
        return self._collapse_timeline_saves([
            {
                'entryType': 'version',
                'id': r['id'],
                'nodeId': r['node'],
                'nodeTitle': r['node_title'],
                'nodeDeleted': bool(r['node_deleted']),
                'nodeRevision': r['node_revision'],
                'title': r['title'],
                'revision': r['revision'],
                'kind': r['kind'],
                'created': r['created'],
            }
            for r in rows
        ])

    def _apply_restore_nodes(self, db, pid, items, allow_insert=False):
        """Apply normalized node restore records with automatic before-restore backups and project revision bump."""
        all_nodes = {r['id']: dict(r) for r in db.execute('SELECT * FROM research_nodes WHERE project=?', (pid,))}
        restoring_ids = {item['id'] for item in items}
        active_after = {nid for nid, r in all_nodes.items() if not r['deleted']} | restoring_ids
        if len(active_after) > 1000:
            raise ResearchError('回溯后节点数超过1000。', 422)
        now = stamp()
        restored_count = 0
        for item in items:
            nid = item['id']
            node_row = all_nodes.get(nid)
            if not node_row and not allow_insert:
                continue
            raw, plain = content(item['content'])
            node_title = title(item['title'])
            parent_id = item['parent'] if item['parent'] in active_after else None
            pos = int(item.get('position', node_row['position'] if node_row else 0))
            if node_row:
                req = item['requirements'] if item['requirements'] is not None else node_row['requirements']
                changed = (
                    bool(node_row['deleted'])
                    or node_row['title'] != node_title
                    or node_row['content'] != raw
                    or node_row['requirements'] != req
                    or node_row['parent'] != parent_id
                )
                if not changed:
                    continue
                if not node_row['deleted']:
                    self.version(db, node_row, 'before-restore')
                db.execute(
                    'UPDATE research_nodes SET deleted=0,parent=?,position=?,title=?,content=?,plain=?,requirements=?,revision=revision+1,updated=? WHERE id=?',
                    (parent_id, pos, node_title, raw, plain, req, now, nid),
                )
                updated = dict(db.execute('SELECT * FROM research_nodes WHERE id=?', (nid,)).fetchone())
                self.version(db, updated, 'restore')
                restored_count += 1
            else:
                req = item['requirements'] or ''
                db.execute(
                    'INSERT INTO research_nodes(id,project,parent,position,title,content,plain,requirements,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)',
                    (nid, pid, parent_id, pos, node_title, raw, plain, req, now, now),
                )
                created_row = dict(db.execute('SELECT * FROM research_nodes WHERE id=?', (nid,)).fetchone())
                self.version(db, created_row, 'restore')
                all_nodes[nid] = created_row
                restored_count += 1
        db.execute('UPDATE research_projects SET revision=revision+1,updated=? WHERE id=?', (now, pid))
        return restored_count

    def timeline(self, owner, pid, root_node_id=None, limit=120):
        with self.db() as db:
            self.owned(db, owner, pid)
            if root_node_id:
                all_nodes = {r['id']: dict(r) for r in db.execute('SELECT id,parent,deleted FROM research_nodes WHERE project=?', (pid,))}
                subtree_ids = self._collect_subtree_ids(all_nodes, root_node_id)
                if not subtree_ids:
                    return []
                placeholders = ','.join('?' for _ in subtree_ids)
                return self._query_timeline_versions(
                    db,
                    pid,
                    f"v.node IN ({placeholders}) AND v.kind != 'before-save' AND (v.kind != 'create' OR n.revision > 0)",
                    subtree_ids,
                    limit,
                )[:limit]

            collapsed_versions = self._query_timeline_versions(
                db,
                pid,
                "v.kind NOT IN ('create', 'before-save')",
                [],
                limit,
            )
            snapshots = [
                {
                    'entryType': 'snapshot',
                    'id': r['id'],
                    'label': r['label'],
                    'note': r['note'],
                    'nodeCount': r['node_count'],
                    'created': r['created'],
                }
                for r in db.execute(
                    'SELECT id, label, note, node_count, created FROM research_snapshots WHERE project=? ORDER BY rowid DESC LIMIT ?',
                    (pid, MAX_SNAPSHOTS_PER_PROJECT),
                )
            ]
            business_versions = []
            if self._table_exists(db, 'wf_business_versions'):
                has_reviews = self._table_exists(db, 'wf_reviews')
                for r in db.execute(
                    'SELECT major, minor, round, content, created FROM wf_business_versions WHERE project=? ORDER BY major DESC, minor DESC',
                    (pid,),
                ):
                    try:
                        parsed_nodes = json.loads(r['content']).get('nodes', [])
                        node_count = len(parsed_nodes) if isinstance(parsed_nodes, list) else 0
                    except (ValueError, TypeError, AttributeError):
                        node_count = 0
                    review_status = None
                    if has_reviews:
                        rev = db.execute(
                            "SELECT status FROM wf_reviews WHERE project=? AND major=? AND minor=? AND status<>'withdrawn' ORDER BY coalesce(submitted,created) DESC, rowid DESC LIMIT 1",
                            (pid, r['major'], r['minor']),
                        ).fetchone()
                        review_status = rev['status'] if rev else None
                    ver_tag = f"V{r['major']}.{r['minor']}"
                    business_versions.append({
                        'entryType': 'business',
                        'id': ver_tag,
                        'major': r['major'],
                        'minor': r['minor'],
                        'round': r['round'],
                        'version': ver_tag,
                        'label': f'评审大版本 {ver_tag}',
                        'reviewStatus': review_status,
                        'nodeCount': node_count,
                        'created': r['created'],
                    })
            merged = sorted(collapsed_versions + snapshots + business_versions, key=lambda x: x['created'], reverse=True)
            return merged[:limit]

    def create_snapshot(self, owner, pid, body):
        label = title(body.get('label') or '手动保存版本')
        note = body.get('note', '')
        if not isinstance(note, str) or len(note) > 500:
            raise ResearchError('备注须为500字以内的文字。', 422)
        note = note.strip()
        with self.db() as db:
            self.owned(db, owner, pid)
            guard(db, pid, ResearchError)
            return self._create_snapshot_in_db(db, pid, label, note, auto_evict_if_full=False)

    def list_snapshots(self, owner, pid):
        with self.db() as db:
            self.owned(db, owner, pid)
            return [
                {'id': r['id'], 'project': r['project'], 'label': r['label'], 'note': r['note'], 'nodeCount': r['node_count'], 'created': r['created']}
                for r in db.execute('SELECT id,project,label,note,node_count,created FROM research_snapshots WHERE project=? ORDER BY rowid DESC', (pid,))
            ]

    def get_snapshot(self, owner, pid, sid, include_content=False, root_node_id=None):
        with self.db() as db:
            self.owned(db, owner, pid)
            r = db.execute('SELECT * FROM research_snapshots WHERE id=? AND project=?', (sid, pid)).fetchone()
            if not r:
                raise ResearchError('手动保存版本不存在。', 404)
            manifest = json.loads(unpack_version_content(r['manifest']))
            if root_node_id:
                by_id = {e['node']: e for e in manifest}
                keep = set(self._collect_subtree_ids(by_id, root_node_id))
                manifest = [e for e in manifest if e['node'] in keep]
            if include_content and manifest:
                ver_ids = list({e['version'] for e in manifest})
                placeholders = ','.join('?' for _ in ver_ids)
                ver_map = {
                    row['id']: row
                    for row in db.execute(f'SELECT id, content, requirements FROM research_versions WHERE id IN ({placeholders})', ver_ids)
                }
                enriched = []
                for entry in manifest:
                    vrow = ver_map.get(entry['version'])
                    item = dict(entry)
                    if vrow:
                        item['content'] = json.loads(unpack_version_content(vrow['content']))
                        item['requirements'] = vrow['requirements'] or ''
                    else:
                        item['content'] = EMPTY
                        item['requirements'] = ''
                    enriched.append(item)
                manifest = enriched
            return {
                'id': r['id'],
                'project': r['project'],
                'label': r['label'],
                'note': r['note'],
                'nodeCount': r['node_count'],
                'created': r['created'],
                'manifest': manifest,
            }

    def delete_snapshot(self, owner, pid, sid):
        with self.db() as db:
            self.owned(db, owner, pid)
            guard(db, pid, ResearchError)
            r = db.execute('SELECT id FROM research_snapshots WHERE id=? AND project=?', (sid, pid)).fetchone()
            if not r:
                raise ResearchError('手动保存版本不存在。', 404)
            db.execute('DELETE FROM research_snapshot_refs WHERE snapshot=?', (sid,))
            db.execute('DELETE FROM research_snapshots WHERE id=?', (sid,))
            return {'id': sid, 'deleted': True}

    def restore_snapshot(self, owner, pid, sid, body):
        with self.db() as db:
            p = self.owned(db, owner, pid)
            guard(db, pid, ResearchError)
            self.check(p, body.get('revision'))
            r = db.execute('SELECT * FROM research_snapshots WHERE id=? AND project=?', (sid, pid)).fetchone()
            if not r:
                raise ResearchError('手动保存版本不存在。', 404)
            manifest = json.loads(unpack_version_content(r['manifest']))
            target_node_id = body.get('nodeId')
            target_root_id = body.get('rootNodeId')
            if target_node_id:
                entries = [e for e in manifest if e['node'] == target_node_id]
            elif target_root_id:
                by_id = {e['node']: e for e in manifest}
                subtree = set(self._collect_subtree_ids(by_id, target_root_id))
                entries = [e for e in manifest if e['node'] in subtree]
            else:
                entries = manifest
            if not entries:
                raise ResearchError('该版本中不存在指定章节。', 404)
            if not target_node_id and not target_root_id:
                self._create_snapshot_in_db(db, pid, f"回溯《{r['label']}》前自动备份", '系统在整份回溯前自动保留的当前草稿备份', auto_evict_if_full=True)
            items = []
            for entry in entries:
                ver = db.execute('SELECT * FROM research_versions WHERE id=? AND node=?', (entry['version'], entry['node'])).fetchone()
                if not ver:
                    continue
                items.append({
                    'id': entry['node'],
                    'parent': entry.get('parent'),
                    'position': entry.get('position', 0),
                    'title': ver['title'],
                    'content': json.loads(unpack_version_content(ver['content'])),
                    'requirements': ver['requirements'] or '',
                })
            restored_count = self._apply_restore_nodes(db, pid, items, allow_insert=False)
        result = self.get(owner, pid)
        result['restoredCount'] = restored_count
        if target_node_id or target_root_id:
            result['selectedNodeId'] = target_node_id or target_root_id
        return result

    def get_business_version(self, owner, pid, major, minor, root_node_id=None):
        with self.db() as db:
            self.owned(db, owner, pid)
            if not self._table_exists(db, 'wf_business_versions'):
                raise ResearchError('评审大版本不存在。', 404)
            row = db.execute(
                'SELECT * FROM wf_business_versions WHERE project=? AND major=? AND minor=?',
                (pid, major, minor),
            ).fetchone()
            if not row:
                raise ResearchError('评审大版本不存在。', 404)
            payload = json.loads(row['content'])
            nodes = payload.get('nodes', []) if isinstance(payload, dict) else []
            if root_node_id:
                by_id = {n['id']: n for n in nodes if isinstance(n, dict) and n.get('id')}
                keep = set(self._collect_subtree_ids(by_id, root_node_id))
                nodes = [n for n in nodes if n.get('id') in keep]
            ver_tag = f"V{row['major']}.{row['minor']}"
            return {
                'id': ver_tag,
                'version': ver_tag,
                'major': row['major'],
                'minor': row['minor'],
                'round': row['round'],
                'created': row['created'],
                'name': payload.get('name', '') if isinstance(payload, dict) else '',
                'nodeCount': len(payload.get('nodes', [])) if isinstance(payload, dict) else 0,
                'nodes': nodes,
            }

    def restore_business_version(self, owner, pid, major, minor, body):
        with self.db() as db:
            p = self.owned(db, owner, pid)
            guard(db, pid, ResearchError)
            self.check(p, body.get('revision'))
            if not self._table_exists(db, 'wf_business_versions'):
                raise ResearchError('评审大版本不存在。', 404)
            row = db.execute(
                'SELECT * FROM wf_business_versions WHERE project=? AND major=? AND minor=?',
                (pid, major, minor),
            ).fetchone()
            if not row:
                raise ResearchError('评审大版本不存在。', 404)
            payload = json.loads(row['content'])
            raw_nodes = payload.get('nodes', []) if isinstance(payload, dict) else []
            target_node_id = body.get('nodeId')
            target_root_id = body.get('rootNodeId')
            if target_node_id:
                entries = [n for n in raw_nodes if n.get('id') == target_node_id]
            elif target_root_id:
                by_id = {n['id']: n for n in raw_nodes if isinstance(n, dict) and n.get('id')}
                subtree = set(self._collect_subtree_ids(by_id, target_root_id))
                entries = [n for n in raw_nodes if n.get('id') in subtree]
            else:
                entries = raw_nodes
            if not entries:
                raise ResearchError('该评审大版本中不存在指定章节。', 404)
            ver_tag = f'V{major}.{minor}'
            if not target_node_id and not target_root_id:
                self._create_snapshot_in_db(db, pid, f'回溯 {ver_tag} 前自动备份', f'系统在整份回溯评审大版本 {ver_tag} 前自动保留的当前草稿备份', auto_evict_if_full=True)
            items = [
                {
                    'id': entry['id'],
                    'parent': entry.get('parent'),
                    'position': entry.get('position', 0),
                    'title': entry.get('title') or '未命名章节',
                    'content': entry.get('content') or EMPTY,
                    'requirements': entry.get('requirements', None),
                }
                for entry in entries
                if isinstance(entry.get('id'), str) and entry.get('id')
            ]
            restored_count = self._apply_restore_nodes(db, pid, items, allow_insert=True)
        result = self.get(owner, pid)
        result['restoredCount'] = restored_count
        if target_node_id or target_root_id:
            result['selectedNodeId'] = target_node_id or target_root_id
        return result

    def trash(self, owner, pid):
        with self.db() as db:
            self.owned(db, owner, pid)
            rows = {r['id']: dict(r) for r in db.execute('SELECT id,parent,position,title,revision,deleted,updated FROM research_nodes WHERE project=?', (pid,))}
            deleted_rows = {nid: r for nid, r in rows.items() if r['deleted']}
            children_map = {}
            for r in deleted_rows.values():
                children_map.setdefault(r['parent'], []).append(r['id'])
            # Surface top-level deleted roots so deleting a 15-chapter branch shows 1 clean subtree entry.
            roots = [r for r in deleted_rows.values() if not r['parent'] or r['parent'] not in deleted_rows]
            items = []
            for root in sorted(roots, key=lambda r: r['updated'], reverse=True):
                stack = list(children_map.get(root['id'], []))
                desc = 0
                while stack:
                    cur = stack.pop()
                    desc += 1
                    stack.extend(children_map.get(cur, []))
                parent_row = rows.get(root['parent']) if root['parent'] else None
                items.append({
                    'id': root['id'],
                    'title': root['title'],
                    'parent': root['parent'],
                    'parentTitle': parent_row['title'] if parent_row and not parent_row['deleted'] else None,
                    'deletedAt': root['updated'],
                    'descendantCount': desc,
                    'revision': root['revision'],
                })
            return items

    def restore_trash(self, owner, pid, body):
        nid = body.get('nodeId')
        if not isinstance(nid, str) or not nid:
            raise ResearchError('请指定要恢复的章节。', 422)
        with self.db() as db:
            p = self.owned(db, owner, pid)
            guard(db, pid, ResearchError)
            self.check(p, body.get('revision'))
            rows = {r['id']: dict(r) for r in db.execute('SELECT * FROM research_nodes WHERE project=?', (pid,))}
            root = rows.get(nid)
            if not root or not root['deleted']:
                raise ResearchError('回收站中未找到该章节。', 404)
            # Collect root and all soft-deleted descendants beneath it.
            ids = [nid]
            for cur in ids:
                ids.extend(r['id'] for r in sorted(rows.values(), key=lambda x: (x['position'], x['created'], x['id'])) if r['parent'] == cur and r['deleted'])
            active_count = sum(1 for r in rows.values() if not r['deleted'])
            if active_count + len(ids) > 1000:
                raise ResearchError('恢复后节点数超过1000。', 422)
            # Re-attach under original parent if still active; otherwise attach at root end.
            target_parent = root['parent'] if root['parent'] and root['parent'] in rows and not rows[root['parent']]['deleted'] else None
            pos = max([r['position'] for r in rows.values() if not r['deleted'] and r['parent'] == target_parent] + [-1]) + 1
            now = stamp()
            for item_id in ids:
                if item_id == nid:
                    db.execute('UPDATE research_nodes SET deleted=0,parent=?,position=?,revision=revision+1,updated=? WHERE id=?', (target_parent, pos, now, item_id))
                else:
                    db.execute('UPDATE research_nodes SET deleted=0,revision=revision+1,updated=? WHERE id=?', (now, item_id))
            restored_root = dict(db.execute('SELECT * FROM research_nodes WHERE id=?', (nid,)).fetchone())
            self.version(db, restored_root, 'restore')
            db.execute('UPDATE research_projects SET revision=revision+1,updated=? WHERE id=?', (now, pid))
        result = self.get(owner, pid)
        result['selectedNodeId'] = nid
        result['restoredCount'] = len(ids)
        return result

    def purge_trash(self, owner, pid, body):
        target_id = body.get('nodeId')
        with self.db() as db:
            p = self.owned(db, owner, pid)
            guard(db, pid, ResearchError)
            self.check(p, body.get('revision'))
            rows = {r['id']: dict(r) for r in db.execute('SELECT id,parent,deleted FROM research_nodes WHERE project=?', (pid,))}
            deleted_rows = {nid: r for nid, r in rows.items() if r['deleted']}
            if target_id:
                if target_id not in deleted_rows:
                    raise ResearchError('回收站中未找到该章节。', 404)
                roots = [target_id]
            else:
                roots = [nid for nid, r in deleted_rows.items() if not r['parent'] or r['parent'] not in deleted_rows]
            purged = 0
            skipped_pinned = 0
            for root_id in roots:
                ids = [root_id]
                for cur in ids:
                    ids.extend(nid for nid, r in deleted_rows.items() if r['parent'] == cur)
                placeholders = ','.join('?' for _ in ids)
                pinned = db.execute(
                    f'SELECT 1 FROM research_snapshot_refs r JOIN research_versions v ON v.id=r.version WHERE v.node IN ({placeholders}) LIMIT 1',
                    ids,
                ).fetchone()
                if pinned:
                    if target_id:
                        raise ResearchError('该已删章节正被手动保存版本引用，请先删除对应手动版本后再彻底清理。', 409)
                    skipped_pinned += 1
                    continue
                db.execute(f'DELETE FROM research_receipts WHERE node IN ({placeholders})', ids)
                db.execute(f'DELETE FROM research_files WHERE node IN ({placeholders})', ids)
                db.execute(f'DELETE FROM research_versions WHERE node IN ({placeholders})', ids)
                db.execute(f'DELETE FROM research_nodes WHERE id IN ({placeholders})', ids)
                purged += len(ids)
            if purged > 0:
                db.execute('UPDATE research_projects SET revision=revision+1,updated=? WHERE id=?', (stamp(), pid))
        result = self.get(owner, pid)
        result['purgedCount'] = purged
        result['skippedPinnedCount'] = skipped_pinned
        return result
