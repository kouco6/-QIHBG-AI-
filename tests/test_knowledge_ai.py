"""Knowledge base AI Q&A / planning advice tests (permission retrieval, drafts, HTTP)."""
import http.client
import json
import os
import secrets
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from http_server import Server  # noqa: E402
from identity import Identity  # noqa: E402
from knowledge import COST_SPACE, KnowledgeError, KnowledgeStore  # noqa: E402
import knowledge_ai as kai  # noqa: E402

ADMIN = {"id": "a" * 32, "name": "管理员", "role": "admin", "login": "admin", "must_change_password": False}
USER = {"id": "b" * 32, "name": "小王", "role": "user", "login": "wang", "must_change_password": False}
OTHER = {"id": "c" * 32, "name": "小李", "role": "user", "login": "li", "must_change_password": False}


def chat_reply(content):
    return 200, {"choices": [{"message": {"role": "assistant", "content": content}}]}


class StubGateway:
    def __init__(self):
        self.requests = []
        self.responder = lambda body: chat_reply("根据知识库证据 [1]，结论如下 [2]。")
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _send(self, status, payload):
                raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self):
                if self.path.endswith("/models"):
                    self._send(200, {"data": [{"id": "stub-model"}]})
                else:
                    self._send(404, {"error": "not found"})

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                outer.requests.append({
                    "path": self.path,
                    "authorization": self.headers.get("Authorization", ""),
                    "body": body,
                })
                status, payload = outer.responder(body)
                self._send(status, payload)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.httpd.server_port}/v1"
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class KnowledgeAiTestBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-kb-ai-")
        self.data = Path(self.tmp.name)
        self.store = KnowledgeStore(self.data)
        self.stub = StubGateway()
        self._env = {key: os.environ.get(key) for key in (
            "QIHBG_MODEL_BASE_URL", "QIHBG_MODEL_API_KEY", "QIHBG_MODEL_NAME", "QIHBG_MODEL_TIMEOUT",
        )}
        os.environ["QIHBG_MODEL_BASE_URL"] = self.stub.url
        os.environ["QIHBG_MODEL_API_KEY"] = "test-key"
        os.environ["QIHBG_MODEL_NAME"] = "stub-model"
        os.environ["QIHBG_MODEL_TIMEOUT"] = "10"
        self._seed_documents()

    def tearDown(self):
        for key, value in self._env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        self.stub.stop()
        self.tmp.cleanup()

    def seed_doc(self, space, title, doc_type, content, actor=ADMIN, publish=True):
        card = self.store.create_document(actor, {
            "spaceKey": space, "title": title, "docType": doc_type,
            "content": content, "contentFormat": "markdown",
        })
        if publish:
            self.store.publish_document(ADMIN, card["id"])
        return card["id"]

    def _seed_documents(self):
        self.market_id = self.seed_doc(
            "market", "教育一体机市场洞察 2026", "market_info",
            "教育信息化市场持续增长，2026 年教育一体机招标项目增加，智慧教室需求提升。",
        )
        self.competitor_id = self.seed_doc(
            "competitor", "教育一体机竞品情报", "competitor_intel",
            "主要竞品与龙头企业均在布局交互白板，教育一体机竞品价格竞争激烈。",
        )
        self.policy_id = self.seed_doc(
            "policy", "教育数字化政策汇编", "policy",
            "教育数字化政策持续加码，智慧教室与交互白板采购政策明确。",
        )
        self.pending_id = self.seed_doc(
            "product", "未发布的教育一体机草稿", "product_profile",
            "未发布的草稿内容，不应被 AI 检索。", publish=False,
        )
        self.store.set_member(ADMIN, COST_SPACE, {"accountId": ADMIN["id"], "action": "grant", "permission": "write"})
        self.cost_id = self.seed_doc(
            COST_SPACE, "E7 成本与报价策略", "cost_pricing",
            "E7 整机 BOM 成本 12999 元，报价策略毛利率 35%。",
        )
        self.store.set_member(ADMIN, COST_SPACE, {"accountId": ADMIN["id"], "action": "revoke"})

    def wait_task(self, account, task_id, timeout=8.0):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            task = kai.get_task(self.store, account, task_id)
            if task["status"] in ("done", "error"):
                return task
            time.sleep(0.02)
        self.fail(f"AI task {task_id} did not finish in time")


