"""Best-effort profile refresh after the login transaction has committed."""
from collections import deque
import json
import logging
import threading
import time

from dingtalk import DingTalkError

PROFILE_AGE = 6 * 3600


class ProfileRefresh:
    def __init__(self, directory):
        self.directory = directory
        self._condition = threading.Condition()
        self._pending = deque()
        self._active = set()
        self._workers = 0

    def schedule(self, identity, corp, client, subject, row, enrollment):
        saved = json.loads(row['profile'])
        synced = saved.get('synced')
        # A successful scoped read can legitimately have fewer names than memberships.
        fresh = type(synced) is int and 0 <= time.time() - synced < PROFILE_AGE
        if fresh and not row['profile_error'] and not row['directory_missing']:
            return
        key = (corp, client, subject)
        guard = self._guard(row)
        with self._condition:
            # Bound the backlog. Skipped work is eligible again on the next login.
            if key in self._active or len(self._active) >= 64:
                return
            if self._workers < 2:
                try:
                    threading.Thread(target=self._drain, name='dingtalk-profile', daemon=True).start()
                except RuntimeError:
                    if not self._workers:
                        return
                else:
                    self._workers += 1
            self._active.add(key)
            self._pending.append((identity, key, guard, enrollment))

    def wait_idle(self, timeout):
        with self._condition:
            return self._condition.wait_for(lambda: not self._active, timeout)

    def _drain(self):
        while True:
            with self._condition:
                if not self._pending:
                    self._workers -= 1
                    return
                identity, key, guard, enrollment = self._pending.popleft()
            try:
                self._refresh(identity, key, guard, enrollment)
            except Exception:
                # Provider errors and SQL exceptions can contain sensitive fields.
                logging.warning('钉钉后台资料更新未完成，保留原资料。')
            finally:
                with self._condition:
                    self._active.discard(key)
                    self._condition.notify_all()

    @staticmethod
    def _guard(row):
        return {field: row[field] for field in ('id', 'revision', 'profile', 'directory_missing')}

    @staticmethod
    def _merge_departments(previous, person):
        # Keep a previously resolved path only while its direct membership is still present.
        old = {d['id']: d for d in previous.get('departments', [])}
        current = {d['id']: d for d in person['departments']}
        resolved = []
        for dept in person['department_ids']:
            node, prior = current.get(dept), old.get(dept)
            if prior and (not node or (node.get('incomplete') and prior.get('path') and not prior.get('incomplete'))):
                node = prior
            if node:
                resolved.append(node)
        return resolved

    def _refresh(self, identity, key, guard, enrollment):
        from dingtalk_directory import save_profile
        corp, client, subject = key
        service = self.directory.service
        config = service.config
        if not config or (config.corp_id, config.client_id) != (corp, client):
            return
        with identity.db() as db:
            snapshot = db.execute('SELECT snapshot FROM dingtalk_directory WHERE corp=? AND client=?',
                                  (corp, client)).fetchone()
        known = {d['id']: d for d in json.loads(snapshot[0])['departments']} if snapshot else {}
        try:
            previous = json.loads(guard['profile'])
            person = enrollment or self.directory.personal(subject, resolve=False, previous=previous)
            if service.config != config:
                return
            if person['subject'] != subject or not person['userid']:
                raise DingTalkError('provider')
            person = self.directory.resolve_departments(person, known=known)
            person['departments'] = self._merge_departments(previous, person)
        except DingTalkError:
            person = None
        with identity.db() as db:
            db.execute('BEGIN IMMEDIATE')
            row = identity.dingtalk_account(db, *key)
            if (service.config != config or not row or self._guard(row) != guard or not row['active']
                    or row['departed_at'] or row['deleted_at'] or identity.dingtalk_banned(db, *key)):
                return
            if person is None:
                db.execute('UPDATE account SET profile_error=? WHERE id=?',
                           ('本次未更新钉钉资料，沿用最近成功资料。', row['id']))
                return
            save_profile(db, corp, client, person)
            if row['directory_missing']:
                db.execute('UPDATE account SET directory_missing=0,revision=revision+1 WHERE id=?', (row['id'],))
