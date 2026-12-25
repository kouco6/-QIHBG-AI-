"""Tests for the 12-dimension product competitiveness ledger."""
import http.client
import json
import os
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


class CompetitivenessLedgerHttpTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='v2-ledger-test-')
        self.data = Path(self.tmp.name)
        self.identity = Identity(self.data / 'identity.sqlite3')
        initial = secrets.token_urlsafe(20)
        password = secrets.token_urlsafe(20)
        salt = secrets.token_hex(16)
        self.identity.bootstrap('ledger-admin', '台账管理员', salt, self.identity.password_hash(initial, salt), 'v2-admin')
        tok, _ = self.identity.login('ledger-admin', initial, False)
        self.identity.change_password(tok, initial, password)
        admin_tok, _ = self.identity.login('ledger-admin', password, False)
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

        self.planner_cookie = self._make_account('ledger-planner', '企划测试员', ['企划'])
        self.operator_cookie = self._make_account('ledger-operator', '运营测试员', ['体验'])

        self._old_token = os.environ.get('QIHBG_PND_TOKEN')
        os.environ['QIHBG_PND_TOKEN'] = 'ledger-pnd-token'
        self.pnd_headers = {'X-PND-Token': 'ledger-pnd-token', 'X-PND-Actor': 'pnd-ledger-test'}
        self._old_ops_token = os.environ.get('QIHBG_OPS_TOKEN')
        os.environ['QIHBG_OPS_TOKEN'] = 'ledger-ops-token'
        self.ops_headers = {'X-OPS-Token': 'ledger-ops-token', 'X-OPS-Actor': 'ops-platform-test'}

    def tearDown(self):
        if self._old_token is None:
            os.environ.pop('QIHBG_PND_TOKEN', None)
        else:
            os.environ['QIHBG_PND_TOKEN'] = self._old_token
        if self._old_ops_token is None:
            os.environ.pop('QIHBG_OPS_TOKEN', None)
        else:
            os.environ['QIHBG_OPS_TOKEN'] = self._old_ops_token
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

    def _scorecard_doc(self, p1_value=80, p2_value=60, with_ai=True):
        ours, rival = 'a' * 32, 'b' * 32

        def cell(value, category=None):
            data = {'value': value, 'score': None, 'note': ''}
            if category:
                data['category'] = category
            return data

        def row(rid, name, kind, category, mine, theirs, rule='手动', low=0, high=100, unit='', parent=None):
            return {
                'id': rid, 'name': name, 'parent': parent, 'kind': kind, 'category': category,
                'unit': unit, 'rule': rule, 'low': low, 'high': high,
                'cells': {ours: mine, rival: theirs},
            }

        rows = [
            row('1' * 32, '产品型号覆盖', '功能', '常规', cell('具备'), cell('具备')),
            row('2' * 32, '子型号扩展', '功能', '控标', cell('不具备'), cell('具备'), parent='1' * 32),
            row('3' * 32, '模块化扩展', '功能', '控标', cell('具备'), cell('具备')),
            row('4' * 32, '易用功能', '功能', '常规', cell('部分具备'), cell('具备')),
            row('5' * 32, '定制开发响应', '功能', '应标', cell('不具备'), cell('具备')),
            row('6' * 32, '专属控标点', '功能', '控标', cell('不确定'), cell('具备')),
            row('7' * 32, '功能覆盖度', '性能', '常规', cell(p1_value), cell(60), rule='越大越好',
                low=0, high=100, unit='分'),
            row('8' * 32, '运行噪声', '性能', '常规', cell(p2_value), cell(40), rule='≤',
                low=50, high=100, unit='dB'),
        ]
        if with_ai:
            rows.append(row('9' * 32, '智能体联动', 'AI智慧力', '应标', cell('具备'), cell('部分具备')))
        return {
            'mode': 'single',
            'weights': {'控标': 5, '应标': 3, '常规': 1},
            'single': {
                'vendors': [
                    {'id': ours, 'name': '我方', 'model': 'E7-PRO', 'ours': True},
                    {'id': rival, 'name': '竞品', 'model': 'X1', 'ours': False},
                ],
                'sections': [{
                    'id': 'c' * 32, 'name': '单品',
                    'levels': {'功能': [1]},
                    'rows': rows,
                }],
            },
            'system': {'vendors': [], 'sections': [{'id': 'd' * 32, 'name': '子系统 1', 'rows': []}]},
        }

    def test_meta_permissions_and_required_password_change(self):
        st, _, _ = self.req('GET', '/platform/v2/competitiveness/meta')
        self.assertEqual(st, 401)
        st, meta, _ = self.req('GET', '/platform/v2/competitiveness/meta', cookie=self.operator_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(len(meta['dimensions']), 12)
        self.assertEqual(meta['costBands'], {'A': '显著优势', 'B': '优势', 'C': '持平', 'D': '劣势'})
        self.assertFalse(meta['permissions']['canSubmitFeedback'])
        self.assertFalse(meta['permissions']['canManage'])
        self.assertEqual([d['grade'] for d in meta['gradeThresholds']], ['A', 'B', 'C', 'D'])

        st, planner_meta, _ = self.req('GET', '/platform/v2/competitiveness/meta', cookie=self.planner_cookie)
        self.assertEqual(st, 200)
        self.assertTrue(planner_meta['permissions']['canManage'])

        st, data, _ = self.req('POST', '/platform/v2/competitiveness/products',
                               {'name': '非企划产品'}, cookie=self.operator_cookie)
        self.assertEqual(st, 403, data)

        initial = 'Fresh#20261225'
        st, _, _ = self.req('POST', '/platform/accounts', {
            'login': 'ledger-fresh', 'name': '新收到账号', 'password': initial, 'role': 'user', 'tags': ['体验'],
        }, cookie=self.admin_cookie)
        self.assertEqual(st, 201)
        fresh_tok, _ = self.identity.login('ledger-fresh', initial, False)
        st, data, _ = self.req('GET', '/platform/v2/competitiveness/meta',
                               cookie='bg_platform_session=' + fresh_tok)
        self.assertEqual(st, 403)
        self.assertIn('初始密码', data.get('message', ''))

    def test_product_baseline_scoring_and_cost_guard(self):
        detail = self._create_product()
        product_id = detail['product']['id']
        version_id = detail['version']['id']
        self.assertEqual(len(detail['dimensions']), 12)
        self.assertIsNone(detail['version']['score'])
        self.assertEqual(detail['version']['ratedCount'], 0)

        st, dup, _ = self.req('POST', '/platform/v2/competitiveness/products', {
            'name': '教育一体机 E7', 'model': 'E7-PRO', 'version': 'V1.0',
        }, cookie=self.planner_cookie)
        self.assertEqual(st, 409, dup)

        st, data = self._baseline(product_id, version_id, [{'dimensionId': 'DIM-01', 'rating': 'A'}],
                                  cookie=self.operator_cookie)
        self.assertEqual(st, 403, data)

        dimensions = [
            {'dimensionId': 'DIM-01', 'rating': 'A', 'benchmark': '行业头部 X 系列',
             'rationale': '产品体系完善', 'priority': 'A'},
            {'dimensionId': 'DIM-02', 'rating': 'B', 'rationale': '多行业成熟方案', 'priority': 'A'},
            {'dimensionId': 'DIM-03', 'rating': 'C', 'priority': 'B'},
            {'dimensionId': 'DIM-04', 'rating': 'D', 'priority': 'C'},
            {'dimensionId': 'DIM-08', 'rating': 'A', 'benchmark': '主流竞品一档以内',
             'rationale': '市售价具备规模化优势，综合性价比领先', 'priority': 'A'},
        ]
        st, saved = self._baseline(product_id, version_id, dimensions, source='2027 春季企划基线（修订）')
        self.assertEqual(st, 200, saved)
        self.assertEqual(saved['version']['score'], 76.0)
        self.assertEqual(saved['version']['grade'], 'B')
        self.assertEqual(saved['version']['scores']['baseline']['ratedCount'], 5)
        self.assertEqual(saved['version']['baselineSource'], '2027 春季企划基线（修订）')
        cost = next(d for d in saved['dimensions'] if d['dimensionId'] == 'DIM-08')
        self.assertTrue(cost['isCost'])
        self.assertEqual(cost['current']['costBand'], '显著优势')
        self.assertEqual(cost['current']['stage'], 'baseline')

        for bad in ('售价比竞品低 500 元', '成本 1999 元，优势明显', '竞品报价 ¥12999'):
            st, data = self._baseline(product_id, version_id, [
                {'dimensionId': 'DIM-08', 'rating': 'B', 'rationale': bad},
            ])
            self.assertEqual(st, 422, data)
            self.assertIn('成本优势仅记录市售价等级', data['message'])
        st, data = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-08', 'rating': 'B', 'benchmark': '竞品均价 12999 元'},
        ])
        self.assertEqual(st, 422, data)

        st, other = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-01', 'rating': 'B', 'rationale': '客户报价 12999 元，按产品线补齐'},
        ])
        self.assertEqual(st, 200, other)
        first = next(d for d in other['dimensions'] if d['dimensionId'] == 'DIM-01')
        self.assertEqual(first['baseline']['rating'], 'B')
        cost = next(d for d in other['dimensions'] if d['dimensionId'] == 'DIM-08')
        self.assertEqual(cost['baseline']['rating'], 'A')

        st, data = self._baseline(product_id, version_id, [{'dimensionId': 'DIM-99', 'rating': 'A'}])
        self.assertEqual(st, 422, data)
        st, data = self._baseline(product_id, version_id, [{'dimensionId': 'DIM-01', 'rating': 'S'}])
        self.assertEqual(st, 422, data)
        st, data = self._baseline(product_id, version_id, [])
        self.assertEqual(st, 422, data)

    def test_feedback_review_carry_forward_and_new_version(self):
        detail = self._create_product()
        product_id = detail['product']['id']
        version_id = detail['version']['id']
        st, saved = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-01', 'rating': 'A', 'rationale': '产品线完善'},
            {'dimensionId': 'DIM-02', 'rating': 'B', 'rationale': '多行业适配'},
        ])
        self.assertEqual(st, 200, saved)

        st, cost_bad = self._feedback(product_id, version_id, 'DIM-08', '友商售价 8999 元，我方优势缩小')
        self.assertEqual(st, 422, cost_bad)
        st, cost_ok = self._feedback(product_id, version_id, 'DIM-08', '友商集中降价，我方市售价优势缩小', suggested='C')
        self.assertEqual(st, 201, cost_ok)
        self.assertEqual(cost_ok['status'], 'pending')

        st, fb_now = self._feedback(product_id, version_id, 'DIM-01', '客户希望补齐高端产品线', suggested='A')
        self.assertEqual(st, 201, fb_now)
        st, fb_pool = self._feedback(product_id, version_id, 'DIM-07', '竞品已上多智能体联动', kind='competitor', suggested='B')
        self.assertEqual(st, 201, fb_pool)
        st, fb_defer = self._feedback(product_id, version_id, 'DIM-12', '客户反馈首次配置流程偏长', kind='sales')
        self.assertEqual(st, 201, fb_defer)
        st, fb_reject = self._feedback(product_id, version_id, 'DIM-04', '投标现场质疑资质加分项', kind='bid')
        self.assertEqual(st, 201, fb_reject)

        st, data, _ = self.req('GET', '/platform/v2/competitiveness/products', cookie=self.operator_cookie)
        self.assertEqual(st, 200, data)
        item = data['items'][0]
        self.assertEqual(item['pendingFeedbackCount'], 5)
        self.assertEqual(item['latestVersion']['scores']['baseline']['score'], 90.0)
        self.assertEqual(data['stats']['aLevelCount'], 1)

        st, data, _ = self._review(fb_now['id'], 'adopt_now', '下个版本补齐', cookie=self.operator_cookie)
        self.assertEqual(st, 403, data)
        st, data, _ = self._review(fb_now['id'], 'maybe', '理由')
        self.assertEqual(st, 422, data)
        st, data, _ = self._review(fb_now['id'], 'adopt_now', '')
        self.assertEqual(st, 422, data)

        st, reviewed, _ = self._review(fb_now['id'], 'adopt_now', '下个版本补齐高端产品线')
        self.assertEqual(st, 200, reviewed)
        self.assertEqual(reviewed['feedback']['status'], 'decided')
        self.assertEqual(reviewed['review']['decisionLabel'], '立即采纳')
        self.assertIsNone(reviewed['adoption'])
        st, data, _ = self._review(fb_now['id'], 'defer', '重复研判')
        self.assertEqual(st, 409, data)

        st, pooled, _ = self._review(fb_pool['id'], 'adopt_pool', '择机升级 AI 能力')
        self.assertEqual(st, 200, pooled)
        self.assertIsNotNone(pooled['adoption'])
        self.assertEqual(pooled['adoption']['status'], 'pending')
        self.assertEqual(pooled['adoption']['productName'], '教育一体机 E7')
        self.assertEqual(pooled['adoption']['dimensionName'], 'AI 智慧力')
        adoption_id = pooled['adoption']['id']

        st, deferred, _ = self._review(fb_defer['id'], 'defer', '待客户规模扩大后再评估')
        self.assertEqual(st, 200, deferred)
        self.assertIsNone(deferred['adoption'])
        st, rejected, _ = self._review(fb_reject['id'], 'reject', '不属于竞争力台账范围')
        self.assertEqual(st, 200, rejected)
        st, cost_decided, _ = self._review(cost_ok['id'], 'defer', '先观察一个季度')
        self.assertEqual(st, 200, cost_decided)
        st, cost_num_reason, _ = self._review(cost_ok['id'], 'defer', '理由')
        self.assertEqual(st, 409, cost_num_reason)

        st, data, _ = self.req('GET', '/platform/v2/competitiveness/products', cookie=self.operator_cookie)
        self.assertEqual(data['items'][0]['pendingFeedbackCount'], 0)
        self.assertEqual(data['items'][0]['carryForwardCount'], 1)
        self.assertEqual(data['stats']['carryForwardCount'], 1)

        st, new_detail, _ = self.req('POST', f'/platform/v2/competitiveness/products/{product_id}/versions',
                                     {'version': 'V2.0', 'baselineSource': 'V1 复盘后基线'}, cookie=self.planner_cookie)
        self.assertEqual(st, 201, new_detail)
        self.assertEqual(new_detail['version']['version'], 'V2.0')
        new_version_id = new_detail['version']['id']
        dims = {d['dimensionId']: d for d in new_detail['dimensions']}
        self.assertEqual(dims['DIM-01']['baseline']['rating'], 'A')
        self.assertEqual(dims['DIM-01']['baseline']['rationale'], '产品线完善')
        self.assertEqual(dims['DIM-02']['baseline']['rating'], 'B')
        self.assertEqual(dims['DIM-01']['design']['rating'], '')
        self.assertEqual(dims['DIM-01']['release']['rating'], '')
        self.assertEqual(new_detail['version']['score'], 90.0)
        carry = new_detail['version']['carryForward']
        self.assertEqual(len(carry), 1)
        self.assertEqual(carry[0]['dimensionId'], 'DIM-01')
        self.assertIn('高端产品线', carry[0]['content'])
        self.assertEqual(new_detail['pendingCarryForward'], [])

        st, old_detail, _ = self.req(
            'GET', f'/platform/v2/competitiveness/products/{product_id}?versionId={version_id}',
            cookie=self.operator_cookie,
        )
        self.assertEqual(st, 200, old_detail)
        carried_fb = next(f for f in old_detail['feedbacks'] if f['id'] == fb_now['id'])
        self.assertTrue(carried_fb['review']['carried'])
        self.assertEqual(carried_fb['review']['carryVersionId'], new_version_id)

        st, data, _ = self.req('POST', f'/platform/v2/competitiveness/products/{product_id}/versions',
                               {'version': 'V2.0'}, cookie=self.planner_cookie)
        self.assertEqual(st, 409, data)

        st, data, _ = self.req('GET', '/platform/v2/competitiveness/products', cookie=self.operator_cookie)
        self.assertEqual(data['items'][0]['latestVersion']['version'], 'V2.0')
        self.assertEqual(data['items'][0]['carryForwardCount'], 0)

        st, adoptions, _ = self.req('GET', '/platform/v2/competitiveness/pnd/adoptions?status=pending',
                                    extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual([a['id'] for a in adoptions['items']], [adoption_id])

    def test_pnd_sync_and_adoption_receipts(self):
        detail = self._create_product(name='智慧黑板 B5', model='B5-2027', productLine='智慧课堂')
        product_id = detail['product']['id']
        version_id = detail['version']['id']
        st, saved = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-01', 'rating': 'C'},
            {'dimensionId': 'DIM-02', 'rating': 'B'},
        ])
        self.assertEqual(st, 200, saved)

        st, data, _ = self.req('GET', '/platform/v2/competitiveness/pnd/products')
        self.assertEqual(st, 401)
        st, data, _ = self.req('GET', '/platform/v2/competitiveness/pnd/products',
                               extra_headers={'X-PND-Token': 'wrong-token'})
        self.assertEqual(st, 401)

        st, products, _ = self.req('GET', '/platform/v2/competitiveness/pnd/products?q=B5-2027',
                                   extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, products)
        self.assertEqual(products['items'][0]['name'], '智慧黑板 B5')
        self.assertEqual(products['items'][0]['versions'][0]['version'], 'V1.0')

        design = {
            'product': {'name': '智慧黑板 B5', 'model': 'B5-2027', 'version': 'V1.0'},
            'stage': 'design',
            'items': [
                {'dimensionId': 'DIM-01', 'rating': 'A', 'note': '设计实现补齐高端型号'},
                {'dimensionId': 'DIM-04', 'rating': 'B', 'note': '自研核心板'},
            ],
        }
        st, synced, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', design,
                                 extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, synced)
        self.assertEqual(synced['updatedCount'], 2)
        self.assertEqual(synced['stage'], 'design')
        self.assertEqual(synced['score'], 86.7)
        self.assertEqual(synced['grade'], 'A')

        st, detail, _ = self.req('GET', f'/platform/v2/competitiveness/products/{product_id}',
                                 cookie=self.operator_cookie)
        self.assertEqual(st, 200, detail)
        dims = {d['dimensionId']: d for d in detail['dimensions']}
        self.assertEqual(dims['DIM-01']['baseline']['rating'], 'C')
        self.assertEqual(dims['DIM-01']['design']['rating'], 'A')
        self.assertEqual(dims['DIM-01']['current']['stage'], 'design')
        self.assertEqual(dims['DIM-02']['current']['stage'], 'baseline')
        self.assertEqual(dims['DIM-04']['current']['stage'], 'design')
        self.assertEqual(dims['DIM-01']['current']['rating'], 'A')
        self.assertEqual(detail['version']['counts'], {
            'baselineCount': 2, 'designCount': 2, 'releaseCount': 0, 'currentCount': 3,
        })

        release = {
            'product': {'name': '智慧黑板 B5', 'model': 'B5-2027', 'version': 'V1.0'},
            'stage': 'release',
            'items': [{'dimensionId': 'DIM-01', 'rating': 'B', 'note': '量产版本覆盖主流型号'},
                      {'dimensionId': 'DIM-08', 'rating': 'B', 'note': '市售价保持一档优势'}],
        }
        st, released, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', release,
                                   extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, released)
        self.assertEqual(released['score'], 80.0)
        self.assertEqual(released['grade'], 'B')

        cost_release = {
            'product': {'name': '智慧黑板 B5', 'model': 'B5-2027', 'version': 'V1.0'},
            'stage': 'release',
            'items': [{'dimensionId': 'DIM-08', 'rating': 'B', 'note': '售价比竞品低 500 元'}],
        }
        st, data, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', cost_release,
                               extra_headers=self.pnd_headers)
        self.assertEqual(st, 422, data)

        st, data, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', {
            **design, 'product': {'name': '不存在产品', 'model': '', 'version': 'V1.0'},
        }, extra_headers=self.pnd_headers)
        self.assertEqual(st, 404, data)
        st, data, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', {
            **design, 'product': {'name': '智慧黑板 B5', 'model': 'B5-2027', 'version': 'V9.9'},
        }, extra_headers=self.pnd_headers)
        self.assertEqual(st, 404, data)
        st, data, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', {**design, 'stage': 'plan'},
                               extra_headers=self.pnd_headers)
        self.assertEqual(st, 422, data)

        st, fb1 = self._feedback(product_id, version_id, 'DIM-07', '建议补齐多智能体联动', suggested='A')
        self.assertEqual(st, 201, fb1)
        st, fb2 = self._feedback(product_id, version_id, 'DIM-12', '需要简化首次配置流程', kind='sales')
        self.assertEqual(st, 201, fb2)
        st, r1, _ = self._review(fb1['id'], 'adopt_pool', '纳入需求池待排期')
        self.assertEqual(st, 200, r1)
        st, r2, _ = self._review(fb2['id'], 'adopt_pool', '纳入需求池待排期')
        self.assertEqual(st, 200, r2)
        adoption1 = r1['adoption']['id']
        adoption2 = r2['adoption']['id']

        st, listings, _ = self.req('GET', '/platform/v2/competitiveness/pnd/adoptions', extra_headers=self.pnd_headers)
        self.assertEqual(st, 200)
        self.assertEqual({a['id'] for a in listings['items']}, {adoption1, adoption2})
        st, data, _ = self.req('GET', '/platform/v2/competitiveness/pnd/adoptions?status=bad',
                               extra_headers=self.pnd_headers)
        self.assertEqual(st, 422, data)

        receipt = f'/platform/v2/competitiveness/pnd/adoptions/{adoption1}/receipts'
        st, data, _ = self.req('POST', receipt, {'action': 'progress', 'note': '排期中'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 409, data)
        st, data, _ = self.req('POST', receipt, {'action': 'accept'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 422, data)
        st, accepted, _ = self.req('POST', receipt, {
            'action': 'accept', 'pndRequirementId': 'PND-REQ-2031', 'receiver': '王产品',
        }, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, accepted)
        self.assertEqual(accepted['status'], 'accepted')
        self.assertFalse(accepted['idempotent'])
        st, again, _ = self.req('POST', receipt, {
            'action': 'accept', 'pndRequirementId': 'PND-REQ-2031', 'receiver': '王产品',
        }, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, again)
        self.assertTrue(again['idempotent'])
        st, data, _ = self.req('POST', receipt, {
            'action': 'accept', 'pndRequirementId': 'PND-REQ-9999', 'receiver': '王产品',
        }, extra_headers=self.pnd_headers)
        self.assertEqual(st, 409, data)
        st, data, _ = self.req('POST', receipt, {'action': 'progress', 'note': '已排入 V2.1'},
                               extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, data)
        self.assertEqual(data['note'], '已排入 V2.1')
        st, data, _ = self.req('POST', receipt, {'action': 'progress', 'note': '已排入 V2.1'},
                               extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, data)
        self.assertTrue(data['idempotent'])
        st, data, _ = self.req('POST', receipt, {'action': 'reject', 'reason': '已接收后不能退回'},
                               extra_headers=self.pnd_headers)
        self.assertEqual(st, 409, data)

        receipt2 = f'/platform/v2/competitiveness/pnd/adoptions/{adoption2}/receipts'
        st, data, _ = self.req('POST', receipt2, {'action': 'reject'}, extra_headers=self.pnd_headers)
        self.assertEqual(st, 422, data)
        st, rejected, _ = self.req('POST', receipt2, {'action': 'reject', 'reason': '当前版本不涉及配置流程'},
                                   extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, rejected)
        self.assertEqual(rejected['status'], 'rejected')
        self.assertFalse(rejected['idempotent'])
        st, again, _ = self.req('POST', receipt2, {'action': 'reject', 'reason': '当前版本不涉及配置流程'},
                                extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, again)
        self.assertTrue(again['idempotent'])
        st, data, _ = self.req('POST', receipt2, {
            'action': 'accept', 'pndRequirementId': 'PND-REQ-3000', 'receiver': '王产品',
        }, extra_headers=self.pnd_headers)
        self.assertEqual(st, 409, data)

        st, rejected_list, _ = self.req('GET', '/platform/v2/competitiveness/pnd/adoptions?status=rejected',
                                        extra_headers=self.pnd_headers)
        self.assertEqual([a['id'] for a in rejected_list['items']], [adoption2])
        st, all_list, _ = self.req('GET', '/platform/v2/competitiveness/pnd/adoptions?status=all',
                                   extra_headers=self.pnd_headers)
        self.assertEqual({a['id'] for a in all_list['items']}, {adoption1, adoption2})

    def test_scorecard_binding_auto_rating_and_gaps(self):
        detail = self._create_product()
        product_id = detail['product']['id']
        version_id = detail['version']['id']
        st, saved = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-01', 'rating': 'C', 'rationale': '产品线尚在补齐'},
            {'dimensionId': 'DIM-02', 'rating': 'B', 'rationale': '多行业适配'},
            {'dimensionId': 'DIM-08', 'rating': 'A', 'rationale': '市售价具备规模化优势'},
        ])
        self.assertEqual(st, 200, saved)
        score_url = f'/platform/v2/competitiveness/products/{product_id}/versions/{version_id}/scorecard'

        st, empty, _ = self.req('GET', '/platform/v2/competitiveness/scorecards', cookie=self.planner_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(empty['items'], [])
        st, data, _ = self.req('GET', '/platform/v2/competitiveness/scorecards', cookie=self.operator_cookie)
        self.assertEqual(st, 403, data)
        st, data, _ = self.req('PUT', score_url, {'scorecardId': 'a' * 32}, cookie=self.planner_cookie)
        self.assertEqual(st, 404, data)
        self.assertIn('尚未创建跑分表', data['message'])

        st, created, _ = self.req('POST', '/platform/v2/scorecards', {
            'action': 'import', 'requestId': secrets.token_hex(16),
            'name': 'E7 竞品跑分表', 'document': self._scorecard_doc(),
        }, cookie=self.planner_cookie)
        self.assertEqual(st, 201, created)
        scorecard_id = created['id']
        st, listing, _ = self.req('GET', '/platform/v2/competitiveness/scorecards', cookie=self.planner_cookie)
        self.assertEqual(st, 200)
        self.assertEqual([item['id'] for item in listing['items']], [scorecard_id])
        self.assertEqual(listing['items'][0]['name'], 'E7 竞品跑分表')

        st, data, _ = self.req('PUT', score_url, {'scorecardId': scorecard_id}, cookie=self.operator_cookie)
        self.assertEqual(st, 403, data)
        st, data, _ = self.req('PUT', score_url, {'scorecardId': 'not-hex'}, cookie=self.planner_cookie)
        self.assertEqual(st, 422, data)
        st, data, _ = self.req('PUT', score_url, {'scorecardId': scorecard_id}, cookie=self.admin_cookie)
        self.assertEqual(st, 404, data)

        st, bound, _ = self.req('PUT', score_url, {'scorecardId': scorecard_id}, cookie=self.planner_cookie)
        self.assertEqual(st, 200, bound)
        self.assertEqual(bound['version']['score'], 62.5)
        self.assertEqual(bound['version']['grade'], 'C')
        self.assertEqual(bound['version']['ratedCount'], 8)
        binding = bound['version']['scorecard']
        self.assertEqual(binding['id'], scorecard_id)
        self.assertEqual(binding['name'], 'E7 竞品跑分表')
        self.assertEqual(binding['revision'], 1)
        self.assertEqual(binding['oursLabel'], '我方 E7-PRO')
        self.assertEqual(bound['versions'][0]['scorecard']['id'], scorecard_id)

        dims = {d['dimensionId']: d for d in bound['dimensions']}
        d5 = dims['DIM-05']
        self.assertEqual(d5['baseline']['rating'], 'D')
        self.assertEqual(d5['baseline']['origin'], 'scorecard')
        self.assertEqual(d5['baseline']['auto']['rate'], 43.3)
        self.assertEqual(d5['baseline']['auto']['earned'], 6.5)
        self.assertEqual(d5['baseline']['auto']['full'], 15.0)
        self.assertEqual(d5['baseline']['auto']['metricCount'], 5)
        self.assertEqual(d5['baseline']['auto']['gapCount'], 3)
        self.assertEqual(
            [gap['title'] for gap in d5['baseline']['auto']['gaps']],
            ['未确认：专属控标点', '不具备：定制开发响应', '部分具备：易用功能'],
        )
        self.assertEqual(d5['current']['rating'], 'D')
        self.assertEqual([gap['source'] for gap in d5['gaps']],
                         ['scorecard', 'scorecard', 'scorecard', 'standard'])
        self.assertEqual(d5['gaps'][3]['title'], '距 C 级标准')
        self.assertEqual(d5['gaps'][3]['detail'], '功能较全，对标一线厂家')

        d6 = dims['DIM-06']
        self.assertEqual(d6['baseline']['rating'], 'D')
        self.assertEqual(d6['baseline']['auto']['rate'], 40.0)
        self.assertEqual(d6['baseline']['auto']['earned'], 8.0)
        self.assertEqual(d6['baseline']['auto']['full'], 20.0)
        self.assertEqual(
            [gap['title'] for gap in d6['baseline']['auto']['gaps']],
            ['失分：运行噪声', '失分：功能覆盖度'],
        )
        self.assertIn('≤ 50dB', d6['baseline']['auto']['gaps'][0]['detail'])

        d7 = dims['DIM-07']
        self.assertEqual(d7['baseline']['rating'], 'A')
        self.assertEqual(d7['baseline']['auto']['rate'], 100.0)
        self.assertEqual(d7['gaps'], [])

        d9 = dims['DIM-09']
        self.assertEqual(d9['baseline']['rating'], 'D')
        self.assertEqual(d9['baseline']['auto']['rate'], 50.0)
        self.assertEqual([gap['title'] for gap in d9['baseline']['auto']['gaps']], ['未确认：专属控标点'])
        self.assertEqual([gap['source'] for gap in d9['gaps']], ['scorecard', 'standard'])

        d10 = dims['DIM-10']
        self.assertEqual(d10['baseline']['rating'], 'D')
        self.assertEqual(d10['baseline']['auto']['rate'], 50.0)
        self.assertEqual([gap['title'] for gap in d10['baseline']['auto']['gaps']], ['不具备：定制开发响应'])

        d2 = dims['DIM-02']
        self.assertEqual(d2['baseline']['rating'], 'B')
        self.assertEqual(d2['baseline']['origin'], 'manual')
        self.assertIsNone(d2['baseline']['auto'])
        self.assertEqual([gap['source'] for gap in d2['gaps']], ['standard'])
        self.assertEqual(d2['gaps'][0]['detail'], '行业适应性高，可快速部署并形成标杆案例')
        d8 = dims['DIM-08']
        self.assertEqual(d8['baseline']['rating'], 'A')
        self.assertEqual(d8['baseline']['origin'], 'manual')
        self.assertIsNone(d8['baseline']['auto'])

        st, data = self._baseline(product_id, version_id, [{'dimensionId': 'DIM-05', 'rating': 'A'}])
        self.assertEqual(st, 409, data)
        self.assertIn('跑分表自动评定', data['message'])
        st, kept = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-05', 'rating': 'D', 'benchmark': '对标竞品 Y 系列',
             'rationale': '功能评分补充说明', 'gapNote': '优先补齐专属控标点与定制开发响应'},
        ])
        self.assertEqual(st, 200, kept)
        d5 = next(d for d in kept['dimensions'] if d['dimensionId'] == 'DIM-05')
        self.assertEqual(d5['baseline']['origin'], 'scorecard')
        self.assertEqual(d5['baseline']['auto']['rate'], 43.3)
        self.assertEqual(d5['gapNote'], '优先补齐专属控标点与定制开发响应')
        self.assertEqual(
            d5['gaps'][-1],
            {'source': 'manual', 'kind': 'note', 'title': '企划补充', 'detail': '优先补齐专属控标点与定制开发响应'},
        )
        self.assertEqual(d5['gaps'][0]['source'], 'scorecard')
        st, data = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-08', 'rating': 'A', 'gapNote': '价格仍高于竞品 300 元'},
        ])
        self.assertEqual(st, 422, data)

        st, v2, _ = self.req('POST', f'/platform/v2/competitiveness/products/{product_id}/versions',
                             {'version': 'V2.0', 'baselineSource': 'V1 跑分复盘基线'},
                             cookie=self.planner_cookie)
        self.assertEqual(st, 201, v2)
        v2_id = v2['version']['id']
        self.assertEqual(v2['version']['scorecard']['id'], scorecard_id)
        dims2 = {d['dimensionId']: d for d in v2['dimensions']}
        self.assertEqual(dims2['DIM-05']['baseline']['origin'], 'scorecard')
        self.assertEqual(dims2['DIM-05']['baseline']['rating'], 'D')
        self.assertEqual(dims2['DIM-05']['gapNote'], '优先补齐专属控标点与定制开发响应')
        self.assertEqual(dims2['DIM-09']['baseline']['auto']['rate'], 50.0)
        self.assertEqual(dims2['DIM-08']['baseline']['origin'], 'manual')
        self.assertEqual(v2['version']['score'], 62.5)

        st, saved_sc, _ = self.req('PATCH', f'/platform/v2/scorecards/{scorecard_id}', {
            'requestId': secrets.token_hex(16), 'revision': 1, 'action': 'save',
            'document': self._scorecard_doc(p1_value=100, p2_value=40),
        }, cookie=self.planner_cookie)
        self.assertEqual(st, 200, saved_sc)
        self.assertEqual(saved_sc['revision'], 2)
        v2_url = f'/platform/v2/competitiveness/products/{product_id}/versions/{v2_id}/scorecard'
        st, re_eval, _ = self.req('PUT', v2_url, {'scorecardId': scorecard_id}, cookie=self.planner_cookie)
        self.assertEqual(st, 200, re_eval)
        self.assertEqual(re_eval['version']['scorecard']['revision'], 2)
        self.assertEqual(re_eval['version']['score'], 70.0)
        self.assertEqual(re_eval['version']['grade'], 'C')
        dims3 = {d['dimensionId']: d for d in re_eval['dimensions']}
        self.assertEqual(dims3['DIM-06']['baseline']['rating'], 'A')
        self.assertEqual(dims3['DIM-06']['baseline']['auto']['rate'], 100.0)
        self.assertEqual(dims3['DIM-06']['baseline']['auto']['gaps'], [])

        st, audit, _ = self.req('GET', f'/platform/v2/competitiveness/audit?productId={product_id}',
                                cookie=self.planner_cookie)
        self.assertEqual(st, 200)
        actions = [entry['action'] for entry in audit['items']]
        self.assertIn('scorecard_bind', actions)
        self.assertIn('scorecard_evaluate', actions)

        st, data, _ = self.req('DELETE', v2_url, cookie=self.operator_cookie)
        self.assertEqual(st, 403, data)
        st, unbound, _ = self.req('DELETE', v2_url, cookie=self.planner_cookie)
        self.assertEqual(st, 200, unbound)
        self.assertIsNone(unbound['version']['scorecard'])
        dims4 = {d['dimensionId']: d for d in unbound['dimensions']}
        self.assertEqual(dims4['DIM-05']['baseline']['origin'], 'manual')
        self.assertEqual(dims4['DIM-05']['baseline']['rating'], 'D')
        self.assertIsNone(dims4['DIM-05']['baseline']['auto'])
        self.assertTrue(all(gap['source'] != 'scorecard' for gap in dims4['DIM-05']['gaps']))
        self.assertEqual(dims4['DIM-05']['gapNote'], '优先补齐专属控标点与定制开发响应')
        self.assertEqual(dims4['DIM-06']['baseline']['origin'], 'manual')
        self.assertEqual(dims4['DIM-06']['baseline']['rating'], 'A')
        st, data, _ = self.req('DELETE', v2_url, cookie=self.planner_cookie)
        self.assertEqual(st, 409, data)
        st, edited = self._baseline(product_id, v2_id, [{'dimensionId': 'DIM-05', 'rating': 'A'}])
        self.assertEqual(st, 200, edited)
        st, v1_detail, _ = self.req(
            'GET', f'/platform/v2/competitiveness/products/{product_id}?versionId={version_id}',
            cookie=self.planner_cookie,
        )
        self.assertEqual(v1_detail['version']['scorecard']['id'], scorecard_id)

        st, second, _ = self.req('POST', '/platform/v2/competitiveness/products', {
            'name': '录播主机 R3', 'model': 'R3-01', 'productLine': '智慧教育', 'version': 'V1.0',
        }, cookie=self.planner_cookie)
        self.assertEqual(st, 201, second)
        st, created2, _ = self.req('POST', '/platform/v2/scorecards', {
            'action': 'import', 'requestId': secrets.token_hex(16),
            'name': '极小跑分表', 'document': self._scorecard_doc(with_ai=False),
        }, cookie=self.planner_cookie)
        self.assertEqual(st, 201, created2)
        second_url = (
            f"/platform/v2/competitiveness/products/{second['product']['id']}"
            f"/versions/{second['version']['id']}/scorecard"
        )
        st, bound2, _ = self.req('PUT', second_url, {'scorecardId': created2['id']}, cookie=self.planner_cookie)
        self.assertEqual(st, 200, bound2)
        dims5 = {d['dimensionId']: d for d in bound2['dimensions']}
        self.assertEqual(dims5['DIM-05']['baseline']['rating'], 'D')
        self.assertEqual(dims5['DIM-05']['baseline']['auto']['rate'], 43.3)
        self.assertEqual(dims5['DIM-07']['baseline']['rating'], '')
        self.assertEqual(dims5['DIM-07']['baseline']['origin'], 'manual')
        d7b = dims5['DIM-07']
        self.assertEqual(d7b['baseline']['auto']['metricCount'], 0)
        self.assertEqual(d7b['baseline']['auto']['gapCount'], 1)
        self.assertIn('暂无AI 智慧力指标', d7b['baseline']['auto']['gaps'][0]['title'])
        self.assertEqual([gap['source'] for gap in d7b['gaps']], ['scorecard'])
        self.assertIn('暂无AI 智慧力指标', d7b['gaps'][0]['title'])
        st, manual7 = self._baseline(second['product']['id'], second['version']['id'], [
            {'dimensionId': 'DIM-07', 'rating': 'B', 'rationale': '人工评定 AI 能力'},
        ])
        self.assertEqual(st, 200, manual7)
        d7c = next(d for d in manual7['dimensions'] if d['dimensionId'] == 'DIM-07')
        self.assertEqual(d7c['baseline']['rating'], 'B')
        self.assertEqual(d7c['baseline']['origin'], 'manual')

    def test_stage_facts_and_pnd_facts_auto_rating(self):
        st, meta, _ = self.req('GET', '/platform/v2/competitiveness/meta', cookie=self.planner_cookie)
        self.assertEqual(st, 200)
        self.assertEqual(meta['autoScorecardDimensions'], ['DIM-05', 'DIM-06', 'DIM-07', 'DIM-09', 'DIM-10'])
        self.assertEqual(meta['stageFactDimensions'], ['DIM-02'])
        self.assertIn('≥6 个行业', meta['scenarioRuleText'])

        detail = self._create_product(name='交互平板 T9', model='T9-PRO', productLine='智慧课堂')
        product_id = detail['product']['id']
        version_id = detail['version']['id']
        st, saved = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-01', 'rating': 'C'},
            {'dimensionId': 'DIM-02', 'rating': 'B', 'rationale': '企划阶段覆盖教育与医疗'},
        ])
        self.assertEqual(st, 200, saved)
        facts_url = f'/platform/v2/competitiveness/products/{product_id}/versions/{version_id}/stage-facts'

        st, data, _ = self.req('PUT', facts_url, {
            'dimensionId': 'DIM-02', 'stage': 'design',
            'facts': {'industries': '教育、医疗、零售', 'cases': 1},
        }, cookie=self.operator_cookie)
        self.assertEqual(st, 403, data)
        st, data, _ = self.req('PUT', facts_url, {
            'dimensionId': 'DIM-01', 'stage': 'design',
            'facts': {'industries': '教育', 'cases': 1},
        }, cookie=self.planner_cookie)
        self.assertEqual(st, 422, data)
        self.assertIn('暂未配置阶段事实', data['message'])
        st, data, _ = self.req('PUT', facts_url, {
            'dimensionId': 'DIM-02', 'stage': 'plan',
            'facts': {'industries': '教育', 'cases': 0},
        }, cookie=self.planner_cookie)
        self.assertEqual(st, 422, data)
        for bad in (
            {'industries': ' , 、 ', 'cases': 0},
            {'industries': ['教育'], 'cases': -1},
            {'industries': ['教育'], 'cases': True},
            {'industries': ['教育'], 'cases': 1.5},
            {'industries': ['x' * 31], 'cases': 0},
            {'industries': ['行业%d' % index for index in range(21)], 'cases': 0},
            {'industries': {'教育': True}, 'cases': 0},
        ):
            st, data, _ = self.req('PUT', facts_url, {
                'dimensionId': 'DIM-02', 'stage': 'design', 'facts': bad,
            }, cookie=self.planner_cookie)
            self.assertEqual(st, 422, data)

        st, design, _ = self.req('PUT', facts_url, {
            'dimensionId': 'DIM-02', 'stage': 'design',
            'facts': {'industries': '教育、医疗、零售', 'cases': 1, 'note': 'PND 设计阶段补充零售场景'},
        }, cookie=self.planner_cookie)
        self.assertEqual(st, 200, design)
        d2 = next(d for d in design['dimensions'] if d['dimensionId'] == 'DIM-02')
        self.assertEqual(d2['baseline']['rating'], 'B')
        self.assertEqual(d2['design']['rating'], 'C')
        self.assertEqual(d2['design']['origin'], 'facts')
        self.assertEqual(d2['design']['note'], 'PND 设计阶段补充零售场景')
        self.assertEqual(d2['design']['facts']['industries'], ['教育', '医疗', '零售'])
        self.assertEqual(d2['design']['facts']['cases'], 1)
        self.assertEqual(d2['design']['auto']['industryCount'], 3)
        self.assertEqual(d2['design']['auto']['caseCount'], 1)
        self.assertEqual(d2['design']['auto']['gapCount'], 1)
        self.assertEqual(d2['current']['rating'], 'C')
        self.assertEqual(d2['current']['stage'], 'design')
        self.assertEqual([gap['source'] for gap in d2['gaps']], ['stage_design', 'standard'])
        self.assertEqual(d2['gaps'][0]['title'], '距 B 级差距')
        self.assertIn('新增 1 个行业', d2['gaps'][0]['detail'])
        self.assertEqual(d2['gaps'][1]['detail'], '可灵活应用于多行业，方案成熟')

        st, noted = self._baseline(product_id, version_id, [{
            'dimensionId': 'DIM-02', 'rating': 'B', 'rationale': '企划阶段覆盖教育与医疗',
            'gapNote': '优先补充标杆案例',
        }])
        self.assertEqual(st, 200, noted)
        d2 = next(d for d in noted['dimensions'] if d['dimensionId'] == 'DIM-02')
        self.assertEqual([gap['source'] for gap in d2['gaps']], ['stage_design', 'standard', 'manual'])
        self.assertEqual(d2['gaps'][2]['detail'], '优先补充标杆案例')

        st, released, _ = self.req('PUT', facts_url, {
            'dimensionId': 'DIM-02', 'stage': 'release',
            'facts': {'industries': ['教育', '医疗', '零售', '政府', '企业', '文旅'], 'cases': 2},
        }, cookie=self.planner_cookie)
        self.assertEqual(st, 200, released)
        d2 = next(d for d in released['dimensions'] if d['dimensionId'] == 'DIM-02')
        self.assertEqual(d2['release']['rating'], 'A')
        self.assertEqual(d2['release']['origin'], 'facts')
        self.assertEqual(d2['release']['note'], '')
        self.assertEqual(d2['design']['rating'], 'C')
        self.assertEqual(d2['current']['rating'], 'A')
        self.assertEqual(d2['current']['stage'], 'release')
        self.assertEqual([gap['source'] for gap in d2['gaps']], ['manual'])

        sync = {
            'product': {'name': '交互平板 T9', 'model': 'T9-PRO', 'version': 'V1.0'},
            'stage': 'release',
            'items': [
                {'dimensionId': 'DIM-02', 'note': 'PND 发布阶段按实际交付核对',
                 'facts': {'industries': '教育、医疗', 'cases': 0}},
                {'dimensionId': 'DIM-01', 'rating': 'A', 'note': '量产补齐高端型号'},
            ],
        }
        st, synced, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', sync,
                                 extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, synced)
        self.assertEqual(synced['updatedCount'], 2)
        st, synced_detail, _ = self.req('GET', f'/platform/v2/competitiveness/products/{product_id}',
                                        cookie=self.planner_cookie)
        dims = {d['dimensionId']: d for d in synced_detail['dimensions']}
        d2 = dims['DIM-02']
        self.assertEqual(d2['release']['rating'], 'D')
        self.assertEqual(d2['release']['origin'], 'facts')
        self.assertEqual(d2['release']['note'], 'PND 发布阶段按实际交付核对')
        self.assertEqual(d2['release']['facts']['industries'], ['教育', '医疗'])
        self.assertEqual(d2['release']['facts']['cases'], 0)
        self.assertEqual(d2['release']['auto']['rating'], 'D')
        self.assertEqual(d2['current']['rating'], 'D')
        self.assertEqual(d2['current']['stage'], 'release')
        self.assertEqual([gap['source'] for gap in d2['gaps']], ['stage_release', 'standard', 'manual'])
        self.assertEqual(d2['gaps'][0]['title'], '距 C 级差距')
        self.assertIn('新增 1 个落地案例', d2['gaps'][0]['detail'])
        self.assertEqual(dims['DIM-01']['release']['rating'], 'A')
        self.assertEqual(dims['DIM-01']['release']['origin'], 'manual')

        st, data, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', {
            'product': {'name': '交互平板 T9', 'model': 'T9-PRO', 'version': 'V1.0'},
            'stage': 'design',
            'items': [{'dimensionId': 'DIM-05', 'facts': {'industries': '教育', 'cases': 0}}],
        }, extra_headers=self.pnd_headers)
        self.assertEqual(st, 422, data)
        self.assertIn('暂不支持阶段事实自动评定', data['message'])
        st, data, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', {
            'product': {'name': '交互平板 T9', 'model': 'T9-PRO', 'version': 'V1.0'},
            'stage': 'design',
            'items': [{'dimensionId': 'DIM-02', 'facts': {'industries': '', 'cases': 0}}],
        }, extra_headers=self.pnd_headers)
        self.assertEqual(st, 422, data)

        st, manual, _ = self.req('POST', '/platform/v2/competitiveness/pnd/sync', {
            'product': {'name': '交互平板 T9', 'model': 'T9-PRO', 'version': 'V1.0'},
            'stage': 'release',
            'items': [{'dimensionId': 'DIM-02', 'rating': 'B', 'note': '人工确认多行业应用'}],
        }, extra_headers=self.pnd_headers)
        self.assertEqual(st, 200, manual)
        st, manual_detail, _ = self.req('GET', f'/platform/v2/competitiveness/products/{product_id}',
                                        cookie=self.planner_cookie)
        d2 = next(d for d in manual_detail['dimensions'] if d['dimensionId'] == 'DIM-02')
        self.assertEqual(d2['release']['rating'], 'B')
        self.assertEqual(d2['release']['origin'], 'manual')
        self.assertIsNone(d2['release']['facts'])
        self.assertIsNone(d2['release']['auto'])
        self.assertEqual(d2['current']['rating'], 'B')
        self.assertEqual([gap['source'] for gap in d2['gaps']], ['standard', 'manual'])
        self.assertEqual(d2['gaps'][0]['detail'], '行业适应性高，可快速部署并形成标杆案例')

        st, audit, _ = self.req('GET', f'/platform/v2/competitiveness/audit?productId={product_id}',
                                cookie=self.planner_cookie)
        self.assertEqual(st, 200)
        facts_entries = [entry for entry in audit['items'] if entry['action'] == 'stage_facts_save']
        self.assertEqual(
            {(entry['detail']['stage'], entry['detail']['rating']) for entry in facts_entries},
            {('design', 'C'), ('release', 'A')},
        )
        self.assertTrue(any(entry['action'] == 'pnd_release_sync' for entry in audit['items']))

    def test_audit_bad_requests_and_admin_fallback(self):
        st, data, _ = self.req('GET', '/platform/v2/competitiveness/products/not-an-id', cookie=self.admin_cookie)
        self.assertEqual(st, 404, data)
        st, data, _ = self.req('POST', '/platform/v2/competitiveness/products', {'name': 'X'},
                               cookie=self.admin_cookie, extra_headers={'Content-Type': 'text/plain'})
        self.assertEqual(st, 415, data)
        st, data, _ = self.req('POST', '/platform/v2/competitiveness/products', [],
                               cookie=self.admin_cookie)
        self.assertEqual(st, 422, data)

        detail = self._create_product(cookie=self.admin_cookie)
        product_id = detail['product']['id']
        version_id = detail['version']['id']
        st, _ = self._baseline(product_id, version_id, [{'dimensionId': 'DIM-01', 'rating': 'A'}],
                               cookie=self.admin_cookie)
        self.assertEqual(st, 200)
        st, fb = self._feedback(product_id, version_id, 'DIM-02', '场景适配性待加强')
        self.assertEqual(st, 201, fb)
        st, _, _ = self._review(fb['id'], 'adopt_now', '下一版本补充场景', cookie=self.admin_cookie)
        self.assertEqual(st, 200)
        st, _, _ = self.req('POST', f'/platform/v2/competitiveness/products/{product_id}/versions',
                            {'version': 'V2.0'}, cookie=self.admin_cookie)
        self.assertEqual(st, 201)

        st, data, _ = self.req('GET', '/platform/v2/competitiveness/audit', cookie=self.operator_cookie)
        self.assertEqual(st, 403, data)
        st, audit, _ = self.req('GET', f'/platform/v2/competitiveness/audit?productId={product_id}',
                                cookie=self.admin_cookie)
        self.assertEqual(st, 200, audit)
        actions = [entry['action'] for entry in audit['items']]
        for expected in ('version_create', 'review_feedback', 'feedback_submit', 'baseline_save', 'product_create'):
            self.assertIn(expected, actions)
        version_create = next(entry for entry in audit['items'] if entry['action'] == 'version_create')
        self.assertEqual(version_create['detail']['carriedForward'], 1)
        self.assertEqual(version_create['detail']['copiedBaselineFrom'], 'V1.0')
        st, data, _ = self.req('GET', '/platform/v2/competitiveness/audit?limit=999', cookie=self.admin_cookie)
        self.assertEqual(st, 422, data)

        os.environ.pop('QIHBG_PND_TOKEN', None)
        st, pnd_products, _ = self.req('GET', '/platform/v2/competitiveness/pnd/products',
                                       cookie=self.admin_cookie)
        self.assertEqual(st, 200, pnd_products)
        self.assertEqual(pnd_products['items'][0]['name'], '教育一体机 E7')

        # Admin session fallback is only for full admins; planner session must not access PND routes.
        st, data, _ = self.req('GET', '/platform/v2/competitiveness/pnd/products',
                               cookie=self.planner_cookie)
        self.assertEqual(st, 401, data)


    def _ops_sync(self, items, token='ledger-ops-token', actor='ops-platform-test'):
        return self.req(
            'POST', '/platform/v2/competitiveness/ops/feedbacks/sync', {'items': items},
            extra_headers={'X-OPS-Token': token, 'X-OPS-Actor': actor},
        )

    def _ops_get(self, path, token='ledger-ops-token'):
        return self.req(
            'GET', '/platform/v2/competitiveness' + path,
            extra_headers={'X-OPS-Token': token},
        )

    def test_ops_feedback_sync_batch_partial_failures_and_idempotency(self):
        detail = self._create_product()
        product_id = detail['product']['id']
        version_id = detail['version']['id']

        st, data, _ = self.req('POST', '/platform/v2/competitiveness/ops/feedbacks/sync', {'items': []})
        self.assertEqual(st, 401, data)
        st, data, _ = self._ops_sync([], token='wrong-token')
        self.assertEqual(st, 401, data)

        base = {'productId': product_id, 'versionId': version_id, 'kind': 'customer',
                'dimensionId': 'DIM-01', 'content': '客户希望补齐高端产品线'}
        items = [
            dict(base, externalId='OPS-001',
                 product={'name': '教育一体机 E7', 'model': 'E7-PRO', 'version': 'V1.0'},
                 evidence='招标编号 ZB-001', suggestedRating='A', actor='张三'),
            {'externalId': 'OPS-002', 'productId': product_id, 'versionId': version_id,
             'dimensionId': 'DIM-08', 'kind': 'competitor', 'content': '友商售价 8999 元，优势缩小'},
            {'externalId': 'OPS-003', 'product': {'name': '不存在的产品', 'model': 'X', 'version': 'V1.0'},
             'dimensionId': 'DIM-02', 'kind': 'sales', 'content': '无此产品'},
            dict(base, externalId='OPS-004', dimensionId='DIM-99', content='未知维度'),
            {'externalId': 'OPS-005', 'product': {'name': '教育一体机 E7', 'model': 'E7-PRO', 'version': 'V9.9'},
             'dimensionId': 'DIM-02', 'kind': 'bid', 'content': '未知版本'},
            {'externalId': 'OPS-006', 'productId': product_id,
             'dimensionId': 'DIM-02', 'kind': 'bid', 'content': '只给产品 ID'},
            {'externalId': 'OPS-007', 'product': {'name': '教育一体机 E7', 'version': 'V1.0'},
             'dimensionId': 'DIM-02', 'kind': 'bid', 'content': '缺型号不猜匹配'},
        ]
        st, data, _ = self._ops_sync(items)
        self.assertEqual(st, 200, data)
        self.assertEqual(data['total'], 7)
        self.assertEqual((data['created'], data['updated'], data['unchanged'], data['skipped'], data['failed']),
                         (1, 0, 0, 0, 6))
        by_ext = {item['externalId']: item for item in data['results']}
        self.assertEqual(by_ext['OPS-001']['status'], 'created')
        self.assertTrue(by_ext['OPS-001']['feedbackId'])
        for key in ('OPS-002', 'OPS-003', 'OPS-004', 'OPS-005', 'OPS-006', 'OPS-007'):
            self.assertEqual(by_ext[key]['status'], 'failed', key)
            self.assertTrue(by_ext[key]['message'])

        st, detail_view, _ = self.req('GET', f'/platform/v2/competitiveness/products/{product_id}',
                                      cookie=self.planner_cookie)
        self.assertEqual(st, 200, detail_view)
        synced = next(f for f in detail_view['feedbacks'] if f['externalId'] == 'OPS-001')
        self.assertEqual(synced['source'], 'ops')
        self.assertEqual(synced['submittedBy'], 'ops')
        self.assertEqual(synced['submittedByName'], '张三')
        self.assertTrue(synced['syncedAt'])
        self.assertEqual(synced['status'], 'pending')
        self.assertEqual(synced['suggestedRating'], 'A')

        st, data = self._feedback(product_id, version_id, 'DIM-01', '运营账号直提', cookie=self.operator_cookie)
        self.assertEqual(st, 403, data)
        st, manual = self._feedback(product_id, version_id, 'DIM-01', '企划代录的反馈')
        self.assertEqual(st, 201, manual)
        self.assertEqual(manual['source'], 'manual')
        self.assertEqual(manual['externalId'], '')
        self.assertEqual(manual['submittedByName'], '企划测试员')

        st, data, _ = self._ops_sync([items[0]])
        self.assertEqual(st, 200, data)
        self.assertEqual((data['created'], data['updated'], data['unchanged'], data['skipped'], data['failed']),
                         (0, 0, 1, 0, 0))

        changed = dict(items[0], content='客户要求补齐高端产品线与开放接口', suggestedRating='B')
        st, data, _ = self._ops_sync([changed])
        self.assertEqual(st, 200, data)
        self.assertEqual((data['created'], data['updated'], data['unchanged']), (0, 1, 0))
        self.assertEqual(data['results'][0]['feedbackId'], synced['id'])
        st, detail_view, _ = self.req('GET', f'/platform/v2/competitiveness/products/{product_id}',
                                      cookie=self.planner_cookie)
        updated = next(f for f in detail_view['feedbacks'] if f['id'] == synced['id'])
        self.assertEqual(updated['content'], '客户要求补齐高端产品线与开放接口')
        self.assertEqual(updated['suggestedRating'], 'B')
        self.assertEqual(updated['source'], 'ops')

        st, audit_data, _ = self.req('GET', f'/platform/v2/competitiveness/audit?productId={product_id}',
                                     cookie=self.admin_cookie)
        self.assertEqual(st, 200, audit_data)
        sync_rows = [row for row in audit_data['items'] if row['action'] == 'feedback_ops_sync']
        self.assertTrue(sync_rows)
        results = {row['detail'].get('result') for row in sync_rows}
        self.assertEqual(results, {'created', 'updated'})
        self.assertTrue(all(row['actor'] == 'ops' and row['actorName'] == 'ops-platform-test' for row in sync_rows))
        self.assertTrue(any(row['detail'].get('externalId') == 'OPS-001' for row in sync_rows))

        st, data, _ = self._ops_sync([dict(base, externalId='OPS-008')])
        self.assertEqual((st, data['created']), (200, 1), data)

        st, data, _ = self._ops_sync([items[0], dict(base, externalId='OPS-001')])
        self.assertEqual(st, 422, data)
        st, data, _ = self._ops_sync([{'dimensionId': 'DIM-01', 'content': '缺外部单号'}])
        self.assertEqual(st, 422, data)
        st, data, _ = self._ops_sync([dict(base, externalId='X' * 121)])
        self.assertEqual(st, 422, data)
        bulk = [dict(base, externalId=f'BULK-{i}', content='批量') for i in range(201)]
        st, data, _ = self._ops_sync(bulk)
        self.assertEqual(st, 422, data)

        os.environ.pop('QIHBG_OPS_TOKEN', None)
        try:
            fallback = dict(base, externalId='OPS-FALLBACK', content='管理员会话回退同步')
            st, data, _ = self.req('POST', '/platform/v2/competitiveness/ops/feedbacks/sync',
                                   {'items': [fallback]}, cookie=self.admin_cookie)
            self.assertEqual((st, data.get('created')), (200, 1), data)
            st, data, _ = self.req('POST', '/platform/v2/competitiveness/ops/feedbacks/sync',
                                   {'items': [fallback]}, cookie=self.planner_cookie)
            self.assertEqual(st, 401, data)
        finally:
            os.environ['QIHBG_OPS_TOKEN'] = 'ledger-ops-token'

    def test_ops_feedback_review_pull_and_locked_after_review(self):
        detail = self._create_product()
        product_id = detail['product']['id']
        version_id = detail['version']['id']
        st, manual = self._feedback(product_id, version_id, 'DIM-01', '企划代录的内部反馈')
        self.assertEqual(st, 201, manual)

        st, synced, _ = self._ops_sync([
            {'externalId': 'OPS-101', 'productId': product_id, 'versionId': version_id,
             'dimensionId': 'DIM-07', 'kind': 'competitor', 'content': '竞品已上多智能体联动',
             'suggestedRating': 'B'},
            {'externalId': 'OPS-102', 'productId': product_id, 'versionId': version_id,
             'dimensionId': 'DIM-12', 'kind': 'sales', 'content': '首次配置流程偏长'},
        ])
        self.assertEqual((st, synced['created']), (200, 2), synced)
        results = {item['externalId']: item['feedbackId'] for item in synced['results']}
        fb_101, fb_102 = results['OPS-101'], results['OPS-102']

        st, pulled, _ = self._ops_get('/ops/feedbacks')
        self.assertEqual(st, 200, pulled)
        self.assertEqual(pulled['count'], 0)
        self.assertEqual(pulled['items'], [])

        st, pulled, _ = self._ops_get('/ops/feedbacks?status=all')
        self.assertEqual(st, 200, pulled)
        self.assertEqual({item['externalId'] for item in pulled['items']}, {'OPS-101', 'OPS-102'})
        self.assertTrue(all(item['source'] == 'ops' for item in pulled['items']))

        st, pulled, _ = self._ops_get('/ops/feedbacks?status=pending')
        self.assertEqual(st, 200, pulled)
        self.assertEqual(pulled['count'], 2)

        st, reviewed, _ = self._review(fb_101, 'adopt_pool', '纳入下一版本需求池')
        self.assertEqual(st, 200, reviewed)

        st, pulled, _ = self._ops_get('/ops/feedbacks')
        self.assertEqual(st, 200, pulled)
        self.assertEqual(pulled['count'], 1)
        item = pulled['items'][0]
        self.assertEqual(item['externalId'], 'OPS-101')
        self.assertEqual(item['id'], fb_101)
        self.assertEqual(item['productName'], '教育一体机 E7')
        self.assertEqual(item['productModel'], 'E7-PRO')
        self.assertEqual(item['version'], 'V1.0')
        self.assertEqual(item['dimensionName'], 'AI 智慧力')
        self.assertEqual(item['status'], 'decided')
        self.assertEqual(item['review']['decision'], 'adopt_pool')
        self.assertEqual(item['review']['decisionLabel'], '进入需求池（择机升级）')
        self.assertEqual(item['review']['reason'], '纳入下一版本需求池')
        self.assertEqual(item['review']['reviewerName'], '企划测试员')
        self.assertEqual(item['source'], 'ops')

        st, data, _ = self._ops_sync([
            {'externalId': 'OPS-101', 'productId': product_id, 'versionId': version_id,
             'dimensionId': 'DIM-07', 'kind': 'competitor', 'content': '竞品已上多智能体联动与开放平台'},
        ])
        self.assertEqual(st, 200, data)
        self.assertEqual((data['created'], data['updated'], data['skipped']), (0, 0, 1))
        st, data, _ = self._ops_sync([
            {'externalId': 'OPS-101', 'productId': product_id, 'versionId': version_id,
             'dimensionId': 'DIM-07', 'kind': 'competitor', 'content': '竞品已上多智能体联动',
             'suggestedRating': 'B'},
        ])
        self.assertEqual(st, 200, data)
        self.assertEqual((data['created'], data['updated'], data['unchanged'], data['skipped']), (0, 0, 1, 0))

        st, pulled, _ = self._ops_get('/ops/feedbacks?status=all')
        kept = next(row for row in pulled['items'] if row['externalId'] == 'OPS-101')
        self.assertEqual(kept['content'], '竞品已上多智能体联动')
        self.assertEqual(kept['review']['decision'], 'adopt_pool')
        self.assertEqual(kept['content'], '竞品已上多智能体联动')
        self.assertEqual({row['externalId'] for row in pulled['items']}, {'OPS-101', 'OPS-102'})
        kept_102 = next(row for row in pulled['items'] if row['externalId'] == 'OPS-102')
        self.assertEqual(kept_102['id'], fb_102)
        self.assertEqual(kept_102['status'], 'pending')

        st, pulled, _ = self._ops_get('/ops/feedbacks?status=all&since=2099-01-01T00:00:00Z')
        self.assertEqual((st, pulled['count']), (200, 0))
        st, pulled, _ = self._ops_get(f"/ops/feedbacks?status=all&since={kept['updated']}")
        self.assertEqual(st, 200, pulled)
        self.assertIn('OPS-101', {row['externalId'] for row in pulled['items']})

        for bad in ('/ops/feedbacks?status=bad', '/ops/feedbacks?limit=0', '/ops/feedbacks?limit=201',
                    '/ops/feedbacks?since=not-a-time'):
            st, data, _ = self._ops_get(bad)
            self.assertEqual(st, 422, (bad, data))
        st, data, _ = self._ops_get('/ops/feedbacks', token='wrong-token')
        self.assertEqual(st, 401, data)
        st, data, _ = self.req('GET', '/platform/v2/competitiveness/ops/feedbacks', cookie=self.planner_cookie)
        self.assertEqual(st, 401, data)

    def test_ops_ledger_readonly_endpoints(self):
        detail = self._create_product()
        product_id = detail['product']['id']
        version_id = detail['version']['id']
        st, saved = self._baseline(product_id, version_id, [
            {'dimensionId': 'DIM-01', 'rating': 'A', 'benchmark': '竞品 X', 'rationale': '产品线完整'},
            {'dimensionId': 'DIM-08', 'rating': 'B', 'rationale': '价格略高但渠道稳定'},
        ])
        self.assertEqual(st, 200, saved)

        st, data, _ = self.req('GET', '/platform/v2/competitiveness/ops/ledger/products')
        self.assertEqual(st, 401, data)
        st, listing, _ = self.req('GET', '/platform/v2/competitiveness/ops/ledger/products?q=%E6%95%99%E8%82%B2',
                                  extra_headers=self.ops_headers)
        self.assertEqual(st, 200, listing)
        self.assertEqual(len(listing['items']), 1)
        listed = listing['items'][0]
        self.assertEqual(listed['id'], product_id)
        self.assertEqual(len(listed['versions']), 1)
        self.assertEqual(listed['versions'][0]['id'], version_id)
        self.assertEqual(listed['versions'][0]['grade'], 'A')
        self.assertIsNotNone(listed['versions'][0]['score'])
        self.assertTrue(listed['versions'][0]['updated'])
        st, empty, _ = self.req('GET', '/platform/v2/competitiveness/ops/ledger/products?q=%E4%B8%8D%E5%AD%98%E5%9C%A8%E7%9A%84%E4%BA%A7%E5%93%81',
                                extra_headers=self.ops_headers)
        self.assertEqual((st, empty['items']), (200, []))

        st, ledger, _ = self.req('GET', f'/platform/v2/competitiveness/ops/ledger/products/{product_id}',
                                 extra_headers=self.ops_headers)
        self.assertEqual(st, 200, ledger)
        self.assertEqual(ledger['product']['name'], '教育一体机 E7')
        self.assertEqual(ledger['version']['id'], version_id)
        self.assertEqual(ledger['version']['grade'], 'A')
        self.assertEqual(ledger['version']['score'], ledger['version']['scores']['current']['score'])
        self.assertEqual(len(ledger['dimensions']), 12)
        dims = {row['dimensionId']: row for row in ledger['dimensions']}
        self.assertEqual(dims['DIM-01']['baseline']['rating'], 'A')
        self.assertEqual(dims['DIM-01']['baseline']['benchmark'], '竞品 X')
        self.assertEqual(dims['DIM-01']['current']['rating'], 'A')
        self.assertIsInstance(dims['DIM-01']['gaps'], list)
        self.assertEqual(dims['DIM-08']['current']['costBand'], '优势')

        st, v2, _ = self.req('POST', f'/platform/v2/competitiveness/products/{product_id}/versions',
                             {'version': 'V2.0'}, cookie=self.planner_cookie)
        self.assertEqual(st, 201, v2)
        latest_id = v2['version']['id']
        st, ledger2, _ = self.req('GET', f'/platform/v2/competitiveness/ops/ledger/products/{product_id}',
                                  extra_headers=self.ops_headers)
        self.assertEqual(st, 200, ledger2)
        self.assertEqual(ledger2['version']['id'], latest_id)
        self.assertEqual(ledger2['version']['version'], 'V2.0')
        self.assertEqual({row['version'] for row in ledger2['versions']}, {'V1.0', 'V2.0'})
        st, ledger_old, _ = self.req(
            'GET', f'/platform/v2/competitiveness/ops/ledger/products/{product_id}?versionId={version_id}',
            extra_headers=self.ops_headers,
        )
        self.assertEqual(st, 200, ledger_old)
        self.assertEqual(ledger_old['version']['version'], 'V1.0')

        st, data, _ = self.req('GET', f'/platform/v2/competitiveness/ops/ledger/products/{"f" * 32}',
                               extra_headers=self.ops_headers)
        self.assertEqual(st, 404, data)
        st, data, _ = self.req(
            'GET', f'/platform/v2/competitiveness/ops/ledger/products/{product_id}?versionId={"e" * 32}',
            extra_headers=self.ops_headers,
        )
        self.assertEqual(st, 404, data)
        st, data, _ = self.req('POST', '/platform/v2/competitiveness/ops/ledger/products',
                               {'name': '不允许写入'}, extra_headers=self.ops_headers)
        self.assertEqual(st, 404, data)
        st, data, _ = self.req('DELETE', f'/platform/v2/competitiveness/ops/ledger/products/{product_id}',
                               extra_headers=self.ops_headers)
        self.assertEqual(st, 404, data)


if __name__ == '__main__':
    unittest.main()