class KnowledgeAiRetrievalTests(KnowledgeAiTestBase):
    def test_qa_retrieval_respects_acl_and_cost_space(self):
        task = kai.submit(self.store, USER, "qa", {
            "question": "E7 成本与报价策略是什么？",
        })
        done = self.wait_task(USER, task["id"])
        self.assertEqual(done["status"], "done", done)
        self.assertEqual(done["hitCount"], 0)
        self.assertEqual(done["citations"], [])
        self.assertTrue(done["result"]["gaps"])
        prompt = self.stub.requests[-1]["body"]["messages"][1]["content"]
        self.assertNotIn("12999", prompt)
        self.assertNotIn("《E7 成本与报价策略》", prompt)
        self.assertEqual(self.stub.requests[-1]["path"], "/v1/chat/completions")
        self.assertEqual(self.stub.requests[-1]["authorization"], "Bearer test-key")
        self.assertEqual(self.stub.requests[-1]["body"]["model"], "stub-model")

        self.store.set_member(ADMIN, COST_SPACE, {"accountId": USER["id"], "action": "grant", "permission": "read"})
        task2 = kai.submit(self.store, USER, "qa", {
            "question": "E7 成本与报价策略是什么？",
        })
        done2 = self.wait_task(USER, task2["id"])
        self.assertEqual(done2["status"], "done", done2)
        self.assertGreaterEqual(done2["hitCount"], 1)
        cost_items = [item for item in done2["citations"] if item["spaceKey"] == COST_SPACE]
        self.assertEqual(len(cost_items), 1)
        self.assertTrue(cost_items[0]["restricted"])
        self.assertEqual(cost_items[0]["documentId"], self.cost_id)
        authorized_prompt = self.stub.requests[-1]["body"]["messages"][1]["content"]
        self.assertIn("12999", authorized_prompt)
        self.assertIn("《E7 成本与报价策略》", authorized_prompt)
        self.assertEqual(done2["result"]["citedIndexes"], [1, 2] if done2["hitCount"] >= 2 else [1])

        admin_task = kai.submit(self.store, ADMIN, "qa", {
            "question": "E7 成本与报价策略是什么？",
        })
        admin_done = self.wait_task(ADMIN, admin_task["id"])
        self.assertEqual(admin_done["status"], "done")
        self.assertFalse(any(item["spaceKey"] == COST_SPACE for item in admin_done["citations"]))

    def test_plan_retrieval_excludes_pending_and_unauthorized_cost(self):
        task = kai.submit(self.store, USER, "qa", {
            "question": "教育行业下一代一体机应重点关注哪些政策、竞品和差异化方向？",
            "context": {"projectName": "E7 教育一体机企划", "sectionTitle": "市场洞察", "source": "planning-center"},
        })
        done = self.wait_task(USER, task["id"])
        self.assertEqual(done["status"], "done", done)
        ids = {item["documentId"] for item in done["citations"]}
        self.assertIn(self.policy_id, ids)
        self.assertIn(self.competitor_id, ids)
        self.assertIn(self.market_id, ids)
        self.assertNotIn(self.pending_id, ids)
        self.assertNotIn(self.cost_id, ids)
        self.assertTrue(all(item["spaceKey"] != COST_SPACE for item in done["citations"]))
        self.assertEqual(done["context"]["projectName"], "E7 教育一体机企划")
        self.assertEqual(done["model"], "stub-model")
        prompt = self.stub.requests[-1]["body"]["messages"][1]["content"]
        self.assertIn("E7 教育一体机企划", prompt)
        self.assertNotIn("未发布的教育一体机草稿", prompt)

    def test_cost_evidence_draft_goes_to_restricted_space(self):
        self.store.set_member(ADMIN, COST_SPACE, {"accountId": USER["id"], "action": "grant", "permission": "read"})
        task = kai.submit(self.store, USER, "qa", {"question": "E7 成本与报价策略是什么？"})
        done = self.wait_task(USER, task["id"])
        self.assertEqual(done["status"], "done", done)
        self.assertTrue(any(item["restricted"] for item in done["citations"]))

        with self.assertRaises(KnowledgeError) as ctx:
            kai.create_draft(self.store, USER, done["id"], {})
        self.assertEqual(ctx.exception.status, 403)

        self.store.set_member(ADMIN, COST_SPACE, {"accountId": USER["id"], "action": "grant", "permission": "write"})
        draft = kai.create_draft(self.store, USER, done["id"], {})
        self.assertFalse(draft["idempotent"])
        doc = draft["document"]
        self.assertEqual(doc["spaceKey"], COST_SPACE)
        self.assertEqual(doc["docType"], "cost_pricing")
        self.assertEqual(doc["status"], "pending")
        self.assertIn("（成本与定价）", doc["title"])
        self.assertIn("受限空间", doc["content"])
        doc_id = doc["id"]

        self.assertEqual(self.store.list_documents(ADMIN, space=COST_SPACE)["total"], 0)
        self.assertEqual(self.store.list_documents(OTHER, space="planning")["total"], 0)
        self.assertEqual(self.store.list_documents(OTHER, space=COST_SPACE)["total"], 0)

        self.store.set_member(ADMIN, COST_SPACE, {"accountId": ADMIN["id"], "action": "grant", "permission": "write"})
        pending = self.store.list_documents(ADMIN, space=COST_SPACE, status="pending")
        self.assertEqual([item["id"] for item in pending["items"]], [doc_id])
        published = self.store.publish_document(ADMIN, doc_id)
        self.assertEqual(published["status"], "published")
        self.store.set_member(ADMIN, COST_SPACE, {"accountId": ADMIN["id"], "action": "revoke"})

        self.assertIn("E7", self.store.get_document(USER, doc_id)["content"])
        with self.assertRaises(KnowledgeError) as ctx:
            self.store.get_document(OTHER, doc_id)
        self.assertEqual(ctx.exception.status, 404)
        self.assertEqual(self.store.list_documents(USER, space="planning")["total"], 0)

    def test_space_keys_scope_cannot_escape_permissions(self):
        task = kai.submit(self.store, USER, "qa", {
            "question": "教育一体机市场与成本",
            "spaceKeys": [COST_SPACE, "market"],
        })
        done = self.wait_task(USER, task["id"])
        self.assertEqual(done["status"], "done", done)
        spaces = {item["spaceKey"] for item in done["citations"]}
        self.assertTrue(spaces <= {"market"})
        self.assertTrue(spaces)

        task2 = kai.submit(self.store, USER, "qa", {
            "question": "教育一体机市场",
            "spaceKeys": [COST_SPACE],
        })
        done2 = self.wait_task(USER, task2["id"])
        self.assertEqual(done2["hitCount"], 0)
        self.assertEqual(done2["citations"], [])


