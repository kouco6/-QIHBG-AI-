"""Department knowledge base: ACL, cost isolation, approved-final ingest and search."""
import http.client
import json
import secrets
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from http_server import Server
from identity import Identity
from knowledge import KnowledgeError, KnowledgeStore, COST_SPACE, route_space

PREFIX = "/platform/knowledge"
ADMIN = {"id": "a" * 32, "name": "管理员", "role": "admin", "login": "admin", "must_change_password": False}
USER = {"id": "b" * 32, "name": "小王", "role": "user", "login": "wang", "must_change_password": False}
OTHER = {"id": "c" * 32, "name": "小李", "role": "user", "login": "li", "must_change_password": False}


def ingest_payload(**kw):
    value = {
        "sourceSystem": "qihbg", "sourceKind": "research", "sourceRef": "research-1",
        "sourceVersion": "V1.0", "sourceHash": "hash-1", "approvalRef": "review-1",
        "approvedBy": "reviewer-a", "approvedAt": "2026-12-25T02:00:00Z",
        "title": "教育一体机 E7 行业调研终版", "docType": "document",
        "content": "低延迟投屏与 AI 语音交互是教育一体机的核心机会点。",
    }
    value.update(kw)
    return value


class KnowledgeStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-kb-unit-")
        self.store = KnowledgeStore(Path(self.tmp.name))
        self.admin = dict(ADMIN)
        self.user = dict(USER)
        self.other = dict(OTHER)

    def tearDown(self):
        self.tmp.cleanup()

    def test_seeded_spaces_and_cost_space_hidden_by_default(self):
        meta = self.store.meta(self.user)
        self.assertEqual([s["key"] for s in meta["spaces"]],
                         ["product", "competitor", "market", "policy", "planning"])
        self.assertNotIn(COST_SPACE, [s["key"] for s in self.store.meta(self.admin)["spaces"]])
        self.assertEqual(len(self.store.meta(self.admin)["spaces"]), 5)

    def test_route_space(self):
        self.assertEqual(route_space("政策分析"), "policy")
        self.assertEqual(route_space("竞品与龙头分析"), "competitor")
        self.assertEqual(route_space("招投标分析"), "market")
        self.assertEqual(route_space("产品分析"), "product")
        self.assertEqual(route_space("规划与复盘"), "planning")
        self.assertEqual(route_space("BOM 与报价"), COST_SPACE)
        self.assertEqual(route_space("市场价格与报价策略"), COST_SPACE)

    def test_ingest_requires_approval_fields(self):
        for key in ("approvalRef", "sourceHash", "approvedBy", "approvedAt"):
            payload = ingest_payload()
            payload[key] = ""
            with self.assertRaises(KnowledgeError) as ctx:
                self.store.ingest_approved_final(payload)
            self.assertEqual(ctx.exception.status, 422)

    def test_ingest_idempotent_and_new_version(self):
        first = self.store.ingest_approved_final(ingest_payload(
            spaceKey="market", title="行业调研终版"))
        self.assertEqual(first["count"], 1)
        doc = first["documents"][0]
        self.assertFalse(doc["idempotent"])
        self.assertEqual(doc["status"], "published")
        self.assertEqual(doc["spaceKey"], "market")

        again = self.store.ingest_approved_final(ingest_payload(
            spaceKey="market", title="行业调研终版"))
        self.assertTrue(again["documents"][0]["idempotent"])
        self.assertEqual(again["documents"][0]["id"], doc["id"])

        v2 = self.store.ingest_approved_final(ingest_payload(
            spaceKey="market", title="行业调研终版 V2", sourceHash="hash-2",
            approvalRef="review-2", content="第二版终版新增 AI 实验室方案。"))
        self.assertFalse(v2["documents"][0]["idempotent"])
        self.assertEqual(v2["documents"][0]["id"], doc["id"])
        self.assertEqual(v2["documents"][0]["currentVersion"], 2)
        detail = self.store.get_document(self.user, doc["id"])
        self.assertEqual(detail["title"], "行业调研终版 V2")
        self.assertEqual(len(detail["versions"]), 2)
        self.assertEqual(self.store.get_version(self.user, doc["id"], 1)["content"],
                         "低延迟投屏与 AI 语音交互是教育一体机的核心机会点。")
        self.assertIn("AI 实验室方案", self.store.get_version(self.user, doc["id"], 2)["content"])

    def test_listing_search_and_only_published_visible(self):
        published = self.store.ingest_approved_final(ingest_payload(
            spaceKey="market", title="行业调研终版"))["documents"][0]
        pending = self.store.create_document(self.user, {
            "spaceKey": "market", "title": "市场资讯草稿", "content": "草稿内容不得公开检索。"})
        self.assertEqual(pending["status"], "pending")
        listing = self.store.list_documents(self.user)
        self.assertEqual([i["id"] for i in listing["items"]], [published["id"]])
        self.assertEqual(self.store.list_documents(self.user, q="草稿内容")["total"], 0)
        self.assertEqual(self.store.list_documents(self.admin, include_pending=True, q="草稿")["total"], 1)
        self.assertEqual(self.store.list_documents(self.admin, include_pending=True)["total"], 2)
        with self.assertRaises(KnowledgeError):
            self.store.list_documents(self.user, include_pending=True)
        with self.assertRaises(KnowledgeError):
            self.store.get_document(self.user, pending["id"])

        # trigram FTS for >=3 characters and LIKE fallback for shorter queries
        self.assertEqual(self.store.list_documents(self.user, q="低延迟投屏")["items"][0]["id"], published["id"])
        self.assertEqual(self.store.list_documents(self.user, q="低延")["items"][0]["id"], published["id"])
        self.assertEqual(self.store.list_documents(self.user, q='"低延迟"')["total"], 1)
        self.assertEqual(self.store.list_documents(self.user, q="100%")["total"], 0)
        self.assertEqual(self.store.list_documents(self.user, space="policy")["total"], 0)
        self.assertEqual(self.store.list_documents(self.user, space=COST_SPACE)["total"], 0)

        self.store.publish_document(self.admin, pending["id"])
        self.assertEqual(self.store.list_documents(self.user, q="草稿内容")["total"], 1)
        self.store.archive_document(self.admin, pending["id"])
        self.assertEqual(self.store.list_documents(self.user, q="草稿内容")["total"], 0)

    def test_upload_idempotency_and_permissions(self):
        first = self.store.create_document(self.user, {
            "spaceKey": "product", "title": "产品档案", "content": "E7 产品档案正文", "idempotencyKey": "u-1"})
        again = self.store.create_document(self.user, {
            "spaceKey": "product", "title": "重复提交", "content": "其他正文", "idempotencyKey": "u-1"})
        self.assertTrue(again["idempotent"])
        self.assertEqual(again["id"], first["id"])
        with self.assertRaises(KnowledgeError) as ctx:
            self.store.publish_document(self.user, first["id"])
        self.assertEqual(ctx.exception.status, 403)
        with self.assertRaises(KnowledgeError) as ctx:
            self.store.create_document(self.user, {
                "spaceKey": COST_SPACE, "title": "成本表", "content": "BOM 成本 123 元"})
        self.assertEqual(ctx.exception.status, 404)
        self.assertEqual(self.store.audit(self.admin)["items"][0]["action"], "upload")

    def test_cost_whitelist_isolation_and_audit_filter(self):
        payload = ingest_payload(
            sourceRef="planning-1", approvalRef="review-cost", sourceHash="hash-cost",
            title="E7 成本与定价终版", docType="cost_pricing",
            content="E7 BOM 成本与报价毛利数据，仅限授权人员。")
        cost_doc = self.store.ingest_approved_final(payload)["documents"][0]
        self.assertEqual(cost_doc["spaceKey"], COST_SPACE)

        # admin without explicit grant must not see cost content, search hits or cost audit
        for account in (self.admin, self.user):
            self.assertEqual(self.store.list_documents(account, q="BOM 成本")["total"], 0)
            self.assertEqual(self.store.list_documents(account, space=COST_SPACE)["total"], 0)
            with self.assertRaises(KnowledgeError) as ctx:
                self.store.get_document(account, cost_doc["id"])
            self.assertEqual(ctx.exception.status, 404)
            with self.assertRaises(KnowledgeError):
                self.store.get_version(account, cost_doc["id"], 1)
        self.assertEqual(self.store.audit(self.admin)["items"], [])
        self.assertFalse(any(i["spaceKey"] == COST_SPACE for i in self.store.audit(self.admin)["items"]))
        self.assertNotIn(COST_SPACE, [s["key"] for s in self.store.meta(self.admin)["spaces"]])

        # grant read to user -> sees document/search, cannot upload
        self.store.set_member(self.admin, COST_SPACE, {"accountId": self.user["id"], "action": "grant"})
        self.assertEqual(self.store.list_documents(self.user, q="BOM 成本")["total"], 1)
        self.assertIn(COST_SPACE, [s["key"] for s in self.store.meta(self.user)["spaces"]])
        detail = self.store.get_document(self.user, cost_doc["id"])
        self.assertIn("BOM 成本", detail["content"])
        with self.assertRaises(KnowledgeError):
            self.store.create_document(self.user, {
                "spaceKey": COST_SPACE, "title": "上传成本", "content": "报价数据"})
        self.assertEqual(self.store.list_documents(self.other, q="BOM 成本")["total"], 0)

        # admin still cannot read cost until explicitly granted; audit hides cost entries
        self.assertEqual(self.store.list_documents(self.admin, q="BOM 成本")["total"], 0)
        # grant write to user -> can upload pending cost doc
        self.store.set_member(self.admin, COST_SPACE, {
            "accountId": self.user["id"], "action": "grant", "permission": "write"})
        uploaded = self.store.create_document(self.user, {
            "spaceKey": COST_SPACE, "title": "报价补充", "content": "报价补充说明"})
        self.assertEqual(uploaded["status"], "pending")
        with self.assertRaises(KnowledgeError):
            self.store.publish_document(self.admin, uploaded["id"])  # admin not cost member
        self.store.set_member(self.admin, COST_SPACE, {"accountId": self.admin["id"], "action": "grant"})
        self.assertTrue(any(i["spaceKey"] == COST_SPACE for i in self.store.audit(self.admin)["items"]))
        self.assertEqual(self.store.list_documents(self.admin, q="BOM 成本")["total"], 1)
        self.assertEqual(self.store.publish_document(self.admin, uploaded["id"])["status"], "published")

        # revoke hides it again
        self.store.set_member(self.admin, COST_SPACE, {"accountId": self.admin["id"], "action": "revoke"})
        self.assertEqual(self.store.list_documents(self.admin, q="BOM 成本")["total"], 0)
        self.assertFalse(any(i["spaceKey"] == COST_SPACE for i in self.store.audit(self.admin)["items"]))
        with self.assertRaises(KnowledgeError):
            self.store.members(self.user, COST_SPACE)

    def test_meta_access_and_admin_status_filters(self):
        meta = self.store.meta(self.user)
        self.assertTrue(all(s["access"] == "write" for s in meta["spaces"]))
        admin_meta = self.store.meta(self.admin)
        self.assertTrue(admin_meta["isAdmin"])
        self.assertEqual(len(admin_meta["adminSpaceOptions"]), 6)
        self.assertNotIn("documentCount", admin_meta["adminSpaceOptions"][0])
        self.assertTrue(all("access" in s for s in meta["spaces"]))

        published = self.store.ingest_approved_final(ingest_payload(
            spaceKey="market", title="已发布终版"))["documents"][0]
        pending = self.store.create_document(self.user, {
            "spaceKey": "product", "title": "待审核草稿", "content": "待审核内容正文"})
        with self.assertRaises(KnowledgeError) as ctx:
            self.store.list_documents(self.user, status="pending")
        self.assertEqual(ctx.exception.status, 403)
        with self.assertRaises(KnowledgeError) as ctx:
            self.store.list_documents(self.admin, status="invalid")
        self.assertEqual(ctx.exception.status, 422)
        self.assertEqual(self.store.list_documents(self.user, status="published")["total"], 1)
        self.assertEqual([i["id"] for i in self.store.list_documents(self.admin, status="pending")["items"]],
                         [pending["id"]])
        self.assertEqual([i["id"] for i in self.store.list_documents(self.admin, status="archived")["items"]], [])
        self.assertEqual(self.store.list_documents(self.admin, include_pending=True)["total"], 2)
        self.assertEqual(self.store.list_documents(self.admin, status="published", q="待审核")["total"], 0)
        self.assertEqual(self.store.list_documents(self.admin, status="pending", q="待审核")["total"], 1)
        self.store.publish_document(self.admin, pending["id"])
        self.store.archive_document(self.admin, pending["id"])
        self.assertEqual([i["id"] for i in self.store.list_documents(self.admin, status="archived")["items"]],
                         [pending["id"]])
        self.assertEqual(self.store.list_documents(self.admin, status="pending")["total"], 0)

        self.store.set_member(self.admin, COST_SPACE, {"accountId": self.user["id"], "action": "grant"})
        cost_space = next(s for s in self.store.meta(self.user)["spaces"] if s["key"] == COST_SPACE)
        self.assertEqual(cost_space["access"], "read")
        self.store.set_member(self.admin, COST_SPACE, {
            "accountId": self.user["id"], "action": "grant", "permission": "write"})
        cost_space = next(s for s in self.store.meta(self.user)["spaces"] if s["key"] == COST_SPACE)
        self.assertEqual(cost_space["access"], "write")

    def test_mixed_final_splits_public_and_cost_parts(self):
        result = self.store.ingest_approved_final(ingest_payload(
            title="E7 综合终版", sections=[
                {"title": "政策分析", "category": "政策分析", "content": "教育信息化政策要求。"},
                {"title": "竞品分析", "category": "竞品分析", "content": "主流竞品对比。"},
                {"title": "成本与报价", "category": "成本", "content": "BOM 成本与报价明细。"},
            ]))
        by_space = {d["spaceKey"]: d for d in result["documents"]}
        self.assertEqual(set(by_space), {"policy", "competitor", COST_SPACE})
        self.assertEqual(by_space["policy"]["title"], "E7 综合终版 · 政策法规")
        self.assertEqual(self.store.list_documents(self.admin, q="教育信息化")["total"], 1)
        self.assertEqual(self.store.list_documents(self.admin, q="BOM 成本")["total"], 0)
        again = self.store.ingest_approved_final(ingest_payload(
            title="E7 综合终版", sections=[
                {"title": "政策分析", "category": "政策分析", "content": "教育信息化政策要求。"},
                {"title": "竞品分析", "category": "竞品分析", "content": "主流竞品对比。"},
                {"title": "成本与报价", "category": "成本", "content": "BOM 成本与报价明细。"},
            ]))
        self.assertTrue(all(d["idempotent"] for d in again["documents"]))


class KnowledgeHTTPTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-kb-http-")
        data = Path(self.tmp.name)
        self.identity = Identity(data / "identity.sqlite3")
        password, salt = secrets.token_urlsafe(20), secrets.token_hex(16)
        self.identity.bootstrap("audit", "合成管理员", salt,
                                self.identity.password_hash(password, salt), "v2-kb")
        self.token, _ = self.identity.login("audit", password, False)
        self.identity.change_password(self.token, password, password + "-new")
        self.token, _ = self.identity.login("audit", password + "-new", False)
        self.identity.create_account(self.token, {
            "login": "member", "name": "成员", "role": "user", "tags": ["企划"],
            "active": True, "password": "member-pass-123"}, lambda login, name, prev: prev or "kb-" + login)
        with self.identity.db() as db:
            row = db.execute("SELECT id FROM account WHERE login='member'").fetchone()
            self.member_id = row["id"]
            mp, ms = secrets.token_urlsafe(20), secrets.token_hex(16)
            db.execute("UPDATE account SET salt=?,password=?,must_change_password=0 WHERE id=?",
                       (ms, self.identity.password_hash(mp, ms), row["id"]))
        self.member_token, _ = self.identity.login("member", mp, False)
        self.server = Server(SimpleNamespace(port=0, data=data), self.identity, None)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.server.server_port

    def tearDown(self):
        self.server.shutdown(); self.server.server_close(); self.thread.join(); self.tmp.cleanup()

    def request(self, path, method="GET", token=None, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {}
        if token:
            headers["Cookie"] = "bg_platform_session=" + token
        if method in ("POST", "PATCH", "PUT", "DELETE"):
            headers["Content-Type"] = "application/json"
            headers["Origin"] = "http://127.0.0.1:%d" % self.port
        conn.request(method, path, body=body, headers=headers)
        response = conn.getresponse()
        result = response.status, dict(response.getheaders()), response.read()
        conn.close()
        return result

    def jbody(self, obj):
        return json.dumps(obj, ensure_ascii=False).encode("utf-8")

    def test_auth_meta_and_upload_publish_flow(self):
        status, _, _ = self.request(PREFIX + "/meta")
        self.assertEqual(status, 401)
        status, _, raw = self.request(PREFIX + "/meta", token=self.member_token)
        self.assertEqual(status, 200)
        meta = json.loads(raw)
        self.assertFalse(meta["isAdmin"])
        self.assertEqual(len(meta["spaces"]), 5)

        body = self.jbody({"spaceKey": "product", "title": "E7 使用文档",
                           "content": "E7 使用文档：开机、投屏与日常维护说明。"})
        status, _, raw = self.request(PREFIX + "/documents", "POST", self.member_token, body)
        self.assertEqual(status, 201, raw)
        doc_id = json.loads(raw)["id"]
        status, _, raw = self.request(PREFIX + "/documents?q=" + "%E6%8A%95%E5%B1%8F", token=self.member_token)
        self.assertEqual(json.loads(raw)["total"], 0)  # pending is not public
        status, _, raw = self.request(PREFIX + "/documents/" + doc_id + "/publish", "POST",
                                      self.member_token, self.jbody({}))
        self.assertEqual(status, 403)
        status, _, raw = self.request(PREFIX + "/documents/" + doc_id + "/publish", "POST",
                                      self.token, self.jbody({}))
        self.assertEqual(status, 200, raw)
        self.assertEqual(json.loads(raw)["status"], "published")
        status, _, raw = self.request(PREFIX + "/documents?q=" + "%E6%8A%95%E5%B1%8F", token=self.member_token)
        result = json.loads(raw)
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["items"][0]["id"], doc_id)
        status, _, raw = self.request(PREFIX + "/documents/" + doc_id, token=self.member_token)
        self.assertEqual(status, 200)
        self.assertIn("开机、投屏", json.loads(raw)["content"])
        status, _, _ = self.request(PREFIX + "/documents/" + "0" * 32, token=self.member_token)
        self.assertEqual(status, 404)

    def test_members_endpoint_and_cost_isolation(self):
        status, _, _ = self.request(PREFIX + "/spaces/" + COST_SPACE + "/members",
                                    token=self.member_token)
        self.assertEqual(status, 403)
        body = self.jbody({"accountId": self.member_id, "action": "grant", "permission": "read"})
        status, _, raw = self.request(PREFIX + "/spaces/" + COST_SPACE + "/members", "POST",
                                      self.token, body)
        self.assertEqual(status, 200, raw)
        self.assertEqual(len(json.loads(raw)["members"]), 1)
        status, _, raw = self.request(PREFIX + "/meta", token=self.member_token)
        self.assertIn(COST_SPACE, [s["key"] for s in json.loads(raw)["spaces"]])
        # admin without grant still does not see the cost space or its audit entries
        status, _, raw = self.request(PREFIX + "/meta", token=self.token)
        self.assertNotIn(COST_SPACE, [s["key"] for s in json.loads(raw)["spaces"]])
        status, _, raw = self.request(PREFIX + "/audit", token=self.token)
        self.assertEqual(status, 200)
        self.assertTrue(all(i["spaceKey"] != COST_SPACE for i in json.loads(raw)["items"]))


if __name__ == "__main__":
    unittest.main()
