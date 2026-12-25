"""Tests for read-only competitiveness ledger -> knowledge base product profiles."""
import http.client
import json
import os
import re
import secrets
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'backend'))

from competitiveness import CompetitivenessStore  # noqa: E402
from http_server import Server  # noqa: E402
from identity import Identity  # noqa: E402
import knowledge_ai as kai  # noqa: E402
from knowledge import KnowledgeStore  # noqa: E402
from knowledge_ledger import render_profile  # noqa: E402


class KnowledgeLedgerHttpTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='v2-kb-ledger-test-')
        self.data = Path(self.tmp.name)
        self.identity = Identity(self.data / 'identity.sqlite3')
        initial = secrets.token_urlsafe(20)
        password = secrets.token_urlsafe(20)
        salt = secrets.token_hex(16)
        self.identity.bootstrap('kb-ledger-admin', '台账管理员', salt,
                                self.identity.password_hash(initial, salt), 'v2-admin')
        tok, _ = self.identity.login('kb-ledger-admin', initial, False)
        self.identity.change_password(tok, initial, password)
        admin_tok, _ = self.identity.login('kb-ledger-admin', password, False)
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

        self.planner_cookie = self._make_account('kb-ledger-planner', '企划测试员', ['企划'])
        self.operator_cookie = self._make_account('kb-ledger-operator', '运营测试员', ['体验'])

        self._old_token = os.environ.get('QIHBG_PND_TOKEN')
        os.environ['QIHBG_PND_TOKEN'] = 'kb-ledger-pnd-token'
        self.pnd_headers = {'X-PND-Token': 'kb-ledger-pnd-token', 'X-PND-Actor': 'pnd-kb-ledger-test'}

    def tearDown(self):
        if self._old_token is None:
            os.environ.pop('QIHBG_PND_TOKEN', None)
        else:
            os.environ['QIHBG_PND_TOKEN'] = self._old_token
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def _make_account(self, login, name, tags):
        initial = 'Init#20261225'
        final = 'Final#20261225'
        st, _, _ = self.req(
            'POST', '/platform/accounts',
            {'login': login, 'name': name, 'password': initial, 'role': 'user', 'tags': tags},
            cookie=self.admin_cookie,
        )
        self.assertEqual(st, 201)
        tok, _ = self.identity.login(login, initial, False)
        self.identity.change_password(tok, initial, final)
        new_tok, _ = self.identity.login(login, final, False)
        return 'bg_platform_session=' + new_tok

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
            headers.setdefault('Content-Type', 'application/json')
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

    def _token_of(self, cookie):
        return cookie.split('=', 1)[1]

    def _create_product(self, cookie=None, **overrides):
        body = {
            'name': '教育一体机 E7', 'model': 'E7-PRO', 'productLine': '智慧教育',
            'version': 'V1.0', 'baselineSource': '2027 春季企划基线',
        }
        body.update(overrides)
        st, data, _ = self.req('POST', '/platform/v2/competitiveness/products', body,
                               cookie=cookie or self.planner_cookie)
        self.assertEqual(st, 201, data)
        return data

    def _baseline(self, product_id, version_id, dimensions, cookie=None, source=None):
        body = {'dimensions': dimensions}
        if source is not None:
            body['baselineSource'] = source
        st, data, _ = self.req(
            'PUT', f'/platform/v2/competitiveness/products/{product_id}/versions/{version_id}/baseline',
            body, cookie=cookie or self.planner_cookie,
        )
        return st, data

    def _feedback(self, product_id, version_id, dimension_id, content, kind='customer',
                  suggested='', cookie=None):
        st, data, _ = self.req(
            'POST', f'/platform/v2/competitiveness/products/{product_id}/feedbacks',
            {'versionId': version_id, 'dimensionId': dimension_id, 'kind': kind,
             'content': content, 'suggestedRating': suggested},
            cookie=cookie or self.planner_cookie,
        )
        return st, data

    def _review(self, feedback_id, decision, reason, cookie=None):
        return self.req(
            'POST', f'/platform/v2/competitiveness/feedbacks/{feedback_id}/review',
            {'decision': decision, 'reason': reason}, cookie=cookie or self.planner_cookie,
        )

    def _ledger_audit_count(self):
        st, data, _ = self.req('GET', '/platform/v2/competitiveness/audit?limit=200',
                               cookie=self.planner_cookie)
        self.assertEqual(st, 200, data)
        return len(data['items'])

    def _sync(self, cookie=None):
        return self.req('POST', '/platform/knowledge/competitiveness/sync', {},
                        cookie=cookie or self.planner_cookie)

    def test_sync_permissions_empty_ledger_and_empty_profile(self):
        st, _, _ = self.req('GET', '/platform/knowledge/meta')
        self.assertEqual(st, 401)
        st, data, _ = self.req('POST', '/platform/knowledge/competitiveness/sync', {})
        self.assertEqual(st, 401)

        st, op_meta, _ = self.req('GET', '/platform/knowledge/meta', cookie=self.operator_cookie)
        self.assertEqual(st, 200)
        self.assertFalse(op_meta['canSyncLedger'])
        st, planner_meta, _ = self.req('GET', '/platform/knowledge/meta', cookie=self.planner_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(planner_meta['canSyncLedger'])
        st, admin_meta, _ = self.req('GET', '/platform/knowledge/meta', cookie=self.admin_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(admin_meta['isAdmin'])
        self.assertTrue(admin_meta['canSyncLedger'])

        st, data, _ = self._sync(self.operator_cookie)
        self.assertEqual(st, 403, data)
        self.assertIn('仅企划人员或管理员可同步产品竞争力档案', data['message'])

        before_audit = self._ledger_audit_count()
        st, synced, _ = self._sync()
        self.assertEqual(st, 200, synced)
        self.assertEqual(synced['summary'], {'total': 0, 'created': 0, 'updated': 0, 'unchanged': 0})
        self.assertEqual(synced['items'], [])
        self.assertEqual(self._ledger_audit_count(), before_audit)

        detail = self._create_product()
        profiles = CompetitivenessStore(self.data).export_profiles()
        self.assertEqual(len(profiles), 1)
        self.assertEqual(profiles[0]['product']['id'], detail['product']['id'])
        title, content, snapshot = render_profile(profiles[0])
        self.assertEqual(title, '产品竞争力档案 · 教育一体机 E7 E7-PRO')
        self.assertIn('综合评级：暂无已评定维度', content)
        self.assertIn('- 暂无企划目标基线。', content)
        self.assertIn('- 暂无 PND 同步的设计实现或发布实际评级。', content)
        self.assertIn('- 暂无运营反馈。', content)
        self.assertEqual(snapshot['costPolicy'], 'band-only')
        self.assertIsNone(snapshot['version']['score'])

    def test_sync_creates_readonly_profile_consumed_by_ai(self):
        detail = self._create_product()
        product_id = detail['product']['id']
        version_id = detail['version']['id']
        st, saved = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-01', 'rating': 'A', 'benchmark': '行业头部 X 系列',
             'rationale': '产品体系完善', 'priority': 'A'},
            {'dimensionId': 'DIM-05', 'rating': 'B', 'rationale': '智能功能覆盖基础场景', 'priority': 'B'},
            {'dimensionId': 'DIM-08', 'rating': 'A',
             'rationale': '市售价具备规模化优势，综合性价比领先', 'priority': 'A'},
        ])
        self.assertEqual(st, 200, saved)

        pnd_base = {'product': {'name': '教育一体机 E7', 'model': 'E7-PRO', 'version': 'V1.0'}}
        st, synced, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', {
            **pnd_base, 'stage': 'design', 'items': [
                {'dimensionId': 'DIM-01', 'rating': 'A', 'note': '设计实现补齐高端产品线'},
                {'dimensionId': 'DIM-08', 'rating': 'B', 'note': '市售价保持一档优势'},
            ],
        }, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, synced)
        st, synced, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', {
            **pnd_base, 'stage': 'release', 'items': [
                {'dimensionId': 'DIM-01', 'rating': 'B', 'note': '量产覆盖主流型号'},
            ],
        }, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, synced)

        st, fb_now = self._feedback(product_id, version_id, 'DIM-05',
                                       '课堂互动缺少智能批改能力', suggested='A')
        self.assertEqual(st, 201, fb_now)
        st, fb_pool = self._feedback(product_id, version_id, 'DIM-07',
                                        '竞品已上多智能体联动方案', kind='competitor', suggested='B')
        self.assertEqual(st, 201, fb_pool)
        st, fb_cost = self._feedback(product_id, version_id, 'DIM-08',
                                        '友商集中降价，我方市售价优势缩小', suggested='C')
        self.assertEqual(st, 201, fb_cost)
        st, fb_pending = self._feedback(product_id, version_id, 'DIM-12',
                                           '客户反馈首次配置流程偏长', kind='sales')
        self.assertEqual(st, 201, fb_pending)
        st, reviewed, _ = self._review(fb_now['id'], 'adopt_now', '纳入下个企划版本')
        self.assertEqual(st, 200, reviewed)
        st, reviewed, _ = self._review(fb_pool['id'], 'adopt_pool', '择机升级 AI 能力')
        self.assertEqual(st, 200, reviewed)
        st, reviewed, _ = self._review(fb_cost['id'], 'defer', '先观察一个季度')
        self.assertEqual(st, 200, reviewed)

        product_before = self.req('GET', f'/platform/v2/competitiveness/products/{product_id}',
                                  cookie=self.operator_cookie)
        audit_before = self._ledger_audit_count()

        st, result, _ = self._sync()
        self.assertEqual(st, 200, result)
        self.assertEqual(result['summary'], {'total': 1, 'created': 1, 'updated': 0, 'unchanged': 0})
        item = result['items'][0]
        self.assertEqual(item['status'], 'created')
        self.assertEqual(item['kbVersion'], 1)
        self.assertEqual(item['productId'], product_id)
        self.assertEqual(item['productName'], '教育一体机 E7')
        self.assertEqual(item['productModel'], 'E7-PRO')
        self.assertEqual(item['sourceVersion'], 'V1.0')
        doc_id = item['documentId']

        st, listing, _ = self.req('GET', '/platform/knowledge/documents?space=product',
                                  cookie=self.operator_cookie)
        self.assertEqual(st, 200, listing)
        self.assertEqual(listing['total'], 1)
        card = listing['items'][0]
        self.assertEqual(card['id'], doc_id)
        self.assertEqual(card['title'], '产品竞争力档案 · 教育一体机 E7 E7-PRO')
        self.assertEqual(card['docType'], 'product_profile')
        self.assertEqual(card['status'], 'published')
        self.assertEqual(card['sourceKind'], 'ledger')
        self.assertEqual(card['sourceSystem'], 'competitiveness')
        self.assertEqual(card['sourceRef'], product_id)
        self.assertEqual(card['sourceVersion'], 'V1.0')
        self.assertEqual(card['currentVersion'], 1)
        self.assertEqual(card['createdBy'], 'system:ledger-sync')

        st, doc, _ = self.req('GET', f'/platform/knowledge/documents/{doc_id}',
                              cookie=self.operator_cookie)
        self.assertEqual(st, 200, doc)
        self.assertEqual(doc['status'], 'published')
        self.assertEqual(doc['contentFormat'], 'markdown')
        self.assertEqual(doc['approvalRef'], '')
        self.assertEqual(doc['approvedBy'], '')
        content = doc['content']
        self.assertTrue(content.startswith('# 产品竞争力档案 · 教育一体机 E7 E7-PRO\n'))
        self.assertIn('只读同步生成', content)
        self.assertIn('知识库不反向修改台账', content)
        self.assertIn('成本优势仅呈现市售价等级（显著优势 / 优势 / 持平 / 劣势）与定性依据，不含任何具体数值。', content)
        self.assertIn('综合评级：80.0 分 · B 级（已评 3/12 个维度', content)
        self.assertIn('| 目标基线（企划） | 93.3 分 · A 级（已评 3/12） |', content)
        self.assertIn('| 设计实现（PND） | 90.0 分 · A 级（已评 2/12） |', content)
        self.assertIn('| 发布实际（PND） | 80.0 分 · B 级（已评 1/12） |', content)
        self.assertIn('| 当前评级（生效：发布实际 → 设计实现 → 目标基线） | 80.0 分 · B 级（已评 3/12） |', content)
        self.assertIn('| 产品线齐全（DIM-01） | A 级 | A 级 | B 级 | B 级 | 发布实际 |', content)
        self.assertIn('| 成本优势（市售价）（DIM-08） | A 级（显著优势） | B 级（优势） | 未评定 | B 级（优势） | 设计实现 |', content)
        self.assertIn('目标 A 级（显著优势）；优先级 A（基本功能）；依据：市售价具备规模化优势', content)
        self.assertIn('优先级 A（基本功能）；对标：行业头部 X 系列；依据：产品体系完善', content)
        self.assertIn('设计实现 A 级（说明：设计实现补齐高端产品线）；发布实际 B 级（说明：量产覆盖主流型号）', content)
        self.assertIn('设计实现 B 级（优势）（说明：市售价保持一档优势）', content)
        self.assertIn('研判：立即采纳；理由：纳入下个企划版本；去向：待带入下次企划', content)
        self.assertIn('研判：进入需求池（择机升级）；理由：择机升级 AI 能力；去向：已写入 PND 需求池待排期', content)
        self.assertIn('研判：延后；理由：先观察一个季度', content)
        self.assertIn('状态：待企划研判', content)
        self.assertIn('[客户反馈] 功能强（DIM-05）', content)
        self.assertIn('[竞品变化] AI 智慧力（DIM-07）', content)
        self.assertIn('台账更新时间：', content)
        # Cost guard: band/qualitative text only, never amounts or currency symbols.
        self.assertNotRegex(content, r'[¥￥]')
        self.assertNotRegex(content, r'\d+\s*(?:元|块|折|%)')
        self.assertNotIn('价格', content.replace('市售价', ''))
        self.assertEqual(doc['snapshot']['costPolicy'], 'band-only')
        self.assertEqual(doc['snapshot']['product']['id'], product_id)
        self.assertEqual(doc['snapshot']['version']['version'], 'V1.0')
        self.assertEqual(doc['snapshot']['feedbackCount'], 4)
        self.assertEqual(len(doc['snapshot']['dimensions']), 12)
        self.assertEqual(len(doc['versions']), 1)

        st, old_version, _ = self.req('GET', f'/platform/knowledge/documents/{doc_id}/versions/1',
                                      cookie=self.operator_cookie)
        self.assertEqual(st, 200, old_version)
        self.assertEqual(old_version['content'], content)
        self.assertEqual(old_version['snapshot']['costPolicy'], 'band-only')

        # Syncing reads the ledger only; ledger state and audit trail stay untouched.
        self.assertEqual(self._ledger_audit_count(), audit_before)
        product_after = self.req('GET', f'/platform/v2/competitiveness/products/{product_id}',
                                 cookie=self.operator_cookie)
        self.assertEqual(product_before[1], product_after[1])

        st, again, _ = self._sync()
        self.assertEqual(st, 200, again)
        self.assertEqual(again['summary'], {'total': 1, 'created': 0, 'updated': 0, 'unchanged': 1})
        self.assertEqual(again['items'][0]['status'], 'unchanged')
        self.assertEqual(again['items'][0]['documentId'], doc_id)
        self.assertEqual(again['items'][0]['kbVersion'], 1)
        self.assertEqual(self._ledger_audit_count(), audit_before)
        st, listing2, _ = self.req('GET', '/platform/knowledge/documents?space=product',
                                   cookie=self.operator_cookie)
        self.assertEqual(listing2['total'], 1)

        # Knowledge audit trail records the derived sync with the system actor.
        st, op_audit, _ = self.req('GET', '/platform/knowledge/audit', cookie=self.operator_cookie)
        self.assertEqual(st, 403)
        st, kb_audit, _ = self.req('GET', '/platform/knowledge/audit?limit=50', cookie=self.admin_cookie)
        self.assertEqual(st, 200, kb_audit)
        sync_audits = [a for a in kb_audit['items'] if a['action'] == 'ledger_sync']
        self.assertEqual(len(sync_audits), 1)
        self.assertEqual(sync_audits[0]['actor'], 'system:ledger-sync')
        self.assertEqual(sync_audits[0]['targetType'], 'document')
        self.assertEqual(sync_audits[0]['targetId'], doc_id)
        self.assertEqual(sync_audits[0]['spaceKey'], 'product')
        self.assertEqual(sync_audits[0]['detail']['sourceSystem'], 'competitiveness')
        self.assertEqual(sync_audits[0]['detail']['sourceRef'], product_id)
        self.assertEqual(sync_audits[0]['detail']['sourceVersion'], 'V1.0')
        self.assertEqual(sync_audits[0]['detail']['version'], 1)

        # AI retrieval consumes the derived profile as product archive evidence.
        operator = self.identity.current(self._token_of(self.operator_cookie))
        store = KnowledgeStore(self.data)
        with store.db() as db:
            evidence = kai._retrieve(db, store, operator, '教育一体机 课堂互动 竞争力', [])
        profile_hits = [e for e in evidence if e['docType'] == 'product_profile']
        self.assertEqual(len(profile_hits), 1, evidence)
        hit = profile_hits[0]
        self.assertEqual(hit['documentId'], doc_id)
        self.assertEqual(hit['docTypeLabel'], '产品档案')
        self.assertEqual(hit['spaceKey'], 'product')
        self.assertEqual(hit['sourceKind'], 'ledger')
        self.assertEqual(hit['sourceVersion'], 'V1.0')
        self.assertFalse(hit['restricted'])

    def test_resync_versions_and_archived_guard(self):
        first = self._create_product()
        product_id = first['product']['id']
        version_id = first['version']['id']
        st, saved = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-01', 'rating': 'A', 'rationale': '产品体系完善'},
            {'dimensionId': 'DIM-02', 'rating': 'B', 'rationale': '多行业成熟方案'},
        ])
        self.assertEqual(st, 200, saved)

        st, synced, _ = self._sync()
        self.assertEqual(st, 200, synced)
        self.assertEqual(synced['summary'], {'total': 1, 'created': 1, 'updated': 0, 'unchanged': 0})
        doc_id = synced['items'][0]['documentId']

        st, again, _ = self._sync()
        self.assertEqual(again['summary'], {'total': 1, 'created': 0, 'updated': 0, 'unchanged': 1})
        self.assertEqual(again['items'][0]['kbVersion'], 1)

        st, saved = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-01', 'rating': 'B', 'rationale': '更新后的产品线依据'},
        ])
        self.assertEqual(st, 200, saved)
        st, updated, _ = self._sync()
        self.assertEqual(updated['summary'], {'total': 1, 'created': 0, 'updated': 1, 'unchanged': 0})
        self.assertEqual(updated['items'][0]['documentId'], doc_id)
        self.assertEqual(updated['items'][0]['status'], 'updated')
        self.assertEqual(updated['items'][0]['kbVersion'], 2)

        st, doc, _ = self.req('GET', f'/platform/knowledge/documents/{doc_id}',
                              cookie=self.operator_cookie)
        self.assertEqual(st, 200, doc)
        self.assertEqual(doc['currentVersion'], 2)
        self.assertIn('更新后的产品线依据', doc['content'])
        self.assertEqual(len(doc['versions']), 2)
        st, v1, _ = self.req('GET', f'/platform/knowledge/documents/{doc_id}/versions/1',
                             cookie=self.operator_cookie)
        self.assertEqual(st, 200, v1)
        self.assertIn('产品体系完善', v1['content'])
        self.assertNotIn('更新后的产品线依据', v1['content'])

        st, new_detail, _ = self.req(
            'POST', f'/platform/v2/competitiveness/products/{product_id}/versions',
            {'version': 'V2.0', 'baselineSource': 'V1 复盘后基线'}, cookie=self.planner_cookie,
        )
        self.assertEqual(st, 201, new_detail)
        st, updated, _ = self._sync()
        self.assertEqual(updated['summary'], {'total': 1, 'created': 0, 'updated': 1, 'unchanged': 0})
        self.assertEqual(updated['items'][0]['documentId'], doc_id)
        self.assertEqual(updated['items'][0]['sourceVersion'], 'V2.0')
        self.assertEqual(updated['items'][0]['kbVersion'], 3)
        st, doc, _ = self.req('GET', f'/platform/knowledge/documents/{doc_id}',
                              cookie=self.operator_cookie)
        self.assertEqual(doc['sourceVersion'], 'V2.0')
        self.assertEqual(doc['currentVersion'], 3)
        self.assertIn('- 当前版本：V2.0', doc['content'])
        self.assertIn('- 基线依据：V1 复盘后基线', doc['content'])
        st, listing, _ = self.req('GET', '/platform/knowledge/documents?space=product',
                                  cookie=self.operator_cookie)
        self.assertEqual(listing['total'], 1)

        other = self._create_product(name='智慧黑板 B5', model='B5-2027', productLine='智慧课堂')
        st, synced, _ = self._sync()
        self.assertEqual(synced['summary'], {'total': 2, 'created': 1, 'updated': 0, 'unchanged': 1})
        st, listing, _ = self.req('GET', '/platform/knowledge/documents?space=product',
                                  cookie=self.operator_cookie)
        self.assertEqual(listing['total'], 2)
        refs = sorted(card['sourceRef'] for card in listing['items'])
        self.assertEqual(refs, sorted([product_id, other['product']['id']]))

        st, data, _ = self.req('POST', f'/platform/knowledge/documents/{doc_id}/archive', {},
                               cookie=self.planner_cookie)
        self.assertEqual(st, 403, data)
        st, archived, _ = self.req('POST', f'/platform/knowledge/documents/{doc_id}/archive', {},
                                   cookie=self.admin_cookie)
        self.assertEqual(st, 200, archived)
        self.assertEqual(archived['status'], 'archived')
        st, saved = self._baseline(product_id, new_detail['version']['id'], [
            {'dimensionId': 'DIM-01', 'rating': 'A', 'rationale': 'V2 归档后的更新'},
        ])
        self.assertEqual(st, 200, saved)
        st, updated, _ = self._sync()
        self.assertEqual(updated['summary'], {'total': 2, 'created': 0, 'updated': 1, 'unchanged': 1})
        self.assertEqual(updated['items'][0]['kbVersion'], 4)
        st, doc, _ = self.req('GET', f'/platform/knowledge/documents/{doc_id}',
                              cookie=self.admin_cookie)
        self.assertEqual(st, 200, doc)
        self.assertEqual(doc['status'], 'archived')
        self.assertEqual(doc['currentVersion'], 4)
        self.assertIn('V2 归档后的更新', doc['content'])
        st, visible, _ = self.req('GET', '/platform/knowledge/documents?space=product',
                                  cookie=self.operator_cookie)
        self.assertEqual(visible['total'], 1)
        self.assertEqual(visible['items'][0]['sourceRef'], other['product']['id'])


if __name__ == '__main__':
    unittest.main()