class KnowledgeAiPlanTests(KnowledgeAiTestBase):
    def _plan_reply(self):
        self.stub.responder = lambda body: chat_reply(
            "```json\n"
            + json.dumps({
                "sections": [
                    {"title": "一、政策与合规窗口", "body": "教育数字化政策持续加码 [1]。"},
                    {"title": "二、竞品动向", "body": "竞品集中在交互白板 [2]。"},
                    {"title": "三、产品建议", "body": "建议强化低延迟书写体验 [3]。"},
                ],
                "gaps": ["缺少区域招标金额数据", "缺少成本授权证据"],
            }, ensure_ascii=False)
            + "\n```"
        )

    def test_plan_result_draft_idempotent_pending_then_publish(self):
        self._plan_reply()
        task = kai.submit(self.store, USER, "plan", {
            "question": "教育行业下一代一体机应关注哪些政策与竞品？",
            "context": {"projectName": "E7 教育一体机企划", "source": "planning-center"},
        })
        done = self.wait_task(USER, task["id"])
        self.assertEqual(done["status"], "done", done)
        self.assertEqual(len(done["result"]["sections"]), 3)
        self.assertEqual(done["result"]["sections"][0]["title"], "一、政策与合规窗口")
        self.assertIn("缺少区域招标金额数据", done["result"]["gaps"])
        self.assertEqual(done["result"]["citedIndexes"], [1, 2, 3])

        draft = kai.create_draft(self.store, USER, done["id"], {"title": "E7 AI 规划建议草稿"})
        self.assertFalse(draft["idempotent"])
        doc = draft["document"]
        doc_id = doc["id"]
        self.assertEqual(doc["status"], "pending")
        self.assertEqual(doc["spaceKey"], "planning")
        self.assertEqual(doc["docType"], "planning_archive")
        self.assertEqual(doc["sourceKind"], "ai_plan")
        self.assertEqual(doc["sourceSystem"], "qihbg-ai")
        self.assertEqual(doc["sourceRef"], done["id"])
        self.assertEqual(doc["title"], "E7 AI 规划建议草稿")
        for needle in ("## 一、政策与合规窗口", "## 知识缺口", "## 引用来源", "[1]", "[2]"):
            self.assertIn(needle, doc["content"])
        self.assertEqual(draft["task"]["draftDocumentId"], doc_id)

        again = kai.create_draft(self.store, USER, done["id"], {})
        self.assertTrue(again["idempotent"])
        self.assertEqual(again["document"]["id"], doc_id)
        with self.store.db() as db:
            count = db.execute("SELECT count(*) FROM kb_documents WHERE space_key='planning'").fetchone()[0]
        self.assertEqual(count, 1)

        with self.store.db() as db:
            pending = self.store.list_documents(ADMIN, space="planning", status="pending", db=db)
            self.assertEqual(pending["total"], 1)
            self.assertEqual(self.store.list_documents(USER, space="planning", db=db)["total"], 0)
        published = self.store.publish_document(ADMIN, doc_id)
        self.assertEqual(published["status"], "published")
        found = self.store.list_documents(USER, q="政策与合规窗口")
        self.assertIn(doc_id, [item["id"] for item in found["items"]])
        self.assertEqual(self.store.get_document(USER, doc_id)["sourceKind"], "ai_plan")
        audit = self.store.audit(ADMIN, 100)["items"]
        self.assertTrue(any(item["action"] == "ai_draft" and item["targetId"] == doc_id for item in audit))
        self.assertTrue(any(item["action"] == "ai_plan" and item["targetId"] == done["id"] for item in audit))

    def test_plan_markdown_fallback_and_gap(self):
        self.stub.responder = lambda body: chat_reply(
            "## 一、政策窗口\n\n教育数字化政策持续加码。\n\n## 二、后续节奏\n\n建议分两阶段推进。"
        )
        task = kai.submit(self.store, USER, "plan", {"question": "教育行业一体机政策规划建议"})
        done = self.wait_task(USER, task["id"])
        self.assertEqual(done["status"], "done", done)
        self.assertEqual([s["title"] for s in done["result"]["sections"]], ["一、政策窗口", "二、后续节奏"])
        self.assertEqual(done["result"]["citedIndexes"], [])
        self.assertTrue(any("未引用任何知识库证据" in gap for gap in done["result"]["gaps"]))

        empty = kai.submit(self.store, USER, "plan", {"question": "量子纠缠火星基地"})
        empty_done = self.wait_task(USER, empty["id"])
        self.assertEqual(empty_done["hitCount"], 0)
        self.assertTrue(any("暂未检索到" in gap for gap in empty_done["result"]["gaps"]))


