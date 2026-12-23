"""Opt-in storage for the dossier engine. Never installed by service startup."""
import hashlib
import json

from research_v2 import FORMAT, DossierError, asset, validate

TABLES = ('research_dossier_receipts', 'research_dossier_history',
          'research_dossier_assets', 'research_dossiers')

DDL = (
    """CREATE TABLE research_dossiers(
        project TEXT PRIMARY KEY NOT NULL REFERENCES research_projects(id),
        content TEXT NOT NULL, name_revision INTEGER NOT NULL DEFAULT 1,
        checkpoint_revision INTEGER NOT NULL, checkpoint_at TEXT NOT NULL)""",
    """CREATE TABLE research_dossier_assets(
        project TEXT NOT NULL REFERENCES research_dossiers(project),
        id TEXT NOT NULL, sha256 TEXT NOT NULL, metadata TEXT NOT NULL,
        payload BLOB NOT NULL, created TEXT NOT NULL,
        PRIMARY KEY(project,id), UNIQUE(project,sha256))""",
    """CREATE TABLE research_dossier_history(
        project TEXT NOT NULL REFERENCES research_dossiers(project),
        id TEXT NOT NULL, revision INTEGER NOT NULL, kind TEXT NOT NULL,
        label TEXT NOT NULL, content TEXT NOT NULL, created TEXT NOT NULL,
        PRIMARY KEY(project,id), CHECK(kind IN ('auto','manual','before-restore')))""",
    """CREATE INDEX research_dossier_timeline ON research_dossier_history(project,kind,created)""",
    """CREATE TABLE research_dossier_receipts(
        project TEXT NOT NULL REFERENCES research_dossiers(project),
        actor TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL,
        result TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY(actor,key))""",
    """CREATE INDEX research_dossier_requests ON research_dossier_receipts(project,created)""",
)


CATALOG = (
    """CREATE TABLE dossier_library(
        id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('example','template')),
        owner TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL, revision INTEGER NOT NULL,
        state_revision INTEGER NOT NULL DEFAULT 1, enabled INTEGER NOT NULL DEFAULT 0,
        preferred INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 0,
        created TEXT NOT NULL, updated TEXT NOT NULL)""",
    """CREATE UNIQUE INDEX dossier_default_template ON dossier_library(preferred) WHERE preferred=1""",
    """CREATE INDEX dossier_personal ON dossier_library(kind,owner)""",
    """CREATE TABLE dossier_library_versions(
        project TEXT NOT NULL REFERENCES dossier_library(id) ON DELETE CASCADE,
        number INTEGER NOT NULL, content TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL,
        PRIMARY KEY(project,number))""",
    """CREATE TABLE dossier_library_assets(
        project TEXT NOT NULL REFERENCES dossier_library(id) ON DELETE CASCADE,
        id TEXT NOT NULL, sha256 TEXT NOT NULL, metadata TEXT NOT NULL,
        payload BLOB NOT NULL, created TEXT NOT NULL,
        PRIMARY KEY(project,id), UNIQUE(project,sha256))""",
    """CREATE TABLE dossier_library_receipts(
        project TEXT NOT NULL REFERENCES dossier_library(id) ON DELETE CASCADE,
        actor TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL,
        result TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY(actor,key))""",
)
LIBRARY_TABLES = {sql.split()[2].split('(')[0] for sql in CATALOG if sql.startswith('CREATE TABLE')}


def install(db):
    """Only on a restored copy, inside the caller's transaction. Reject schema drift."""
    if not db.in_transaction:
        raise ValueError('长卷升级必须在事务中运行。')
    if not db.execute("SELECT 1 FROM pragma_table_info('wf_tasks') WHERE name='engine'").fetchone():
        raise ValueError('缺少统一任务结构，无法接入正式长卷。')
    _definitions(db, create=True, library=True)


def _definitions(db, create=False, library=False):
    for statement in DDL + (CATALOG if library else ()):
        name = statement.replace('UNIQUE ', '').split()[2].split('(')[0]
        current = db.execute('SELECT sql FROM sqlite_master WHERE name=?', (name,)).fetchone()
        if not current and create:
            db.execute(statement)
        elif not current:
            raise ValueError('正式长卷缺少表或索引。')
        elif current[0] != statement:
            raise ValueError('已有长卷结构不兼容，已中止升级。')


