"""Explicit, additive completion of one editable industry research directory.

Default is a read-only plan. Applying requires its fingerprint, the stopped
platform workspace lock, and a fresh verified backup. Existing rows are never
rewritten except the project's structural revision/timestamp.
"""
import argparse
import hashlib
import json
import secrets
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from research import ResearchError, content, stamp
from research_template import TEMPLATE_ID, TEMPLATE_VERSION, builtin_nodes
from review_schema import guard, subject
from runtime import workspace_lock
from research_backup import copy_database

REPEATABLE = {'待填写企业名称', '待填写产品名称', '待填写项目名称', '待填写入局方向'}


def snapshot(db):
    """Hash bytes too; attachment data is never emitted in plans or logs."""
    result = {}
    for table, in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"):
        rows = db.execute('SELECT * FROM "' + table.replace('"', '""') + '"').fetchall()
        result[table] = {tuple(row): None for row in rows}
    return result


def fingerprint(rows):
    return hashlib.sha256(repr(sorted((table, sorted(map(repr, values))) for table, values in rows.items())).encode()).hexdigest()


def plan(db, pid):
    project = db.execute('SELECT * FROM research_projects WHERE id=? AND deleted=0', (pid,)).fetchone()
    if not project or project['template_id'] != TEMPLATE_ID:
        raise ValueError('仅支持明确指定的现有行业调研项目。')
    guard(db, pid, ResearchError)
    flow = subject(db, pid)
    if flow and flow.get('engine') == 'dossier':
        raise ValueError('正式长卷不可使用旧目录补齐工具。')
    if flow and flow['state'] != 'content':
        raise ValueError('仅在内容完善阶段补齐；不会改写评审或正式材料。')
    existing = [dict(n) for n in db.execute('SELECT * FROM research_nodes WHERE project=? AND deleted=0', (pid,))]
    ids = {n[0] for n in db.execute('SELECT id FROM research_nodes')}
    proposed, template = [], builtin_nodes()
    def walk(source_parent, target_parent):
        for source in [n for n in template if n['parent'] == source_parent]:
            siblings = [n for n in existing if n['parent'] == target_parent]
            matches = siblings if source['title'] in REPEATABLE else [n for n in siblings if n['title'] == source['title']]
            if len(matches) > 1 and source['title'] not in REPEATABLE:
                raise ValueError('存在重名章节，无法安全匹配：' + source['title'])
            if not matches:
                nid = hashlib.sha256(f"{pid}:{target_parent}:{source['id']}:industry-outline-{TEMPLATE_VERSION}".encode()).hexdigest()[:32]
                if nid in ids:
                    raise ValueError('待补章节已删除或标识冲突，不会自动恢复：' + source['title'])
                value = {**source, 'id': nid, 'parent': target_parent,
                         'position': max([n['position'] for n in siblings + proposed if n['parent'] == target_parent] + [-1]) + 1}
                proposed.append(value); ids.add(nid); matches = [value]
            for target in matches:
                walk(source['id'], target['id'])
    walk(None, None)
    if len(existing) + len(proposed) > 1000:
        raise ValueError('补齐后章节数超过1000。')
    for n in proposed:
        content(n['content'])
    return project, existing, proposed


def complete(data, pid, expected=None, apply=False):
    data = Path(data).resolve(); path = data / 'research.sqlite3'
    if not path.is_file(): raise ValueError('调研数据库不存在。')
    def run(db):
        db.row_factory = sqlite3.Row
        before = snapshot(db)
        project, existing, proposed = plan(db, pid)
        digest = fingerprint(before)
        report = {'project': pid, 'templateVersionRetained': project['template_version'],
                  'directoryBaseline': TEMPLATE_VERSION, 'projectRevision': project['revision'],
                  'beforeCount': len(existing), 'addCount': len(proposed), 'afterCount': len(existing) + len(proposed),
                  'fingerprint': digest, 'apply': apply, 'added': [{k:n[k] for k in ('id','parent','position','title')} for n in proposed]}
        if not apply: return report
        if not expected or expected != digest:
            raise ValueError('数据已变化或缺少核对指纹；请重新生成只读计划。')
        if not proposed:
            report['existingRowsPreserved'] = True
            return report
        backup = data / 'backups' / ('research-outline-' + stamp().replace(':', '').replace('+', '-') + '-' + secrets.token_hex(3)) / 'research.sqlite3'
        # Separate read connection is safe: the offline workspace lock excludes the server.
        report['backup'] = copy_database(path, backup)['destination']
        now = stamp()
        for n in proposed:
            raw, plain = content(n['content'])
            db.execute('INSERT INTO research_nodes(id,project,parent,position,title,content,plain,requirements,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)',
                       (n['id'],pid,n['parent'],n['position'],n['title'],raw,plain,'',now,now))
            db.execute('INSERT INTO research_versions(id,node,title,content,revision,kind,created,requirements) VALUES(?,?,?,?,?,?,?,?)',
                       (secrets.token_hex(16),n['id'],n['title'],raw,0,'create',now,''))
        db.execute('UPDATE research_projects SET revision=revision+1,updated=? WHERE id=?', (now,pid))
        after = snapshot(db)
        # Verify every original row/byte including deleted nodes, receipts, history,
        # workflow, other projects, and attachment payloads before committing.
        for table, rows in before.items():
            for row in rows:
                if table == 'research_projects' and row[0] == pid:
                    changed = db.execute('SELECT * FROM research_projects WHERE id=?', (pid,)).fetchone()
                    for key in project.keys():
                        if key not in ('revision','updated') and project[key] != changed[key]:
                            raise ValueError('原项目信息发生变化，已回滚。')
                elif row not in after[table]:
                    raise ValueError('原数据发生变化，已回滚：' + table)
        if db.execute('PRAGMA foreign_key_check').fetchone(): raise ValueError('关联校验失败，已回滚。')
        report['existingRowsPreserved'] = True
        report['projectRevision'] += 1
        return report
    if not apply:
        with sqlite3.connect(path.as_uri() + '?mode=ro', uri=True) as db:
            db.execute('BEGIN'); return run(db)
    with workspace_lock(data), sqlite3.connect(path) as db:
        db.execute('PRAGMA foreign_keys=ON'); db.execute('BEGIN IMMEDIATE')
        result = run(db)
        db.commit()
        return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', type=Path, required=True)
    parser.add_argument('--project', required=True)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--expect-fingerprint')
    args = parser.parse_args()
    print(json.dumps(complete(args.data_dir,args.project,args.expect_fingerprint,args.apply), ensure_ascii=False, indent=2))
