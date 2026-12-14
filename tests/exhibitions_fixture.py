"""Disposable synthetic exhibitions for browser deletion verification."""
import json
import secrets
import signal
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))
from identity import Identity
from exhibitions import Exhibitions
from http_server import Server

with tempfile.TemporaryDirectory(prefix='v2-independent-exhibitions-') as folder:
    data = Path(folder)
    identity = Identity(data / 'identity.sqlite3')
    initial, password, salt = secrets.token_urlsafe(20), secrets.token_urlsafe(20), secrets.token_hex(16)
    identity.bootstrap('exhibitions-test', '合成展会验收', salt, identity.password_hash(initial, salt), 'synthetic')
    token, _ = identity.login('exhibitions-test', initial, False)
    identity.change_password(token, initial, password)
    token, _ = identity.login('exhibitions-test', password, False)
    account = identity.current(token)
    store = Exhibitions(data)
    for i in range(1, 14):
        store.save(dict(name=f'合成展会{i:02}', venue='临时展馆', group='推荐',
            startDate='2026-12-01', endDate='2026-12-06'), account)
    archived = store.save(dict(name='合成归档展会', venue='临时展馆', group='推荐',
        startDate='2026-12-01', endDate='2026-12-06'), account)['id']
    store.archive(archived, 1, True, account)
    reader = secrets.token_urlsafe(20)
    identity.create_account(token, dict(login='reader', name='合成查看者', role='user', tags=['企划'], password=reader), lambda *_: 'synthetic-reader')
    reader_token, _ = identity.login('reader', reader, False)
    identity.change_password(reader_token, reader, reader + '-new')
    with Server(SimpleNamespace(port=0, data=data, provision_account=lambda login, name, previous: previous or 'synthetic-' + login), identity, None) as server:
        target = Path(sys.argv[1])
        target.write_text(json.dumps(dict(url=f'http://127.0.0.1:{server.server_port}', data=folder,
            admin=dict(login='exhibitions-test', password=password), reader=dict(login='reader', password=reader + '-new'))))
        target.chmod(0o600)
        print('临时展会浏览器服务就绪', flush=True)
        def stop(*_):
            raise KeyboardInterrupt
        signal.signal(signal.SIGTERM, stop)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
