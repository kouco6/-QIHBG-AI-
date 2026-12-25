"""Tests for planning final handoff (QIHBG package + PND pull/receipt contract)."""
import http.client
import json
import os
import secrets
import sqlite3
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
import planning_handoff as ph  # noqa: E402


TABLE_HEADERS = [
    '产品名称', '需求分类', '模块', '功能/参数', '需求描述',
    '优先级', '备注', '关联需求海洋', '关联维度', '偏离',
]
TABLE_ROWS = [
    ['教育一体机 E7', '产品需求', '显示', '4K 护眼屏', '支持 4K 护眼显示与低蓝光', 'A', '核心卖点', 'HY-2031', '产品线齐全', '否'],
    ['教育一体机 E7', '产品需求', '成本', 'BOM', '整机售价 12999 元，显著优势，毛利率 35%', 'B', '成本 12999 元', 'HY-2032', '成本优势（市售价）', '是'],
    ['教育一体机 E7', '产品需求', 'AI', '智能体', '单一智能体', 'C', '', '', 'AI 智慧力', '否'],
]


def make_snapshot(headers=None, rows=None, *, name='教育一体机 E7 产品企划'):
    table = {'headers': headers or [], 'rows': rows or []}
    return {
        'kind': 'planning_center',
        'outputMode': 'document',
        'name': name,
        'sections': [
            {'title': '项目企划验收功能确认表', 'table': table, 'contentModel': {'headline': '核心需求'}},
        ],
    }


class HandoffExtractionTests(unittest.TestCase):
    def test_confirmation_table_extraction_cost_redaction_and_deviation(self):
        items, info = ph._extract_items(make_snapshot(TABLE_HEADERS, TABLE_ROWS))
        self.assertEqual(info['matchedTables'], 1)
        self.assertEqual(len(items), 3)
        self.assertEqual(items[0]['priority'], 'A')
        self.assertEqual(items[0]['requirement_sea'], 'HY-2031')
        self.assertEqual(items[0]['dimensionId'], 'DIM-01')
        self.assertEqual(items[0]['dimensionName'], '产品线齐全')
        self.assertFalse(items[0]['deviated'])
        cost = items[1]
        self.assertEqual(cost['priority'], 'B')
        self.assertEqual(cost['dimensionId'], 'DIM-08')
        self.assertEqual(cost['dimensionName'], '成本优势（市售价）')
        self.assertEqual(cost['costBand'], '显著优势')
        self.assertTrue(cost['deviated'])
        combined = cost['description'] + cost['remark']
        self.assertNotIn('12999', combined)
        self.assertNotIn('35%', combined)
        self.assertIn('显著优势', combined)
        self.assertEqual(items[2]['dimensionId'], 'DIM-07')
        self.assertTrue(items[2]['requirement_sea'].startswith('HY-'))
        dev = ph.compute_deviation([{'priority': i['priority'], 'deviated': i['deviated']} for i in items])
        self.assertFalse(dev['passed'])
        self.assertAlmostEqual(dev['overall'], 0.2)
        self.assertAlmostEqual(dev['rates']['B'], 1.0)

    def test_header_extraction_and_external_empty_warning(self):
        rows = [
            ['项目名称', '所属部门', '版本', '验收日期', '企划人员', '项目经理'],
            ['教育一体机 E7 产品企划', '智教1部', 'V1.2', '2027-03-30', '张三', '李四'],
        ]
        header = ph._header_from_snapshot(make_snapshot([], rows))
        self.assertEqual(header['project_name'], '教育一体机 E7 产品企划')
        self.assertEqual(header['department'], '智教1部')
        self.assertEqual(header['project_manager'], '李四')
        empty, info = ph._extract_items({'kind': 'planning_center', 'outputMode': 'external', 'name': '外部终版', 'sections': []})
        self.assertEqual(empty, [])
        self.assertEqual(info['matchedTables'], 0)
        self.assertTrue(info['warnings'])

    def test_enqueue_idempotent_and_non_planning_skipped(self):
        with tempfile.TemporaryDirectory(prefix='v2-handoff-unit-') as tmp:
            db = sqlite3.connect(Path(tmp) / 'research.sqlite3')
            db.row_factory = sqlite3.Row
            db.execute('CREATE TABLE wf_materials(id TEXT PRIMARY KEY, project TEXT, content, created TEXT)')
            db.execute('CREATE TABLE wf_flows(id TEXT PRIMARY KEY, name TEXT, type TEXT)')
            db.execute('CREATE TABLE wf_publications(id TEXT PRIMARY KEY, project TEXT, major INTEGER, minor INTEGER, round INTEGER, review TEXT, material TEXT, artifact TEXT, created TEXT)')
            db.execute('CREATE TABLE wf_reviews(id TEXT PRIMARY KEY, project TEXT, minutes TEXT, submitted TEXT, created TEXT)')
            snap = make_snapshot(TABLE_HEADERS, TABLE_ROWS)
            now = '2026-12-25T00:00:00Z'
            db.execute('INSERT INTO wf_flows VALUES(?,?,?)', ('flow1', '教育一体机 E7 产品企划', 'single'))
            db.execute('INSERT INTO wf_materials VALUES(?,?,?,?)', ('mat1', 'p1', json.dumps(snap, ensure_ascii=False), now))
            db.execute('INSERT INTO wf_publications VALUES(?,?,?,?,?,?,?,?,?)', ('pub1', 'p1', 1, 2, 1, 'rev1', 'mat1', 'document', now))
            db.execute('INSERT INTO wf_reviews VALUES(?,?,?,?,?)', ('rev1', 'p1', json.dumps({'date': '2026-12-25'}), now, now))
            subject = {
                'project': 'p1', 'flow': 'flow1', 'owner': 'u1', 'kind': 'planning',
                'unified': True, 'engine': 'planning_center', 'major': 1, 'minor': 2,
            }
            first = ph.enqueue_handoff(db, subject, 'rev1', 'mat1', 'document', '张三', '2026-12-25')
            second = ph.enqueue_handoff(db, subject, 'rev1', 'mat1', 'document', '张三', '2026-12-25')
            self.assertFalse(first['existing'])
            self.assertEqual(first['items'], 3)
            self.assertTrue(second['existing'])
            self.assertEqual(second['id'], first['id'])
            self.assertEqual(db.execute('SELECT count(*) FROM planning_handoffs').fetchone()[0], 1)
            self.assertEqual(db.execute('SELECT count(*) FROM planning_handoff_items').fetchone()[0], 3)
            row = db.execute('SELECT * FROM planning_handoff_items ORDER BY seq').fetchone()
            payload = json.loads(row['payload_json'])
            self.assertEqual(payload['requirement_sea'], 'HY-2031')
            self.assertIsNone(ph.enqueue_handoff(db, {**subject, 'engine': 'legacy'}, 'rev1', 'mat1'))
            self.assertIsNone(ph.enqueue_handoff(db, {**subject, 'unified': False}, 'rev1', 'mat1'))
            db.close()


class PlanningHandoffHttpTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='v2-handoff-test-')
        self.data = Path(self.tmp.name)
        self.identity = Identity(self.data / 'identity.sqlite3')
        initial = secrets.token_urlsafe(20)
        password = secrets.token_urlsafe(20)
        salt = secrets.token_hex(16)
        self.identity.bootstrap('ho-admin', '流程管理员', salt, self.identity.password_hash(initial, salt), 'v2-admin')
        tok, _ = self.identity.login('ho-admin', initial, False)
        self.identity.change_password(tok, initial, password)
        admin_tok, _ = self.identity.login('ho-admin', password, False)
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
                'login': 'ho-planner',
                'name': '企划测试员',
                'password': 'HoPlanner#20261225',
                'role': 'user',
                'tags': ['企划'],
            },
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 201)
        u_tok, _ = self.identity.login('ho-planner', 'HoPlanner#20261225', False)
        self.identity.change_password(u_tok, 'HoPlanner#20261225', 'HoPlannerNew#20261225')
        u_tok2, _ = self.identity.login('ho-planner', 'HoPlannerNew#20261225', False)
        self.user_cookie = 'bg_platform_session=' + u_tok2
        self._old_token = os.environ.get('QIHBG_PND_TOKEN')
        os.environ['QIHBG_PND_TOKEN'] = 'pnd-test-token'
        self.pnd_headers = {'X-PND-Token': 'pnd-test-token', 'X-PND-Actor': 'pnd-integration-test'}

    def tearDown(self):
        if self._old_token is None:
            os.environ.pop('QIHBG_PND_TOKEN', None)
        else:
            os.environ['QIHBG_PND_TOKEN'] = self._old_token
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def req(self, method, path, body=None, cookie=None, extra_headers=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=20)
        headers = {'Host': f'127.0.0.1:{self.port}'}
        if method not in ('GET', 'HEAD'):
            headers['Origin'] = f'http://127.0.0.1:{self.port}'
        if cookie:
            headers['Cookie'] = cookie
        if extra_headers:
            headers.update(extra_headers)
        payload = None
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

    def _make_project(self, name, disposition='establish'):
        st, task, _ = self.req(
            'POST', '/platform/v2/reviews/tasks',
            {'name': name, 'kind': 'planning', 'type': 'single', 'templateId': 'compact-single'},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 201, task)
        pid = task['project']
        st, proj, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid}', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        sec = proj['sections'][0]
        st, _, _ = self.req(
            'POST', f'/platform/v2/planning-center/projects/{pid}/sections/{sec["id"]}',
            {
                'revision': sec['revision'],
                'editorMode': 'table',
                'table': {'headers': TABLE_HEADERS, 'rows': TABLE_ROWS},
                'contentModel': {'headline': f'{name} 核心需求'},
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)
        st, proj, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid}', cookie=self.user_cookie)
        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{pid}', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        st, rev, _ = self.req(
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
        self.assertEqual(st, 201, rev)
        st, _, _ = self.req(
            'POST', f'/platform/v2/reviews/{rev["id"]}',
            {
                'action': 'confirm',
                'revision': rev['revision'],
                'minutes': {
                    'date': '2026-12-25', 'attendees': '内部组', 'body': '内审通过',
                    'outcome': 'pass', 'disposition': 'final', 'remediation': '',
                },
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200)
        st, info, _ = self.req('GET', f'/platform/v2/reviews/subjects/{pid}', cookie=self.user_cookie)
        final_rid = info['reviews'][0]['id']
        st, frev, _ = self.req('GET', f'/platform/v2/reviews/{final_rid}', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        st, frev_done, _ = self.req(
            'POST', f'/platform/v2/reviews/{final_rid}',
            {
                'action': 'confirm',
                'revision': frev['revision'],
                'minutes': {
                    'date': '2026-12-25', 'attendees': '终审委', 'body': '终审通过',
                    'outcome': 'pass', 'disposition': disposition, 'remediation': '',
                },
            },
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200, frev_done)
        return pid, frev_done

    def test_establish_handoff_workbench_and_pnd_receipts(self):
        pid, done = self._make_project('教育一体机 E7 产品企划', 'establish')
        self.assertEqual(done['subject']['state'], 'established')

        # Workbench view: extracted confirmation table + cost redaction + deviation
        st, view, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid}/handoff', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(view['available'])
        pkg = view['package']
        self.assertEqual(pkg['formNo'], 'FM-RDC094-A/0')
        self.assertEqual(pkg['dispositionLabel'], '正式立项')
        self.assertEqual(pkg['header']['project_name'], '教育一体机 E7 产品企划')
        self.assertEqual(pkg['header']['version'], 'V1.0')
        self.assertEqual(pkg['header']['acceptance_date'], '2026-12-25')
        self.assertEqual(pkg['header']['planner'], '企划测试员')
        self.assertAlmostEqual(pkg['deviation']['overall'], 0.2)
        self.assertFalse(pkg['deviation']['passed'])
        self.assertEqual(pkg['status'], 'pending')
        self.assertEqual(pkg['statusLabel'], '待承接')
        self.assertEqual(pkg['counts']['pending'], 3)
        self.assertEqual(pkg['source']['outputMode'], 'document')
        self.assertEqual(len(pkg['finalHash']), 64)
        self.assertTrue(pkg['reviewNo'].startswith('AP-20261225-'))
        items = view['items']
        self.assertEqual(len(items), 3)
        self.assertEqual(items[1]['costBand'], '显著优势')
        self.assertNotIn('12999', items[1]['description'] + items[1]['remark'])
        item1, item2, item3 = items

        # Project detail + managed list carry handoff summary
        st, proj, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid}', cookie=self.user_cookie)
        self.assertEqual(proj['handoff']['pendingCount'], 3)
        st, managed, _ = self.req('GET', '/platform/v2/planning-center/projects?managed=1', cookie=self.user_cookie)
        self.assertEqual(managed['items'][0]['handoff']['packageId'], pkg['id'])

        # PND auth: no token -> 401, wrong token -> 401, valid token without cookie -> 200
        st, _, _ = self.req('GET', '/platform/v2/planning-center/pnd/handoffs')
        self.assertEqual(st, 401)
        st, _, _ = self.req('GET', '/platform/v2/planning-center/pnd/handoffs', extra_headers={'X-PND-Token': 'wrong'})
        self.assertEqual(st, 401)
        st, _, _ = self.req(
            'POST', f'/platform/v2/planning-center/pnd/handoffs/{pkg["id"]}/receipts',
            {'itemId': item1['id'], 'action': 'accept', 'pndRequirementId': 'PND-R-1', 'receiver': '王五'},
        )
        self.assertEqual(st, 401)
        st, pulled, _ = self.req('GET', '/platform/v2/planning-center/pnd/handoffs?status=pending', extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual(pulled['total'], 1)
        self.assertEqual(pulled['packages'][0]['packageId'], pkg['id'])
        self.assertEqual(len(pulled['packages'][0]['items']), 3)
        self.assertNotIn('12999', json.dumps(pulled, ensure_ascii=False))

        receipts_url = f'/platform/v2/planning-center/pnd/handoffs/{pkg["id"]}/receipts'
        # Accept item1, idempotent replay, then conflict on overwrite
        accept = {'itemId': item1['id'], 'action': 'accept', 'pndRequirementId': 'PND-R-2031', 'receiver': '王五'}
        st, r1, _ = self.req('POST', receipts_url, accept, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual(r1['items'][0]['status'], 'accepted')
        self.assertEqual(r1['items'][0]['pndRequirementId'], 'PND-R-2031')
        self.assertEqual(len(r1['receipts']), 1)
        st, r2, _ = self.req('POST', receipts_url, accept, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual(len(r2['receipts']), 1)
        st, _, _ = self.req('POST', receipts_url, {**accept, 'pndRequirementId': 'PND-R-OTHER'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 409)
        st, _, _ = self.req('POST', receipts_url, {'itemId': item1['id'], 'action': 'reject', 'reason': '不接收'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 409)

        # Reject item2 requires reason; idempotent same reason; different reason conflicts
        st, _, _ = self.req('POST', receipts_url, {'itemId': item2['id'], 'action': 'reject'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 422)
        st, r3, _ = self.req('POST', receipts_url, {'itemId': item2['id'], 'action': 'reject', 'reason': '成本等级需重新评估', 'receiver': '王五'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual(r3['items'][1]['status'], 'rejected')
        self.assertEqual(r3['items'][1]['rejectReason'], '成本等级需重新评估')
        receipts_after_reject = len(r3['receipts'])
        st, r4, _ = self.req('POST', receipts_url, {'itemId': item2['id'], 'action': 'reject', 'reason': '成本等级需重新评估'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual(len(r4['receipts']), receipts_after_reject)
        st, _, _ = self.req('POST', receipts_url, {'itemId': item2['id'], 'action': 'reject', 'reason': '另一个原因'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 409)

        # Progress on accepted item1: splitting -> done, replay idempotent, no rollback
        st, r5, _ = self.req('POST', receipts_url, {'itemId': item1['id'], 'action': 'progress', 'status': 'splitting', 'splitProgress': '2/5'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual(r5['items'][0]['status'], 'splitting')
        self.assertEqual(r5['items'][0]['splitProgress'], '2/5')
        n_receipts = len(r5['receipts'])
        st, r6, _ = self.req('POST', receipts_url, {'itemId': item1['id'], 'action': 'progress', 'status': 'splitting', 'splitProgress': '2/5'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual(len(r6['receipts']), n_receipts)
        st, r7, _ = self.req('POST', receipts_url, {'itemId': item1['id'], 'action': 'progress', 'status': 'done', 'splitProgress': '5/5'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual(r7['items'][0]['status'], 'done')
        st, _, _ = self.req('POST', receipts_url, {'itemId': item1['id'], 'action': 'progress', 'status': 'splitting', 'splitProgress': '3/5'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 409)

        # PND pull: pending only -> item3; all -> item2 rejected + item3 pending (accepted hidden)
        st, pulled_pending, _ = self.req('GET', '/platform/v2/planning-center/pnd/handoffs?status=pending', extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual([i['id'] for i in pulled_pending['packages'][0]['items']], [item3['id']])
        st, pulled_all, _ = self.req('GET', '/platform/v2/planning-center/pnd/handoffs?status=all', extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual({i['id'] for i in pulled_all['packages'][0]['items']}, {item2['id'], item3['id']})

        # Workbench save: edit header + rejected item (resets to pending/version+1), add new item
        base_url = f'/platform/v2/planning-center/projects/{pid}/handoff'
        st, view, _ = self.req('GET', base_url, cookie=self.user_cookie)
        view_items = view['items']
        edited_item2 = dict(next(i for i in view_items if i['id'] == item2['id']))
        edited_item2['remark'] = '成本等级复核后补充'
        edited_item2['requirement_sea'] = 'HY-2032'
        new_item = {
            'product_name': '教育一体机 E7', 'requirement_category': '产品需求', 'module': '音频',
            'function_param': '8 阵列麦克风', 'description': '支持 8 米拾音', 'priority': 'B',
            'remark': '', 'requirement_sea': '', 'dimensionId': '', 'deviated': False, 'costBand': '',
        }
        payload_items = []
        for i in view_items:
            entry = {
                'id': i['id'], 'product_name': i['product_name'], 'requirement_category': i['requirement_category'],
                'module': i['module'], 'function_param': i['function_param'], 'description': i['description'],
                'priority': i['priority'], 'remark': i['remark'], 'requirement_sea': i['requirement_sea'],
                'dimensionId': i['dimensionId'], 'deviated': i['deviated'], 'costBand': i['costBand'],
            }
            if i['id'] == item2['id']:
                entry['remark'] = edited_item2['remark']
            payload_items.append(entry)
        payload_items.append(new_item)
        st, saved, _ = self.req(
            'POST', base_url + '/save',
            {'header': {'department': '智教1部', 'project_manager': '项目经理 A'}, 'items': payload_items},
            cookie=self.user_cookie,
        )
        self.assertEqual(st, 200, saved)
        self.assertEqual(saved['package']['header']['department'], '智教1部')
        self.assertEqual(saved['package']['header']['project_manager'], '项目经理 A')
        saved_by_id = {i['id']: i for i in saved['items']}
        self.assertEqual(saved_by_id[item1['id']]['status'], 'done')
        self.assertEqual(saved_by_id[item2['id']]['status'], 'pending')
        self.assertEqual(saved_by_id[item2['id']]['version'], 2)
        self.assertEqual(saved_by_id[item2['id']]['rejectReason'], '')
        self.assertEqual(saved_by_id[item3['id']]['status'], 'pending')
        self.assertEqual(len(saved['items']), 4)
        added = [i for i in saved['items'] if i['id'] not in {item1['id'], item2['id'], item3['id']}][0]
        self.assertEqual(added['description'], '支持 8 米拾音')
        self.assertTrue(added['requirement_sea'].startswith('HY-'))
        self.assertEqual(added['status'], 'pending')

        # Locked item cannot be modified or removed; validation errors -> 422
        locked_edit = [
            {
                'id': i['id'], 'product_name': i['product_name'], 'requirement_category': i['requirement_category'],
                'module': i['module'], 'function_param': i['function_param'], 'description': i['description'],
                'priority': i['priority'], 'remark': i['remark'], 'requirement_sea': i['requirement_sea'],
                'dimensionId': i['dimensionId'], 'deviated': i['deviated'], 'costBand': i['costBand'],
            }
            for i in saved['items']
        ]
        for entry in locked_edit:
            if entry['id'] == item1['id']:
                entry['description'] = '试图覆盖已承接项'
        st, _, _ = self.req('POST', base_url + '/save', {'header': {}, 'items': locked_edit}, cookie=self.user_cookie)
        self.assertEqual(st, 409)
        without_locked = [e for e in locked_edit if e['id'] != item1['id']]
        st, _, _ = self.req('POST', base_url + '/save', {'header': {}, 'items': without_locked}, cookie=self.user_cookie)
        self.assertEqual(st, 409)
        bad_items = [{**locked_edit[2], 'priority': 'D'}]
        st, _, _ = self.req('POST', base_url + '/save', {'header': {}, 'items': bad_items}, cookie=self.user_cookie)
        self.assertEqual(st, 422)

        # Repush only pending items; counts increment, locked item push_count untouched
        st, view, _ = self.req('GET', base_url, cookie=self.user_cookie)
        st, repushed, _ = self.req('POST', base_url + '/repush', {}, cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(repushed['package']['dispatchCount'], view['package']['dispatchCount'] + 1)
        by_id = {i['id']: i for i in repushed['items']}
        self.assertEqual(by_id[item1['id']]['pushCount'], view['items'][0]['pushCount'])
        self.assertGreater(by_id[item2['id']]['pushCount'], 0)
        self.assertGreater(by_id[item3['id']]['pushCount'], 0)

        # No-token project API still blocked for anonymous user
        st, _, _ = self.req('GET', base_url)
        self.assertEqual(st, 401)

        # Disposition=end never creates a handoff package
        pid2, done2 = self._make_project('教育一体机 E8 产品企划', 'end')
        self.assertEqual(done2['subject']['state'], 'ended')
        st, view2, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid2}/handoff', cookie=self.user_cookie)
        self.assertEqual(st, 200)
        self.assertFalse(view2['available'])
        self.assertIn('任务结束', view2['reason'])
        st, proj2, _ = self.req('GET', f'/platform/v2/planning-center/projects/{pid2}', cookie=self.user_cookie)
        self.assertIsNone(proj2.get('handoff'))
        st, pulled2, _ = self.req('GET', '/platform/v2/planning-center/pnd/handoffs?status=pending', extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual([p['project'] for p in pulled2['packages']], [pid])


if __name__ == '__main__':
    unittest.main()
