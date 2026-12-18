"""V2 platform settings and exclusive data-directory lock."""
import os
from contextlib import contextmanager
from pathlib import Path


class Settings:
    def __init__(self, port=8780, data=None):
        self.port = port
        self.data = Path(data).resolve() if data else Path(__file__).resolve().parents[1] / 'data'
        self.logs = self.data / 'logs'
        self.logs.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def provision_account(login,name,previous):
        return previous or 'v2-' + login

@contextmanager
def workspace_lock(data):
    with (data / '.instance.lock').open('a+b') as stream:
        try:
            if os.name == 'nt':
                import msvcrt
                if stream.seek(0,2)==0:stream.write(b'0');stream.flush()
                stream.seek(0);msvcrt.locking(stream.fileno(),msvcrt.LK_NBLCK,1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(),fcntl.LOCK_EX|fcntl.LOCK_NB)
        except OSError as error:raise ValueError('已有实例正在使用该 V2 数据目录。') from error
        yield
