"""Consistent research SQLite backup/restore, including immutable attachments.

Restore only creates a new database; it never overwrites a running installation.
"""
import argparse
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile


def verify(path):
    with sqlite3.connect(path.as_uri() + '?mode=ro', uri=True) as db:
        if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            raise ValueError('数据库完整性校验失败。')
        required = {'research_projects','research_nodes','research_versions','research_files','research_receipts'}
        found = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not required <= found:
            raise ValueError('这不是完整的调研数据库。')
        if db.execute('PRAGMA foreign_key_check').fetchone():
            raise ValueError('数据库关联校验失败。')
        for sha, payload in db.execute('SELECT sha256,payload FROM research_files'):
            if hashlib.sha256(payload).hexdigest() != sha:
                raise ValueError('附件校验失败。')
        return {table: db.execute(f'SELECT count(*) FROM {table}').fetchone()[0] for table in sorted(required)}


def copy_database(source, destination, deletion_ledger=None):
    source, destination = source.resolve(), destination.resolve()
    if not source.is_file() or destination.exists():
        raise ValueError('源数据库必须存在，目标必须是尚不存在的新文件。')
    verify(source)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='research-backup-', dir=destination.parent) as temporary:
        stage = Path(temporary) / 'research.sqlite3'
        with sqlite3.connect(source.as_uri() + '?mode=ro', uri=True) as src, sqlite3.connect(stage) as dst:
            src.backup(dst)
        # Business snapshots never replace the installation's independent deletion ledger.
        ledger=Path(deletion_ledger) if deletion_ledger else destination.parent/'data-control'/'deletion-ledger.sqlite3'
        if ledger.is_file():
            import sys
            backend=str(Path(__file__).resolve().parents[1]/'backend')
            if backend not in sys.path:sys.path.insert(0,backend)
            from data_control_maintenance import scrub
            with sqlite3.connect(ledger.resolve().as_uri()+'?mode=ro',uri=True) as control:
                erased=[row[0] for row in control.execute('SELECT project FROM receipts')]
            with sqlite3.connect(stage) as dst:
                dst.row_factory=sqlite3.Row
                dst.execute('PRAGMA secure_delete=ON')
                for project in erased:scrub(dst,project)
                dst.commit();dst.execute('VACUUM')
        counts = verify(stage)
        stage.chmod(0o600)
        # Hard-link fails rather than overwrite if another operation created the destination.
        import os
        os.link(stage, destination)
    digest = hashlib.sha256(destination.read_bytes()).hexdigest()
    destination.with_suffix(destination.suffix+'.sha256').write_text(digest+'  '+destination.name+'\n')
    return {'sha256':digest,'counts':counts,'destination':str(destination)}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['backup','restore','verify'])
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path, nargs='?')
    parser.add_argument('--deletion-ledger',type=Path,help='恢复目标安装的独立删除凭证；默认读取目标目录下 data-control/deletion-ledger.sqlite3')
    args = parser.parse_args()
    if args.operation == 'verify':
        print(json.dumps(verify(args.source.resolve())))
    elif args.destination:
        print(json.dumps(copy_database(args.source, args.destination,args.deletion_ledger), ensure_ascii=False))
    else:
        parser.error('需要指定一个不存在的目标数据库路径。')
