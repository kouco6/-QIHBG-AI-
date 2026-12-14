"""Tests for Planning Center directory templates, dynamic instantiation, and legacy 12-dim write lockout."""
import http.client
import json
import secrets
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))

from http_server import Server  # noqa: E402
from identity import Identity  # noqa: E402
from planning_directory_templates import PREFIX as DIR_TPL_PREFIX  # noqa: E402


class PlanningDirectoryTemplatesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='v2-dir-tpl-test-')
        self.data = Path(self.tmp.name)
        self.identity = Identity(self.data / 'identity.sqlite3')
        initial = secrets.token_urlsafe(20)
        password = secrets.token_urlsafe(20)
        salt = secrets.token_hex(16)
        self.identity.bootstrap('test-admin', '测试管理员', salt, self.identity.password_hash(initial, salt), 'v2-admin')
        tok, _ = self.identity.login('test-admin', initial, False)
        self.identity.change_password(tok, initial, password)
        admin_tok, _ = self.identity.login('test-admin', password, False)
        self.admin_cookie = 'bg_platform_session=' + admin_tok

        settings = SimpleNamespace(
            port=0,
            data=self.data,
            provision_account=lambda login, name, previous: previous or 'v2-' + login,
        )
        self.server = Server(settings, self.identity, None)
        self.port = self.server.server_port
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

        # Create regular planner user
        st, _, _ = self.req(
            'POST', '/platform/accounts',
            {
                'login': 'planner1',
                'name': '企划测试员',
                'password': 'PlannerPass#20261211',
                'role': 'user',
                'tags': ['企划'],
            },
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 201)
        u_tok, _ = self.identity.login('planner1', 'PlannerPass#20261211', False)
        self.identity.change_password(u_tok, 'PlannerPass#20261211', 'PlannerNew#20261211')
        u_tok2, _ = self.identity.login('planner1', 'PlannerNew#20261211', False)
        self.user_cookie = 'bg_platform_session=' + u_tok2

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def req(self, method, path, body=None, cookie=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=15)
        headers = {'Host': f'127.0.0.1:{self.port}'}
        if method not in ('GET', 'HEAD'):
            headers['Origin'] = f'http://127.0.0.1:{self.port}'
        if cookie:
            headers['Cookie'] = cookie
        payload = None
        if body is not None:
            payload = json.dumps(body, ensure_ascii=False).encode('utf-8')
            headers['Content-Type'] = 'application/json'
        try:
            conn.request(method, path, body=payload, headers=headers)
            resp = conn.getresponse()
            raw = resp.read()
            resp_headers = dict(resp.getheaders())
            data = json.loads(raw.decode('utf-8')) if raw else None
            return resp.status, data, resp_headers
        finally:
            conn.close()

    def test_builtin_seeding_and_permissions(self):
        # Admin sees both built-in templates (blank excluded)
        st, data, _ = self.req('GET', DIR_TPL_PREFIX, cookie=self.admin_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(data['canManage'])
        ids = [i['id'] for i in data['items']]
        self.assertEqual(ids, ['system-v4', 'compact-single'])
        self.assertNotIn('blank', ids)
        v4 = data['items'][0]
        self.assertTrue(v4['isDefault'])
        self.assertTrue(v4['enabled'])
        self.assertEqual(v4['activeVersion'], '1.0')
        self.assertEqual(v4['sectionCount'], 52)
        self.assertEqual(v4['enabledCount'], 35)
        self.assertEqual(v4['chapterCount'], 8)

        # Regular user can read enabled templates but cannot mutate
        st, udata, _ = self.req('GET', DIR_TPL_PREFIX, cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertFalse(udata['canManage'])
        self.assertEqual(len(udata['items']), 2)
        self.assertNotIn('hasDraft', udata['items'][0])

        st, _, _ = self.req('POST', DIR_TPL_PREFIX, {'name': '非法新建', 'action': 'create'}, cookie=self.user_cookie)
        self.assertEqual(st, 403)

    def test_full_lifecycle_instantiation_and_version_isolation(self):
        # Fetch an active built-in layout to bind as defaultLayoutId
        st, lay_data, _ = self.req('GET', '/platform/v2/planning-center/layouts', cookie=self.admin_cookie)
        self.assertEqual(st, 200)
        active_layouts = [l for l in lay_data['items'] if l['status'] == 'active' and l['enabled'] and l.get('smartSpec')]
        self.assertTrue(len(active_layouts) > 0)
        chosen_layout_id = active_layouts[0]['id']

        # Admin creates a brand new directory template
        st, created, _ = self.req(
            'POST', DIR_TPL_PREFIX,
            {'name': '新品上市专项企划', 'description': '测试多套目录模版', 'action': 'create'},
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 201)
        tid = created['id']
        self.assertFalse(created['enabled'])
        self.assertIsNone(created['activeVersionId'])

        # Regular user cannot see unpublished draft template
        st, _, _ = self.req('GET', f'{DIR_TPL_PREFIX}/{tid}', cookie=self.user_cookie)
        self.assertEqual(st, 404)

        # Admin edits draft: add custom chapter & page bound to chosen_layout_id
        st, detail, _ = self.req('GET', f'{DIR_TPL_PREFIX}/{tid}', cookie=self.admin_cookie)
        self.assertEqual(st, 200)
        sections = detail['draft']['sections']
        sections.append({
            'id': 'sec_custom_risk',
            'chapter': '02 风险评估',
            'code': 'custom-risk-check',
            'title': '合规与供应链风险',
            'enabled': True,
            'required': False,
            'pageEngine': 'dynamic',
            'editorMode': 'rich',
            'layoutType': 'hero-summary',
            'defaultLayoutId': chosen_layout_id,
            'guidance': '列出关键认证和物料交期风险。',
        })
        st, saved, _ = self.req(
            'POST', f'{DIR_TPL_PREFIX}/{tid}/draft',
            {'action': 'save', 'draftRevision': detail['draft']['revision'], 'sections': sections},
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 200)
        self.assertEqual(len(saved['draft']['sections']), 3)

        # Publish V1.0 — publishing must NOT auto-apply or auto-enable
        st, pub, _ = self.req(
            'POST', f'{DIR_TPL_PREFIX}/{tid}/publish',
            {'version': '1.0', 'note': '首版发布', 'draftRevision': saved['draft']['revision']},
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 200)
        self.assertFalse(pub['enabled'])
        self.assertIsNone(pub['activeVersionId'])
        self.assertEqual(len(pub['versions']), 1)
        v1_id = pub['versions'][0]['id']

        # Explicitly apply V1.0 and enable
        st, applied, _ = self.req(
            'POST', f'{DIR_TPL_PREFIX}/{tid}/apply',
            {'versionId': v1_id, 'revision': pub['revision'], 'enable': True},
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 200)
        self.assertTrue(applied['enabled'])
        self.assertEqual(applied['activeVersion'], '1.0')

        # Enabled template cannot be deleted directly (must disable first)
        st, _, _ = self.req('DELETE', f'{DIR_TPL_PREFIX}/{tid}', {'revision': applied['revision']}, cookie=self.admin_cookie)
        self.assertEqual(st, 409)

        # Planning Center meta dynamically includes new template & custom section code
        st, meta, _ = self.req('GET', '/platform/v2/planning-center/meta', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertIn(tid, [p['id'] for p in meta['presets']])
        self.assertEqual(meta['presets'][-1]['id'], 'blank')
        self.assertIn('custom-risk-check', [s['code'] for s in meta['sectionCatalog']])

        # Regular user creates project P1 from V1.0
        st, p1, _ = self.req(
            'POST', '/platform/v2/planning-center/projects',
            {'name': '基于V1.0的项目', 'templateId': tid},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        self.assertEqual(p1['template_id'], tid)
        self.assertEqual(p1['template_name'], '新品上市专项企划')
        self.assertEqual(p1['template_version'], '1.0')
        self.assertEqual(len(p1['sections']), 3)
        risk_sec = next(s for s in p1['sections'] if s['code'] == 'custom-risk-check')
        self.assertEqual(risk_sec['layout_id'], chosen_layout_id)

        # Admin opens draft, adds a 4th page, publishes & applies V1.1
        st, d2, _ = self.req('POST', f'{DIR_TPL_PREFIX}/{tid}/draft', {'action': 'open'}, cookie=self.admin_cookie)
        self.assertEqual(st, 200)
        s2 = d2['draft']['sections']
        s2.append({
            'id': 'sec_v11_extra',
            'chapter': '03 渠道计划',
            'code': 'custom-channel',
            'title': '渠道铺货计划',
            'enabled': True,
            'required': False,
            'pageEngine': 'dynamic',
            'editorMode': 'rich',
            'layoutType': 'hero-summary',
            'defaultLayoutId': '',
            'guidance': '说明核心渠道节奏。',
        })
        st, d2_saved, _ = self.req(
            'POST', f'{DIR_TPL_PREFIX}/{tid}/draft',
            {'action': 'save', 'draftRevision': d2['draft']['revision'], 'sections': s2},
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 200)
        st, pub2, _ = self.req(
            'POST', f'{DIR_TPL_PREFIX}/{tid}/publish',
            {'version': '1.1', 'note': '新增渠道页', 'draftRevision': d2_saved['draft']['revision']},
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 200)
        v11_id = pub2['versions'][0]['id']
        st, _, _ = self.req(
            'POST', f'{DIR_TPL_PREFIX}/{tid}/apply',
            {'versionId': v11_id, 'revision': pub2['revision'], 'enable': True},
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 200)

        # Version isolation: existing project P1 still has 3 sections & V1.0!
        st, p1_again, _ = self.req('GET', f"/platform/v2/planning-center/projects/{p1['id']}", cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(p1_again['template_version'], '1.0')
        self.assertEqual(len(p1_again['sections']), 3)

        # New project P2 gets V1.1 with 4 sections
        st, p2, _ = self.req(
            'POST', '/platform/v2/planning-center/projects',
            {'name': '基于V1.1的项目', 'templateId': tid},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        self.assertEqual(p2['template_version'], '1.1')
        self.assertEqual(len(p2['sections']), 4)

        # Blank preset still works cleanly
        st, p_blank, _ = self.req(
            'POST', '/platform/v2/planning-center/projects',
            {'name': '空白企划测试', 'templateId': 'blank'},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        self.assertEqual(p_blank['preset'], 'blank')
        self.assertEqual(p_blank['template_name'], '空白企划')
        self.assertEqual(len(p_blank['sections']), 2)

        # Publish with applyNow=True updates activeVersion in one transaction
        st, d3, _ = self.req('POST', f'{DIR_TPL_PREFIX}/{tid}/draft', {'action': 'open'}, cookie=self.admin_cookie)
        self.assertEqual(st, 200)
        st, pub_now, _ = self.req(
            'POST', f'{DIR_TPL_PREFIX}/{tid}/publish',
            {'version': '1.2', 'note': '一键发布生效', 'draftRevision': d3['draft']['revision'], 'applyNow': True},
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 200)
        self.assertEqual(pub_now['activeVersion'], '1.2')

        # Disabling allows physical deletion without breaking existing projects
        st, disabled, _ = self.req(
            'POST', f'{DIR_TPL_PREFIX}/{tid}/status',
            {'action': 'disable', 'revision': pub_now['revision']},
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 200)
        st, deleted, _ = self.req('DELETE', f'{DIR_TPL_PREFIX}/{tid}', {'revision': disabled['revision']}, cookie=self.admin_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(deleted['deleted'])
        # Existing project P1 remains readable and intact
        st, p1_after, _ = self.req('GET', f"/platform/v2/planning-center/projects/{p1['id']}", cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(len(p1_after['sections']), 3)

    def test_legacy_12dim_write_lockout_and_readonly_preserved(self):
        # GET /platform/v2/planning-projects remains readable
        st, data, _ = self.req('GET', '/platform/v2/planning-projects', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(data['items'], [])

        # POST writes on /platform/v2/planning-projects are locked out with 410
        st, _, _ = self.req('POST', '/platform/v2/planning-projects', {'name': 'old'}, cookie=self.user_cookie)
        self.assertEqual(st, 410)
        st, _, _ = self.req('POST', '/platform/v2/planning-projects/fakeid/manage', {'action': 'archive'}, cookie=self.user_cookie)
        self.assertEqual(st, 410)

        # Unified task creation now routes kind='planning' to Planning Center (with directory template),
        # while legacy /platform/v2/planning-projects remains locked out with 410.
        st, planning_task, _ = self.req(
            'POST', '/platform/v2/reviews/tasks',
            {'name': '新企划中心任务', 'kind': 'planning', 'type': 'single', 'templateId': 'compact-single'},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        self.assertEqual(planning_task['kind'], 'planning')
        self.assertEqual(planning_task['engine'], 'planning_center')
        st, research_task, _ = self.req(
            'POST', '/platform/v2/reviews/tasks',
            {'name': '新调研任务', 'kind': 'research', 'type': 'single', 'templateId': 'blank'},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        self.assertEqual(research_task['kind'], 'research')


if __name__ == '__main__':
    unittest.main()
