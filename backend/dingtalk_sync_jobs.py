"""Administrator-only, process-local directory tasks. Keep counts, never directory bodies."""
import hashlib
import json
import re
import secrets
import threading
import time

from dingtalk import DingTalkError
from personnel import Conflict

PREFIX = '/platform/accounts/directory/sync-jobs'


class _ScopeReview(Conflict):
    def __init__(self, fingerprint, message):
        super().__init__(message)
        self.fingerprint = fingerprint
        self.message = message


def _shape(snapshot):
    return (sorted((d['id'], d.get('parent_id', '')) for d in snapshot['departments']),
            sorted((p['userid'], p.get('subject', ''), sorted(p.get('department_ids', [])))
                   for p in snapshot['members']))


def _check_scope(db, config, snapshot, accepted):
    stored = db.execute('SELECT snapshot FROM dingtalk_directory WHERE corp=? AND client=?',
                        (config.corp_id, config.client_id)).fetchone()
    if not stored:
        return
    before = _shape(json.loads(stored[0]))
    after = _shape(snapshot)
    old_ids = {d for d, _ in before[0]}
    current_ids = {d for d, _ in after[0]}
    lost_root = any(parent not in old_ids and dept not in current_ids for dept, parent in before[0])
    if accepted is None and not lost_root and not any(old and len(new) * 2 <= len(old) for old, new in zip(before, after)):
        return
    # The confirmation is valid only for the exact old/new identity sets and tree.
    fingerprint = hashlib.sha256(json.dumps([before, after], ensure_ascii=False).encode()).digest()
    if fingerprint != accepted:
        reason = '核对期间范围再次变化' if accepted else '授权根部门减少或目录规模明显缩小'
        raise _ScopeReview(fingerprint, f'{reason}。部门 {len(before[0])} → {len(after[0])}，'
                           f'成员 {len(before[1])} → {len(after[1])}。已保留上次资料，请核对钉钉授权范围。')


class SyncJobs:
    def __init__(self, directory):
        self.directory = directory
        self._lock = threading.Lock()
        self._history = {}
        self._aliases = {}
        self._review = None
        self._config = None

    def get(self, identity, cookie, key):
        with identity.db() as db:
            identity._admin(db, cookie)
        with self._lock:
            current = key == 'current'
            if current:
                key = next(reversed(self._history), None)
            key = self._aliases.get(key, key)
            if self._config != self.directory.service.config or key not in self._history:
                if current:
                    return None
                raise LookupError('同步记录不可用，服务可能已重启。请刷新当前资料核对结果。')
            return dict(self._history[key])

    def start(self, identity, cookie, data):
        with identity.db() as db:
            identity._admin(db, cookie)
        key = data.get('request_id', secrets.token_hex(16))
        confirm = data.get('confirm')
        if (set(data) - {'request_id', 'confirm'} or not isinstance(key, str)
                or not re.fullmatch(r'[a-f0-9-]{32,36}', key) or (confirm is not None and not isinstance(confirm, str))):
            raise ValueError('同步参数无效。')
        with self._lock:
            config = self.directory.service.config
            if not config:
                raise ValueError('尚未配置钉钉。')
            latest = next(reversed(self._history.values()), None)
            if self._config != config:
                if latest and latest['state'] == 'running':
                    raise Conflict('配置已变化，请稍后重试。')
                self._history.clear()
                self._aliases.clear()
                self._config, self._review, latest = config, None, None
            key = self._aliases.get(key, key)
            if key in self._history:
                return dict(self._history[key])
            if latest and latest['state'] == 'running':
                # A joining client may lose the response before learning the canonical ID.
                if 'request_id' in data:
                    if list(self._aliases.values()).count(latest['id']) >= 64:
                        raise Conflict('已有多人查询同步，请刷新查看当前进度。')
                    self._aliases[key] = latest['id']
                return dict(latest)
            accepted = None
            if confirm is not None:
                if not latest or latest['id'] != confirm or latest['state'] != 'review' or not self._review:
                    raise Conflict('同步范围已变化，请重新同步后核对。')
                accepted = self._review
            if not self.directory.lock.acquire(blocking=False):
                raise Conflict('正在同步钉钉，请稍后刷新。')
            job = dict(id=key, state='running', phase='scope', startedAt=int(time.time()*1000),
                       departments=0, members=0)
            try:
                self._history[key] = job
                threading.Thread(target=self._run, args=(job, identity, cookie, accepted),
                                 name='dingtalk-directory', daemon=True).start()
            except RuntimeError:
                self._history.pop(key, None)
                self.directory.lock.release()
                raise Conflict('同步服务忙，请稍后重试。') from None
            self._review = None
            if len(self._history) > 16:
                del self._history[next(iter(self._history))]
                self._aliases = {k: v for k, v in self._aliases.items() if v in self._history}
            return dict(job)

    def _run(self, job, identity, cookie, accepted):
        def progress(phase, **counts):
            with self._lock:
                job.update(phase=phase, **counts)
        outcome = {'state': 'failed', 'message': '同步中断，请刷新当前资料核对结果。'}
        review = None
        try:
            from dingtalk_directory import _sync_locked
            summary = _sync_locked(identity, self.directory.service, cookie, self._config, progress, accepted)
            outcome = {'state': 'complete', 'summary': summary}
        except _ScopeReview as warning:
            review = warning.fingerprint
            outcome = {'state': 'review', 'message': warning.message}
        except PermissionError:
            outcome['message'] = '发起人的会话或管理员权限已失效，本次同步未保存。'
        except DingTalkError:
            outcome['message'] = '钉钉读取失败，已保留上次资料。请检查网络、通讯录权限和授权范围。'
        except Exception:
            # Never forward exception text, provider responses or identities to polling clients.
            pass
        finally:
            with self._lock:
                self._review = review
                job.update(**outcome, finishedAt=int(time.time()*1000))
                self.directory.lock.release()


def handle(handler, path, cookie):
    jobs = handler.server.dingtalk.directory.jobs
    identity = handler.server.identity
    if path == PREFIX and handler.command == 'POST':
        return handler._json(202, jobs.start(identity, cookie, handler._body_json()))
    if path.startswith(PREFIX + '/') and handler.command in {'GET', 'HEAD'}:
        return handler._json(200, jobs.get(identity, cookie, path[len(PREFIX)+1:]))
    return handler._error(405, '不支持此同步操作。')
