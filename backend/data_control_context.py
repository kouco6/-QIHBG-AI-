"""Internal transaction/authorization context. Never populated from request fields."""
from contextvars import ContextVar

TRANSACTION = ContextVar('platform_business_transaction', default=None)
PC_CONNECTION = ContextVar('platform_planning_connection', default=None)
ADMIN = ContextVar('platform_management_authorization', default=None)


def authorized(project):
    scope = ADMIN.get()
    return bool(scope and project in scope['projects'])


def canonicalize(value):
    import re
    if isinstance(value,dict): return {k:canonicalize(v) for k,v in value.items()}
    if isinstance(value,list): return [canonicalize(v) for v in value]
    if isinstance(value,str): return re.sub(r'/platform/v2/data-control/resources/[a-f0-9]+/(research|planning-center|reviews)/',r'/platform/v2/\1/',value)
    return value


def available(db, project, error, alias='main'):
    if authorized(project):
        return
    exists = db.execute(f"SELECT 1 FROM {alias}.sqlite_master WHERE type='table' AND name='dc_trash'").fetchone()
    if exists and db.execute(f'SELECT 1 FROM {alias}.dc_trash WHERE project=?', (project,)).fetchone():
        raise error('任务已移入回收站，当前不可访问。', 404)
    from pathlib import Path
    import sqlite3
    entry=next((r for r in db.execute('PRAGMA database_list') if r[1]==alias),None)
    if entry and entry[2]:
        ledger=Path(entry[2]).parent/'data-control'/'deletion-ledger.sqlite3'
        if ledger.is_file():
            with sqlite3.connect(ledger.as_uri()+'?mode=ro',uri=True) as control:
                if control.execute('SELECT 1 FROM receipts WHERE project=?',(project,)).fetchone():raise error('任务已进入不可恢复的彻底清理。',404)


def schema(db):
    statements = (
        'CREATE TABLE IF NOT EXISTS dc_meta(project TEXT PRIMARY KEY,creator TEXT,original_owner TEXT,created TEXT)',
        'CREATE TABLE IF NOT EXISTS dc_trash(project TEXT PRIMARY KEY,deleted TEXT NOT NULL,purge TEXT NOT NULL,actor TEXT NOT NULL,reason TEXT NOT NULL,source TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS dc_preflights(id TEXT PRIMARY KEY,actor TEXT NOT NULL,expires TEXT NOT NULL,payload TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS dc_operations(id TEXT PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL,result TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS dc_events(id TEXT PRIMARY KEY,project TEXT NOT NULL,actor TEXT NOT NULL,action TEXT NOT NULL,reason TEXT NOT NULL,before_content TEXT NOT NULL,after_content TEXT NOT NULL,created TEXT NOT NULL,result TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS dc_history(id TEXT PRIMARY KEY,project TEXT NOT NULL,object_type TEXT NOT NULL,object_id TEXT NOT NULL,before_content TEXT NOT NULL,after_content TEXT NOT NULL,actor TEXT NOT NULL,reason TEXT NOT NULL,created TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS dc_workbench_receipts(project TEXT NOT NULL,version TEXT NOT NULL,actor TEXT NOT NULL,key TEXT NOT NULL,digest TEXT NOT NULL,status INTEGER NOT NULL,response TEXT NOT NULL,PRIMARY KEY(project,version,actor,key))',
        'CREATE TABLE IF NOT EXISTS dc_output_revisions(publication TEXT NOT NULL,number INTEGER NOT NULL,material TEXT NOT NULL,actor TEXT NOT NULL,note TEXT NOT NULL,reviewed INTEGER NOT NULL,created TEXT NOT NULL,PRIMARY KEY(publication,number))',
        'CREATE TABLE IF NOT EXISTS dc_output_state(publication TEXT PRIMARY KEY,invalid INTEGER NOT NULL DEFAULT 0,reason TEXT NOT NULL DEFAULT \'\')',
        'CREATE TABLE IF NOT EXISTS dc_pins(project TEXT PRIMARY KEY,publication TEXT NOT NULL,number INTEGER NOT NULL,snapshot TEXT NOT NULL,source_state TEXT NOT NULL DEFAULT \'valid\')',
        'CREATE TABLE IF NOT EXISTS dc_exports(id TEXT PRIMARY KEY,actor TEXT NOT NULL,targets TEXT NOT NULL,path TEXT NOT NULL,created TEXT NOT NULL,expires TEXT NOT NULL,status TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS dc_export_scopes(id TEXT NOT NULL,project TEXT NOT NULL,state TEXT NOT NULL,PRIMARY KEY(id,project))',
        'CREATE TABLE IF NOT EXISTS dc_carriers(id TEXT PRIMARY KEY,path TEXT UNIQUE NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,detail TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS dc_cleanup(project TEXT PRIMARY KEY,actor TEXT NOT NULL,status TEXT NOT NULL,detail TEXT NOT NULL,created TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS dc_legacy_runs(id TEXT PRIMARY KEY,actor TEXT NOT NULL,targets TEXT NOT NULL,status TEXT NOT NULL,digest TEXT NOT NULL,created TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS dc_file_jobs(path TEXT PRIMARY KEY,status TEXT NOT NULL)',
        'CREATE TABLE IF NOT EXISTS dc_clients(id TEXT NOT NULL,account TEXT NOT NULL,seen TEXT NOT NULL,PRIMARY KEY(id,account))',
        'CREATE TABLE IF NOT EXISTS dc_client_projects(client TEXT NOT NULL,account TEXT NOT NULL,project TEXT NOT NULL,PRIMARY KEY(client,account,project))',
        'CREATE TABLE IF NOT EXISTS dc_client_receipts(client TEXT NOT NULL,account TEXT NOT NULL,project TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(client,account,project))',
        'CREATE INDEX IF NOT EXISTS dc_events_project ON dc_events(project,created)',
        'CREATE INDEX IF NOT EXISTS dc_history_project ON dc_history(project,created)',
    )
    for statement in statements:
        db.execute(statement)


def move_to_trash(db, project, actor, reason='用户删除任务', source='task'):
    from datetime import datetime, timezone, timedelta
    from research import encode
    import secrets
    schema(db)
    if db.execute('SELECT 1 FROM dc_trash WHERE project=?', (project,)).fetchone():
        return
    now = datetime.now(timezone.utc)
    db.execute('INSERT INTO dc_trash VALUES(?,?,?,?,?,?)',
               (project, now.isoformat(), (now+timedelta(hours=168)).isoformat(), actor, reason, source))
    db.execute('UPDATE wf_subjects SET revision=revision+1 WHERE project=?', (project,))
    db.execute('INSERT INTO wf_events VALUES(?,?,?,?,?)',
               (secrets.token_hex(16), project, 'trash', encode({'actor': actor}), now.isoformat()))
