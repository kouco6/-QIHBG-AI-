"""Opt-in storage for the dossier engine. Never installed by service startup."""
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


def install(db):
    """Only on a restored copy, inside the caller's transaction. Reject schema drift."""
    if not db.in_transaction:
        raise ValueError('长卷升级必须在事务中运行。')
    if not db.execute("SELECT 1 FROM pragma_table_info('wf_tasks') WHERE name='engine'").fetchone():
        raise ValueError('缺少统一任务结构，无法接入正式长卷。')
    _definitions(db, create=True)


def _definitions(db, create=False):
    for statement in DDL:
        name = statement.split()[2].split('(')[0]
        current = db.execute('SELECT sql FROM sqlite_master WHERE name=?', (name,)).fetchone()
        if not current and create:
            db.execute(statement)
        elif not current:
            raise ValueError('正式长卷缺少表或索引。')
        elif current[0] != statement:
            raise ValueError('已有长卷结构不兼容，已中止升级。')


def verify_storage(db, found):
    if not found.intersection(TABLES):
        if 'wf_tasks' not in found or not db.execute("SELECT 1 FROM pragma_table_info('wf_tasks') WHERE name='engine'").fetchone():
            return set()
        if not db.execute("SELECT 1 FROM wf_tasks WHERE engine='dossier' LIMIT 1").fetchone():
            return set()
    if not set(TABLES) <= found:
        raise ValueError('正式长卷存储不完整。')
    if not {'wf_tasks', 'wf_subjects', 'wf_flows'} <= found:
        raise ValueError('正式长卷缺少统一任务表。')
    _definitions(db)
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
        except (DossierError, KeyError, TypeError) as error:
            raise ValueError('长卷内容校验失败。') from error
    return set(TABLES)
