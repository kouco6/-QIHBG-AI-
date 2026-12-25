"""End-to-end backend tests for Planning Center <-> Task Progress & Reviews integration."""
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


class PlanningCenterWorkflowTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='v2-pc-wf-test-')
        self.data = Path(self.tmp.name)
        self.identity = Identity(self.data / 'identity.sqlite3')
        initial = secrets.token_urlsafe(20)
        password = secrets.token_urlsafe(20)
        salt = secrets.token_hex(16)
        self.identity.bootstrap('wf-admin', '流程管理员', salt, self.identity.password_hash(initial, salt), 'v2-admin')
        tok, _ = self.identity.login('wf-admin', initial, False)
        self.identity.change_password(tok, initial, password)
        admin_tok, _ = self.identity.login('wf-admin', password, False)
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

        st, _, _ = self.req(
            'POST', '/platform/accounts',
            {
                'login': 'wf-planner',
                'name': '企划测试员',
                'password': 'WfPlanner#20261211',
                'role': 'user',
                'tags': ['企划'],
            },
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 201)
        u_tok, _ = self.identity.login('wf-planner', 'WfPlanner#20261211', False)
        self.identity.change_password(u_tok, 'WfPlanner#20261211', 'WfPlannerNew#20261211')
        u_tok2, _ = self.identity.login('wf-planner', 'WfPlannerNew#20261211', False)
        self.user_cookie = 'bg_platform_session=' + u_tok2

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def req(self, method, path, body=None, cookie=None, raw_bytes=None, extra_headers=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=20)
        headers = {'Host': f'127.0.0.1:{self.port}'}
        if method not in ('GET', 'HEAD'):
            headers['Origin'] = f'http://127.0.0.1:{self.port}'
        if cookie:
            headers['Cookie'] = cookie
        if extra_headers:
            headers.update(extra_headers)
        payload = raw_bytes
        if body is not None:
            payload = json.dumps(body, ensure_ascii=False).encode('utf-8')
            headers['Content-Type'] = 'application/json'
        try:
            conn.request(method, path, body=payload, headers=headers)
            resp = conn.getresponse()
            raw = resp.read()
            resp_headers = dict(resp.getheaders())
            ct = resp_headers.get('Content-Type', '')
            if 'application/json' in ct and raw:
                return resp.status, json.loads(raw.decode('utf-8')), resp_headers
            return resp.status, raw, resp_headers
        finally:
            conn.close()

    def _create_and_publish_research(self, name='智慧会议市场调研'):
        st, task, _ = self.req(
            'POST', '/platform/v2/reviews/tasks',
            {'name': name, 'kind': 'research', 'type': 'system', 'templateId': 'blank'},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        rpid = task['project']
        # Add node + content
        st, proj, _ = self.req('GET', f'/platform/v2/research/projects/{rpid}', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        st, proj, _ = self.req(
            'POST', f'/platform/v2/research/projects/{rpid}/tree',
            {'action': 'create', 'title': '行业痛点分析', 'revision': proj['revision']},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)
        nid = proj['nodes'][0]['id']
        st, _, _ = self.req(
            'POST', f'/platform/v2/research/nodes/{nid}',
            {
                'key': secrets.token_hex(12),
                'title': '行业痛点分析',
                'revision': proj['nodes'][0]['revision'],
                'content': {'type': 'doc', 'content': [{'type': 'paragraph', 'content': [{'type': 'text', 'text': '政企无纸化会议需求年增 35%'}]}]},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)
        st, proj, _ = self.req('GET', f'/platform/v2/research/projects/{rpid}', cookie=self.user_cookie)
        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{rpid}', cookie=self.user_cookie)
        st, rev, _ = self.req(
            'POST', f'/platform/v2/reviews/subjects/{rpid}/submit',
            {
                'revision': info['revision'],
                'level': 'internal',
                'ready': True,
                'projectRevision': proj['revision'],
                'nodes': {n['id']: n['revision'] for n in proj['nodes']},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        # Internal pass
        st, rev, _ = self.req(
            'POST', f"/platform/v2/reviews/{rev['id']}",
            {
                'action': 'confirm',
                'revision': rev['revision'],
                'minutes': {'date': '2026-12-11', 'attendees': '评审组', 'body': '内审通过', 'outcome': 'pass', 'disposition': 'final', 'remediation': ''},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)
        # Final pass with disposition='planning' (通过，转企划 — must succeed without auto-creating planning!)
        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{rpid}', cookie=self.user_cookie)
        final_rev_id = info['reviews'][0]['id']
        st, frev, _ = self.req('GET', f'/platform/v2/reviews/{final_rev_id}', cookie=self.user_cookie)
        st, frev, _ = self.req(
            'POST', f'/platform/v2/reviews/{final_rev_id}',
            {
                'action': 'confirm',
                'revision': frev['revision'],
                'minutes': {'date': '2026-12-11', 'attendees': '终审委', 'body': '同意转企划', 'outcome': 'pass', 'disposition': 'planning', 'remediation': ''},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)
        self.assertEqual(frev['subject']['state'], 'transferred')
        self.assertTrue(frev.get('latestPublicationId'))
        # Ensure no planning task was auto-created
        st, prog, _ = self.req('GET', '/platform/v2/reviews/progress', cookie=self.user_cookie)
        self.assertEqual([r for r in prog['items'] if r['subject']['kind'] == 'planning'], [])
        return rpid, frev['latestPublicationId']

    def test_full_planning_center_workflow_lifecycle(self):
        _, pub_id = self._create_and_publish_research()

        # 1) Create unified planning task linked to formal research publication
        st, task_info, _ = self.req(
            'POST', '/platform/v2/reviews/tasks',
            {
                'name': '新一代智慧无纸化会议系统企划',
                'kind': 'planning',
                'type': 'system',
                'templateId': 'compact-single',
                'themePackId': 'builtin-tech-blue',
                'link': pub_id,
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        pid = task_info['project']
        self.assertEqual(task_info['engine'], 'planning_center')
        self.assertEqual(task_info['task']['artifact'], 'document')
        self.assertEqual(task_info['task']['link'], pub_id)

        # Managed listing shows this project with workflow & linked publication
        st, managed, _ = self.req('GET', '/platform/v2/planning-center/projects?managed=1', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(len(managed['items']), 1)
        self.assertEqual(managed['items'][0]['id'], pid)
        self.assertEqual(managed['items'][0]['workflow']['version'], 'V1.0')
        self.assertEqual(managed['items'][0]['linkedPublication']['id'], pub_id)

        # Research snippets reads from the frozen formal publication
        st, snip, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid}/research-snippets', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(snip['linked'])
        self.assertEqual(snip['publicationId'], pub_id)
        self.assertTrue(any('35%' in item['excerpt'] for item in snip['items']))

        # Direct delete / archive / rename on planning-center manage endpoint are blocked
        st, proj, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid}', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        st, _, _ = self.req('POST', f'/platform/v2/planning-center/projects/{pid}/manage', {'action': 'delete', 'revision': proj['revision']}, cookie=self.user_cookie)
        self.assertEqual(st, 409)
        st, _, _ = self.req('POST', f'/platform/v2/planning-center/projects/{pid}/manage', {'action': 'archive', 'revision': proj['revision']}, cookie=self.user_cookie)
        self.assertEqual(st, 409)
        st, _, _ = self.req('POST', f'/platform/v2/planning-center/projects/{pid}/manage', {'action': 'update', 'name': '改名测试', 'revision': proj['revision']}, cookie=self.user_cookie)
        self.assertEqual(st, 409)

        # 2) Submit internal review BEFORE editing any content -> blocked by lightweight gate (422)
        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{pid}', cookie=self.user_cookie)
        st, _, _ = self.req(
            'POST', f'/platform/v2/reviews/subjects/{pid}/submit',
            {
                'revision': info['revision'],
                'level': 'internal',
                'ready': True,
                'projectRevision': proj['revision'],
                'sections': {s['id']: s['revision'] for s in proj['sections']},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 422)

        # Edit 1 section -> now passes lightweight non-empty gate!
        sec0 = proj['sections'][0]
        st, updated_sec, _ = self.req(
            'POST', f"/platform/v2/planning-center/projects/{pid}/sections/{sec0['id']}",
            {'revision': sec0['revision'], 'contentModel': {'headline': '核心价值：全链路信创安全无纸化会议底座'}},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)

        st, proj, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid}', cookie=self.user_cookie)
        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{pid}', cookie=self.user_cookie)
        st, rev1, _ = self.req(
            'POST', f'/platform/v2/reviews/subjects/{pid}/submit',
            {
                'revision': info['revision'],
                'level': 'internal',
                'ready': True,
                'projectRevision': proj['revision'],
                'sections': {s['id']: s['revision'] for s in proj['sections']},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        self.assertEqual(rev1['snapshot']['kind'], 'planning_center')
        self.assertEqual(rev1['snapshot']['outputMode'], 'document')

        # 3) Withdraw internal review -> stays V1.0
        st, _, _ = self.req('POST', f"/platform/v2/reviews/{rev1['id']}", {'action': 'withdraw', 'revision': rev1['revision']}, cookie=self.user_cookie)
        self.assertEqual(st, 200)
        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{pid}', cookie=self.user_cookie)
        self.assertEqual(info['state'], 'content')
        self.assertEqual(info['version'], 'V1.0')

        # 4) Resubmit internal review -> FAIL -> freezes V1.0 with 16:9 snapshot + immutable .pptx & bumps to V2.0
        st, rev2, _ = self.req(
            'POST', f'/platform/v2/reviews/subjects/{pid}/submit',
            {
                'revision': info['revision'],
                'level': 'internal',
                'ready': True,
                'projectRevision': proj['revision'],
                'sections': {s['id']: s['revision'] for s in proj['sections']},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        st, rev2_done, _ = self.req(
            'POST', f"/platform/v2/reviews/{rev2['id']}",
            {
                'action': 'confirm',
                'revision': rev2['revision'],
                'minutes': {'date': '2026-12-11', 'attendees': '内部组', 'body': '需补充竞品对比', 'outcome': 'fail', 'disposition': '', 'remediation': '补充竞品对比页'},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)
        self.assertEqual(rev2_done['subject']['version'], 'V2.0')
        self.assertEqual(rev2_done['subject']['state'], 'content')

        # Verify V1.0 historical version exists with frozen slides + downloadable .pptx
        st, vers, _ = self.req('GET', f'/platform/v2/reviews/progress/{pid}/versions', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(len(vers['items']), 1)
        self.assertEqual((vers['items'][0]['major'], vers['items'][0]['minor']), (1, 0))
        st, v10, _ = self.req('GET', f'/platform/v2/reviews/progress/{pid}/versions/1.0', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(v10['content']['kind'], 'planning_center')
        self.assertTrue(v10['content']['pptxFile']['url'])
        st, pptx_raw, _ = self.req('GET', v10['content']['pptxFile']['url'], cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(pptx_raw.startswith(b'PK'))

        # 5) Pause task -> hidden from managed list & edits blocked; resume restores
        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{pid}', cookie=self.user_cookie)
        st, info, _ = self.req('POST', f'/platform/v2/reviews/subjects/{pid}/manage', {'action': 'pause', 'revision': info['revision']}, cookie=self.user_cookie)
        self.assertEqual(st, 200)
        st, managed_paused, _ = self.req('GET', '/platform/v2/planning-center/projects?managed=1', cookie=self.user_cookie)
        self.assertEqual(managed_paused['items'], [])
        st, _, _ = self.req(
            'POST', f"/platform/v2/planning-center/projects/{pid}/sections/{sec0['id']}",
            {'revision': updated_sec['revision'], 'contentModel': {'headline': '暂停中非法修改'}},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 409)
        st, info, _ = self.req('POST', f'/platform/v2/reviews/subjects/{pid}/manage', {'action': 'resume', 'revision': info['revision']}, cookie=self.user_cookie)
        self.assertEqual(st, 200)

        # 6) Upload PDF external output, switch artifact, submit V2.0 internal -> pass -> artifact LOCKED in final -> pass establish!
        pdf_bytes = b'%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n'
        st, uploaded, _ = self.req(
            'POST', f'/platform/v2/planning-center/projects/{pid}/exports/upload-final',
            raw_bytes=pdf_bytes,
            extra_headers={'Content-Type': 'application/octet-stream', 'X-Filename': 'final-deck.pdf'},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        eid = uploaded['id']

        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{pid}', cookie=self.user_cookie)
        st, info, _ = self.req(
            'POST', f'/platform/v2/reviews/subjects/{pid}/manage',
            {'action': 'artifact', 'artifact': f'export:{eid}', 'revision': info['revision']},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)

        st, proj, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid}', cookie=self.user_cookie)
        st, rev3, _ = self.req(
            'POST', f'/platform/v2/reviews/subjects/{pid}/submit',
            {
                'revision': info['revision'],
                'level': 'internal',
                'ready': True,
                'projectRevision': proj['revision'],
                'sections': {s['id']: s['revision'] for s in proj['sections']},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        st, _, _ = self.req(
            'POST', f"/platform/v2/reviews/{rev3['id']}",
            {
                'action': 'confirm',
                'revision': rev3['revision'],
                'minutes': {'date': '2026-12-11', 'attendees': '内部组', 'body': 'V2.0 内审通过', 'outcome': 'pass', 'disposition': 'final', 'remediation': ''},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)

        # In final review, changing artifact must be rejected (locked!)
        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{pid}', cookie=self.user_cookie)
        self.assertEqual(info['state'], 'final')
        st, _, _ = self.req(
            'POST', f'/platform/v2/reviews/subjects/{pid}/manage',
            {'action': 'artifact', 'artifact': 'document', 'revision': info['revision']},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 409)

        # Final review pass -> establish -> publication created & downloadable
        final_rid = info['reviews'][0]['id']
        st, frev, _ = self.req('GET', f'/platform/v2/reviews/{final_rid}', cookie=self.user_cookie)
        st, frev_done, _ = self.req(
            'POST', f'/platform/v2/reviews/{final_rid}',
            {
                'action': 'confirm',
                'revision': frev['revision'],
                'minutes': {'date': '2026-12-11', 'attendees': '终审委', 'body': '同意正式立项', 'outcome': 'pass', 'disposition': 'establish', 'remediation': ''},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)
        self.assertEqual(frev_done['subject']['state'], 'established')

        import sqlite3
        kdb = sqlite3.connect(self.data / 'knowledge.sqlite3')
        try:
            kb_rows = kdb.execute(
                'SELECT space_key,status,source_ref,source_kind FROM kb_documents').fetchall()
        finally:
            kdb.close()
        self.assertEqual(len(kb_rows), 1)
        self.assertEqual(kb_rows[0][0], 'planning')
        self.assertEqual(kb_rows[0][1], 'published')
        self.assertEqual(kb_rows[0][2], pid)
        self.assertEqual(kb_rows[0][3], 'ingest')

        st, handoff, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid}/handoff', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(handoff['available'])
        pkg = handoff['package']
        self.assertEqual(pkg['formNo'], 'FM-RDC094-A/0')
        self.assertEqual(pkg['disposition'], 'establish')
        self.assertEqual(pkg['version'], 'V2.0')
        self.assertEqual(len(pkg['finalHash']), 64)
        self.assertEqual(pkg['source']['outputMode'], 'external')
        self.assertEqual(pkg['header']['project_name'], '新一代智慧无纸化会议系统企划')
        self.assertEqual(pkg['header']['version'], 'V2.0')
        self.assertEqual(handoff['items'], [])
        st, proj_after, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid}', cookie=self.user_cookie)
        self.assertEqual(proj_after['handoff']['packageId'], pkg['id'])
        self.assertEqual(proj_after['handoff']['itemCount'], 0)
        st, managed_after, _ = self.req('GET', '/platform/v2/planning-center/projects?managed=1', cookie=self.user_cookie)
        self.assertEqual(managed_after['items'][0]['handoff']['packageId'], pkg['id'])

        st, pubs, _ = self.req('GET', '/platform/v2/reviews/publications', cookie=self.user_cookie)
        planning_pubs = [p for p in pubs['items'] if p['project'] == pid]
        self.assertEqual(len(planning_pubs), 1)
        st, pub_detail, _ = self.req('GET', f"/platform/v2/reviews/publications/{planning_pubs[0]['id']}", cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(pub_detail['snapshot']['outputMode'], 'external')
        st, pdf_dl, _ = self.req('GET', pub_detail['snapshot']['externalFile']['url'], cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(pdf_dl.startswith(b'%PDF-1.4'))

        # Completed project is read-only, cannot be deleted, CAN be archived/unarchived in planning library
        st, _, _ = self.req(
            'POST', f"/platform/v2/planning-center/projects/{pid}/sections/{sec0['id']}",
            {'revision': updated_sec['revision'], 'contentModel': {'headline': '完成后非法修改'}},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 409)
        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{pid}', cookie=self.user_cookie)
        st, _, _ = self.req(
            'POST', f'/platform/v2/reviews/subjects/{pid}/manage',
            {'action': 'delete', 'revision': info['revision'], 'confirmation': info['flow']['id']},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 409)
        st, info, _ = self.req('POST', f'/platform/v2/reviews/subjects/{pid}/manage', {'action': 'archive', 'revision': info['revision']}, cookie=self.user_cookie)
        self.assertEqual(st, 200)
        st, managed_arch, _ = self.req('GET', '/platform/v2/planning-center/projects?managed=1', cookie=self.user_cookie)
        self.assertEqual(managed_arch['items'][0]['library_archived'], 1)

        # 7) Reopen request -> admin approves -> V3.0, unarchived, editable again
        st, info, _ = self.req('POST', f'/platform/v2/reviews/subjects/{pid}/manage', {'action': 'reopen_request', 'reason': '年度改款升级', 'revision': info['revision']}, cookie=self.user_cookie)
        self.assertEqual(st, 200)
        st, reqs, _ = self.req('GET', '/platform/v2/reviews/requests', cookie=self.admin_cookie)
        self.assertEqual(len(reqs['items']), 1)
        st, _, _ = self.req('POST', f"/platform/v2/reviews/requests/{reqs['items'][0]['id']}", {'decision': 'approved', 'note': '同意重启'}, cookie=self.admin_cookie)
        self.assertEqual(st, 200)
        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{pid}', cookie=self.user_cookie)
        self.assertEqual(info['version'], 'V3.0')
        self.assertEqual(info['state'], 'content')
        self.assertEqual(info['task']['artifact'], 'document')

    def test_permanent_delete_never_published_planning_task(self):
        st, task_info, _ = self.req(
            'POST', '/platform/v2/reviews/tasks',
            {'name': '待删除草稿企划', 'kind': 'planning', 'type': 'single', 'templateId': 'blank'},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        pid = task_info['project']
        # Upload a media asset to verify disk cleanup
        png_1x1 = (
            b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89'
            b'\x00\x00\x00\nIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82'
        )
        st, _, _ = self.req(
            'POST', f'/platform/v2/planning-center/projects/{pid}/media',
            raw_bytes=png_1x1,
            extra_headers={'Content-Type': 'application/octet-stream', 'X-Filename': 'dot.png'},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201)
        media_dir = self.data / 'planning-center-assets' / 'project-media' / pid
        self.assertTrue(media_dir.exists())

        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{pid}', cookie=self.user_cookie)
        st, deleted, _ = self.req(
            'POST', f'/platform/v2/reviews/subjects/{pid}/manage',
            {'action': 'delete', 'revision': info['revision'], 'confirmation': info['flow']['id']},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)
        self.assertTrue(deleted['deleted'])
        self.assertTrue(deleted['recycled'])
        self.assertTrue(media_dir.exists())  # Seven-day recovery retains the original bytes.
        st, _, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid}', cookie=self.user_cookie)
        self.assertEqual(st, 404)


if __name__ == '__main__':
    unittest.main()
