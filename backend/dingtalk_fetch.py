"""One scoped directory read. Only the coordinator merges results or reports counts."""
from concurrent.futures import ThreadPoolExecutor
import threading
import time

from dingtalk import DingTalkError
from dingtalk_directory import _parent_id, member, text, with_paths


class DirectoryFetch:
    WORKERS = 4

    def __init__(self, directory, progress=None):
        self.directory = directory
        self.config = directory.service.config
        self.token = directory.token()
        self.progress = progress
        self.departments = {}
        self.people = {}
        self.details = {}
        self.supplied = {}
        self.cooldown = 0
        self.lock = threading.Lock()
        self.stopped = threading.Event()

    def report(self, phase, **counts):
        if self.progress:
            self.progress(phase, departments=len(self.departments), members=len(self.people), **counts)

    def call(self, endpoint, body=None):
        for attempt in range(3):
            while (delay := self.cooldown - time.monotonic()) > 0:
                time.sleep(delay)
            if self.stopped.is_set() or self.config != self.directory.service.config:
                raise DingTalkError('provider')
            try:
                return self.directory.call(self.token, endpoint, body)
            except DingTalkError as error:
                if not error.retryable or attempt == 2:
                    raise
                # Back off the entire sync, leaving login and personal reads independent.
                with self.lock:
                    self.cooldown = max(self.cooldown, time.monotonic() + 0.5 * 2 ** attempt)

    @staticmethod
    def _id(value):
        value = str(value)
        if not value.isascii() or not value.isdigit() or len(value) > 20:
            raise DingTalkError('provider')
        if int(value) <= 0:
            raise DingTalkError('provider')
        return str(int(value))

    @staticmethod
    def _node(dept, raw):
        if not isinstance(raw, dict) or not text(raw.get('name')):
            raise DingTalkError('provider')
        if 'dept_id' in raw and str(raw['dept_id']) != dept:
            raise DingTalkError('provider')
        parent = _parent_id(raw)
        if parent not in ('', '0') and DirectoryFetch._id(parent) != parent:
            raise DingTalkError('provider')
        return {'id': dept, 'name': text(raw['name']), 'parent_id': parent}

    def _children(self, item):
        dept, hint = item
        body = {'dept_id': int(dept), 'language': 'zh_CN'}
        raw = hint or self.call('topapi/v2/department/get', body)
        node = self._node(dept, raw)
        children = self.call('topapi/v2/department/listsub', body)
        if not isinstance(children, list):
            raise DingTalkError('provider')
        return node, children

    def _pages(self, dept):
        body = {'dept_id': int(dept), 'language': 'zh_CN', 'size': 100}
        cursor, seen, rows = 0, set(), []
        while True:
            if cursor in seen or len(seen) >= 1000:
                raise DingTalkError('provider')
            seen.add(cursor)
            page = self.call('topapi/v2/user/list', body | {'cursor': cursor})
            if (not isinstance(page, dict) or not isinstance(page.get('list'), list)
                    or type(page.get('has_more')) is not bool or (cursor and not page['list'])):
                raise DingTalkError('provider')
            rows.extend(page['list'])
            if not page['has_more']:
                return rows
            cursor = page.get('next_cursor')
            if type(cursor) is not int or cursor <= 0 or not page['list']:
                raise DingTalkError('provider')

    def _map(self, pool, fn, values):
        def read(value):
            try:
                return fn(value)
            except Exception:
                self.stopped.set()
                raise
        # Only one wave can be in flight when a page or identity check fails.
        for start in range(0, len(values), self.WORKERS):
            batch = values[start:start + self.WORKERS]
            yield from zip(batch, pool.map(read, batch))

    def _tree(self, pool, roots):
        pending = {self._id(root): None for root in roots}
        parents = {}
        while pending:
            if len(self.departments) + len(pending) > 2000:
                raise DingTalkError('provider')
            level, pending = pending, {}
            for (dept, _), (node, children) in self._map(pool, self._children, list(level.items())):
                self.departments[dept] = node
                for raw in children:
                    if not isinstance(raw, dict):
                        raise DingTalkError('provider')
                    child = self._id(raw.get('dept_id'))
                    if child == dept or parents.setdefault(child, dept) != dept:
                        raise DingTalkError('provider')
                    if 'parent_id' in raw and _parent_id(raw) not in ('', dept):
                        raise DingTalkError('provider')
                    if child not in self.departments and child not in level:
                        complete = text(raw.get('name')) and _parent_id(raw) == dept
                        pending[child] = raw if complete else None
                self.report('departments')
        for dept, node in self.departments.items():
            if dept in parents and parents[dept] != node['parent_id']:
                raise DingTalkError('provider')
            visited, current = set(), dept
            while current in self.departments:
                if current in visited:
                    raise DingTalkError('provider')
                visited.add(current)
                current = self.departments[current]['parent_id']

    @staticmethod
    def _userid(value):
        if not text(value) or value != text(value):
            raise DingTalkError('provider')
        return value

    def _collect(self, raw, dept):
        uid = self._userid(raw.get('userid') if isinstance(raw, dict) else None)
        old = self.people.get(uid, {})
        subject = text(raw.get('unionid'), 256)
        if subject and old.get('subject') and subject != old['subject']:
            raise DingTalkError('provider')
        if subject and subject != raw.get('unionid'):
            raise DingTalkError('provider')
        person = member(raw, require_name=False)
        for field in ('avatar', 'title'):
            if field in raw:
                self.supplied.setdefault(uid, {})[field] = person[field]
        if (not person['name'] or not subject or 'dept_id_list' not in raw or 'avatar' not in raw or 'title' not in raw
                or any(old and person[k] != old.get(k) for k in ('name', 'title', 'avatar'))):
            self.details[uid] = None
        person['subject'] = subject or old.get('subject', '')
        person['department_ids'] = list(dict.fromkeys(old.get('department_ids', []) + person['department_ids'] + [dept]))
        self.people[uid] = person

    def _detail(self, uid):
        raw = self.call('topapi/v2/user/get', {'userid': uid, 'language': 'zh_CN'})
        person = member(raw)
        if raw.get('userid') != uid or (raw.get('unionid') and raw['unionid'] != person['subject']):
            raise DingTalkError('provider')
        return person, raw

    def run(self):
        self.report('scope')
        scopes = self.call('auth/scopes')
        scope = scopes.get('auth_org_scopes') if isinstance(scopes, dict) else None
        if (not isinstance(scope, dict) or scope.get('authed_role')
                or any(not isinstance(scope.get(k, []), list) for k in ('authed_dept', 'authed_user', 'authed_role'))):
            raise DingTalkError('provider')
        roots = list(scope.get('authed_dept', []))
        if scopes.get('auth_org_type') == 1:
            roots.append(1)
        direct = [self._userid(uid) for uid in scope.get('authed_user', [])]
        if not roots and not direct:
            raise DingTalkError('provider')
        with ThreadPoolExecutor(self.WORKERS, thread_name_prefix='dingtalk-sync') as pool:
            self.report('departments')
            self._tree(pool, roots)
            self.report('members')
            for dept, rows in self._map(pool, self._pages, list(self.departments)):
                for raw in rows:
                    self._collect(raw, dept)
                self.report('members')
            for uid in direct:
                if uid not in self.people:
                    self.details[uid] = None
            if self.details:
                self.report('details', checked=0, required=len(self.details))
            for index, (uid, (detail, raw)) in enumerate(self._map(pool, self._detail, list(self.details)), 1):
                listed = self.people.get(uid, {})
                if listed.get('subject') and detail['subject'] != listed['subject']:
                    raise DingTalkError('provider')
                absent = []
                for field in ('avatar', 'title'):
                    if field not in raw:
                        if field in self.supplied.get(uid, {}):
                            detail[field] = self.supplied[uid][field]
                        else:
                            absent.append(field)
                if absent:
                    detail['_absent'] = absent
                detail['department_ids'] = list(dict.fromkeys(detail['department_ids'] + listed.get('department_ids', [])))
                self.people[uid] = detail
                self.report('details', checked=index, required=len(self.details))
        subjects = set()
        paths = {d['id']: d for d in with_paths(list(self.departments.values()), list(self.departments.values()))}
        for person in self.people.values():
            subject = person['subject']
            if subject and subject in subjects:
                raise DingTalkError('provider')
            subjects.add(subject)
            person['departments'] = [paths[d] for d in person['department_ids'] if d in paths]
        return {'departments': list(self.departments.values()), 'members': list(self.people.values())}