class KnowledgeAiFailureTests(KnowledgeAiTestBase):
    def test_gateway_error_and_validation_and_ownership(self):
        self.stub.responder = lambda body: (500, {"error": "boom"})
        task = kai.submit(self.store, USER, "qa", {"question": "教育一体机政策"})
        done = self.wait_task(USER, task["id"])
        self.assertEqual(done["status"], "error")
        self.assertIn("AI 模型服务暂不可用", done["error"])
        self.assertEqual(done["citations"], [])
        with self.assertRaises(KnowledgeError) as ctx:
            kai.create_draft(self.store, USER, task["id"], {})
        self.assertEqual(ctx.exception.status, 409)

        with self.assertRaises(KnowledgeError) as ctx:
            kai.submit(self.store, USER, "qa", {"question": "   "})
        self.assertEqual(ctx.exception.status, 422)
        with self.assertRaises(KnowledgeError) as ctx:
            kai.submit(self.store, USER, "qa", {"question": "x" * 1001})
        self.assertEqual(ctx.exception.status, 422)
        with self.assertRaises(KnowledgeError) as ctx:
            kai.submit(self.store, USER, "qa", {"question": "ok", "context": "bad"})
        self.assertEqual(ctx.exception.status, 422)

        with self.assertRaises(KnowledgeError) as ctx:
            kai.get_task(self.store, OTHER, task["id"])
        self.assertEqual(ctx.exception.status, 404)
        with self.assertRaises(KnowledgeError) as ctx:
            kai.get_task(self.store, USER, "0" * 32)
        self.assertEqual(ctx.exception.status, 404)
        self.assertEqual(kai.list_tasks(self.store, OTHER, 10)["items"], [])

    def test_rate_limit_single_active_task_per_account(self):
        release = threading.Event()
        entered = threading.Event()

        def slow(body):
            entered.set()
            release.wait(4)
            return chat_reply("根据证据 [1]。")

        self.stub.responder = slow
        first = kai.submit(self.store, USER, "qa", {"question": "教育一体机政策"})
        self.assertTrue(entered.wait(3))
        with self.assertRaises(KnowledgeError) as ctx:
            kai.submit(self.store, USER, "qa", {"question": "教育一体机竞品"})
        self.assertEqual(ctx.exception.status, 429)
        release.set()
        done = self.wait_task(USER, first["id"])
        self.assertEqual(done["status"], "done", done)

    def test_model_discovery_when_name_missing(self):
        os.environ.pop("QIHBG_MODEL_NAME", None)
        task = kai.submit(self.store, USER, "qa", {"question": "教育一体机政策"})
        done = self.wait_task(USER, task["id"])
        self.assertEqual(done["status"], "done", done)
        self.assertEqual(done["model"], "stub-model")
        self.assertEqual(self.stub.requests[-1]["body"]["model"], "stub-model")


class KnowledgeAiHttpTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-kb-ai-http-")
        self.data = Path(self.tmp.name)
        self.stub = StubGateway()
        self.stub.responder = lambda body: chat_reply(
            json.dumps({
                "sections": [{"title": "一、政策窗口", "body": "教育数字化政策明确 [1]。"}],
                "gaps": ["待补充竞品价格信息"],
            }, ensure_ascii=False)
        )
        self._env = {key: os.environ.get(key) for key in (
            "QIHBG_MODEL_BASE_URL", "QIHBG_MODEL_API_KEY", "QIHBG_MODEL_NAME",
        )}
        os.environ["QIHBG_MODEL_BASE_URL"] = self.stub.url
        os.environ["QIHBG_MODEL_API_KEY"] = "http-test-key"
        os.environ["QIHBG_MODEL_NAME"] = "stub-model"

        self.identity = Identity(self.data / "identity.sqlite3")
        initial = secrets.token_urlsafe(20)
        password = secrets.token_urlsafe(20)
        salt = secrets.token_hex(16)
        self.identity.bootstrap("ai-admin", "知识库管理员", salt, self.identity.password_hash(initial, salt), "v2-admin")
        tok, _ = self.identity.login("ai-admin", initial, False)
        self.identity.change_password(tok, initial, password)
        admin_tok, _ = self.identity.login("ai-admin", password, False)
        self.admin_cookie = "bg_platform_session=" + admin_tok
        self.admin_id = self.identity.current(admin_tok)["id"]

        settings = SimpleNamespace(
            port=0, data=self.data,
            provision_account=lambda login, name, previous: previous or "v2-" + login,
        )
        self.server = Server(settings, self.identity, None)
        self.port = self.server.server_port
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

        st, _, _ = self.req("POST", "/platform/accounts", {
            "login": "ai-user", "name": "知识库用户", "password": "AiUser#20261225",
            "role": "user", "tags": ["企划"],
        }, cookie=self.admin_cookie)
        self.assertEqual(st, 201)
        u_tok, _ = self.identity.login("ai-user", "AiUser#20261225", False)
        self.identity.change_password(u_tok, "AiUser#20261225", "AiUserNew#20261225")
        u_tok2, _ = self.identity.login("ai-user", "AiUserNew#20261225", False)
        self.user_cookie = "bg_platform_session=" + u_tok2

        store = KnowledgeStore(self.data)
        doc = store.create_document({"id": self.admin_id, "name": "知识库管理员", "role": "admin", "must_change_password": False}, {
            "spaceKey": "policy", "title": "教育数字化政策", "docType": "policy",
            "content": "教育数字化政策持续加码，智慧教室采购政策明确。",
        })
        store.publish_document({"id": self.admin_id, "name": "知识库管理员", "role": "admin", "must_change_password": False}, doc["id"])

    def tearDown(self):
        for key, value in self._env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        self.stub.stop()
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def req(self, method, path, body=None, cookie=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        headers = {"Host": f"127.0.0.1:{self.port}"}
        if method not in ("GET", "HEAD"):
            headers["Origin"] = f"http://127.0.0.1:{self.port}"
        if cookie:
            headers["Cookie"] = cookie
        payload = None
        if body is not None:
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        try:
            conn.request(method, path, body=payload, headers=headers)
            resp = conn.getresponse()
            raw = resp.read()
            headers_in = dict(resp.getheaders())
            if "application/json" in headers_in.get("Content-Type", "") and raw:
                return resp.status, json.loads(raw.decode("utf-8")), headers_in
            return resp.status, raw, headers_in
        finally:
            conn.close()

    def test_http_qa_plan_draft_and_guards(self):
        st, body, _ = self.req("POST", "/platform/knowledge/ai/plan", {"question": "教育数字化政策有哪些？"}, cookie=None)
        self.assertEqual(st, 401)

        st, bad, _ = self.req("POST", "/platform/knowledge/ai/plan", {"question": ""}, cookie=self.user_cookie)
        self.assertEqual(st, 422, bad)

        st, task, _ = self.req("POST", "/platform/knowledge/ai/plan", {
            "question": "教育数字化政策有哪些？",
            "context": {"projectName": "E7 教育一体机企划", "sectionTitle": "政策与合规"},
        }, cookie=self.user_cookie)
        self.assertEqual(st, 202, task)
        self.assertIn(task["status"], ("queued", "running", "done"))
        deadline = time.monotonic() + 8
        done = task
        while time.monotonic() < deadline and done["status"] not in ("done", "error"):
            time.sleep(0.02)
            st, done, _ = self.req("GET", f"/platform/knowledge/ai/tasks/{task['id']}", cookie=self.user_cookie)
            self.assertEqual(st, 200, done)
        self.assertEqual(done["status"], "done", done)
        self.assertEqual(done["hitCount"], 1)
        self.assertEqual(done["citations"][0]["spaceKey"], "policy")
        self.assertEqual(done["result"]["sections"][0]["title"], "一、政策窗口")

        st, other, _ = self.req("GET", f"/platform/knowledge/ai/tasks/{task['id']}", cookie=self.admin_cookie)
        self.assertEqual(st, 404, other)
        st, missing, _ = self.req("GET", "/platform/knowledge/ai/tasks/not-a-task", cookie=self.user_cookie)
        self.assertEqual(st, 404, missing)

        st, listing, _ = self.req("GET", "/platform/knowledge/ai/tasks", cookie=self.user_cookie)
        self.assertEqual(st, 200, listing)
        self.assertEqual([item["id"] for item in listing["items"]], [task["id"]])

        st, draft, _ = self.req("POST", f"/platform/knowledge/ai/tasks/{task['id']}/draft", {"title": "政策 AI 草稿"}, cookie=self.user_cookie)
        self.assertEqual(st, 201, draft)
        doc_id = draft["document"]["id"]
        self.assertEqual(draft["document"]["status"], "pending")
        self.assertEqual(draft["document"]["sourceKind"], "ai_plan")

        st, again, _ = self.req("POST", f"/platform/knowledge/ai/tasks/{task['id']}/draft", {}, cookie=self.user_cookie)
        self.assertEqual(st, 201, again)
        self.assertTrue(again["idempotent"])
        self.assertEqual(again["document"]["id"], doc_id)

        st, pub, _ = self.req("POST", f"/platform/knowledge/documents/{doc_id}/publish", {}, cookie=self.admin_cookie)
        self.assertEqual(st, 200, pub)
        self.assertEqual(pub["status"], "published")
        st, docs, _ = self.req("GET", "/platform/knowledge/documents?space=planning", cookie=self.user_cookie)
        self.assertEqual(st, 200, docs)
        self.assertEqual(docs["total"], 1)
        self.assertEqual(docs["items"][0]["sourceKind"], "ai_plan")


if __name__ == "__main__":
    unittest.main()