def verify_storage(db, found):
    if found.intersection(LIBRARY_TABLES) and not set(TABLES) <= found:
        raise ValueError('长卷库表不完整。')
    if not found.intersection(TABLES):
        if 'wf_tasks' not in found or not db.execute("SELECT 1 FROM pragma_table_info('wf_tasks') WHERE name='engine'").fetchone():
            return set()
        if not db.execute("SELECT 1 FROM wf_tasks WHERE engine='dossier' LIMIT 1").fetchone():
            return set()
    if not set(TABLES) <= found:
        raise ValueError('正式长卷存储不完整。')
    if not {'wf_tasks', 'wf_subjects', 'wf_flows'} <= found:
        raise ValueError('正式长卷缺少统一任务表。')
    library = bool(found & LIBRARY_TABLES)
    _definitions(db, library=library)
    missing = db.execute("""SELECT 1 FROM wf_tasks t LEFT JOIN research_dossiers d ON d.project=t.project
                            WHERE t.engine='dossier' AND d.project IS NULL LIMIT 1""").fetchone()
    if missing:
        raise ValueError('正式任务缺少长卷。')
    for pid, raw, owner, name, rev, created, updated, valid in db.execute("""
        SELECT d.project,d.content,p.owner,p.name,p.revision,p.created,p.updated,
               p.deleted=0 AND d.name_revision>=1 AND d.checkpoint_revision BETWEEN 1 AND p.revision
               AND s.kind='research' AND s.owner=p.owner AND f.owner=s.owner AND f.name=p.name
               AND s.flow=d.project AND t.engine='dossier'
        FROM research_dossiers d LEFT JOIN research_projects p ON p.id=d.project
        LEFT JOIN wf_subjects s ON s.project=d.project LEFT JOIN wf_flows f ON f.id=s.flow
        LEFT JOIN wf_tasks t ON t.project=d.project"""):
        if not valid:
            raise ValueError('长卷与任务归属或名称不一致。')
        files = {}
        try:
            for aid, digest, metadata, data in db.execute(
                    'SELECT id,sha256,metadata,payload FROM research_dossier_assets WHERE project=?', (pid,)):
                meta = json.loads(metadata)
                check = asset(meta['filename'], meta['mime'], data)
                if check['sha256'] != digest or {**check, 'id': aid} != meta:
                    raise ValueError('长卷图片校验失败。')
                files[aid] = meta
            def verify_content(content, revision, timestamp):
                value = json.loads(content)
                if set(value) != {'nodes', 'summary', 'assets'}:
                    raise ValueError('长卷正文结构异常。')
                validate(dict(id=pid, owner=owner, name=name, revision=revision, created_at=created,
                              updated_at=timestamp, format=FORMAT, **value), stored_content=True)
                if any(files.get(item['id']) != item for item in value['assets']):
                    raise ValueError('长卷或编辑历史引用的图片缺失。')
            verify_content(raw, rev, updated)
            for snapshot, version, at in db.execute(
                    'SELECT content,revision,created FROM research_dossier_history WHERE project=?', (pid,)):
                verify_content(snapshot, version, at)
            for frozen, in db.execute('SELECT content FROM wf_business_versions WHERE project=?', (pid,)):
                value = json.loads(frozen)
                # Early isolated snapshots used the standalone project envelope with project-scoped images.
                if value.get('format') == FORMAT and value.get('id') == pid:
                    validate(value, stored_content=True)
                    if any(files.get(a['id']) != a for a in value['assets']):
                        raise ValueError('早期长卷快照图片缺失。')
                    continue
                mid = value.get('material')
                row = db.execute('SELECT content FROM wf_materials WHERE id=? AND project=?', (mid, pid)).fetchone()
                if not row or json.loads(row[0]) != value or value.get('kind') != 'dossier':
                    raise ValueError('长卷业务版本与冻结材料不一致。')
                validate(value['dossier'], stored_content=True)
                if value['dossier']['id'] != pid:
                    raise ValueError('冻结长卷来源异常。')
                for item in value['dossier']['assets']:
                    media = db.execute('SELECT payload FROM wf_files WHERE material=? AND id=?', (mid, item['id'])).fetchone()
                    if not media or dict(asset(item['filename'], item['mime'], media[0]), id=item['id']) != item:
                        raise ValueError('冻结长卷图片缺失或损坏。')
                if value.get('outputMode') == 'external':
                    file = db.execute('SELECT payload FROM wf_files WHERE material=? AND id=?', (mid, value['artifact'])).fetchone()
                    if not file or hashlib.sha256(file[0]).hexdigest() != value.get('outputDigest'):
                        raise ValueError('冻结成果文件缺失或损坏。')
        except (DossierError, KeyError, TypeError) as error:
            raise ValueError('长卷内容校验失败。') from error
    if library:
        for pid, owner, name, raw, rev, created, updated, active, enabled, preferred, kind in db.execute(
                'SELECT id,owner,name,content,revision,created,updated,active,enabled,preferred,kind FROM dossier_library'):
            files = {}
            try:
                for aid, digest, metadata, data in db.execute(
                        'SELECT id,sha256,metadata,payload FROM dossier_library_assets WHERE project=?', (pid,)):
                    meta = json.loads(metadata)
                    checked = asset(meta['filename'], meta['mime'], data)
                    if checked['sha256'] != digest or dict(checked, id=aid) != meta:
                        raise ValueError('示例或模板图片损坏。')
                    files[aid] = meta
                def check_library(value):
                    content = json.loads(value)
                    validate(dict(id=pid, owner=owner, name=name, revision=rev, created_at=created,
                                  updated_at=updated, format=FORMAT, **content), stored_content=True)
                    if any(files.get(a['id']) != a for a in content['assets']):
                        raise ValueError('示例或模板图片缺失。')
                check_library(raw)
                numbers = {0}
                for number, value in db.execute('SELECT number,content FROM dossier_library_versions WHERE project=?', (pid,)):
                    if kind == 'example' or number < 1:
                        raise ValueError('个人示例不可关联版本，模板版本号须为正数。')
                    numbers.add(number)
                    check_library(value)
                if kind == 'example' and (active or enabled or preferred):
                    raise ValueError('个人示例不可启用或设为默认模板。')
                if active not in numbers or enabled and not active or preferred and not enabled:
                    raise ValueError('模板生效版本异常。')
            except (DossierError, KeyError, TypeError) as error:
                raise ValueError('示例或模板数据损坏。') from error
    return set(TABLES) | (LIBRARY_TABLES if library else set())
