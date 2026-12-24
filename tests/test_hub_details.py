"""AI 能力平台并入 V2.0（补齐细节）：记忆导入导出 / 消息分页 / reviewer 角色。

独立文件，复用 test_hub_social 的 unit 身份与 HTTP Server 构造模式。
"""
import http.client
import json
import secrets
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace

from test_hub import PREFIX, skill_zip
from test_hub_social import accounts

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from http_server import Server
from identity import Identity
from hub_store import HubStore, HubError


class HubDetailsUnitTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-hub-details-unit-")
        self.store = HubStore(Path(self.tmp.name))
        self.admin, self.author, self.guest = accounts()

    def tearDown(self):
        self.tmp.cleanup()

    # ---- reviewer 角色 ----
    def test_01_reviewer_appoint_and_gate(self):
        self.assertFalse(self.store.can_review(self.guest))
        self.assertTrue(self.store.can_review(self.admin))  # admin 恒可审
        row = self.store.reviewer_appoint(self.admin, self.guest["id"], "审核员C")
        self.assertEqual(row["account_id"], self.guest["id"])
        self.assertTrue(self.store.can_review(self.guest))
        self.assertEqual(len(self.store.reviewer_list()), 1)
        with self.assertRaises(HubError) as ctx:
            self.store.reviewer_appoint(self.guest, "d" * 32)
        self.assertEqual(ctx.exception.status, 403)
        with self.assertRaises(HubError) as ctx:
            self.store.reviewer_revoke(self.guest, self.guest["id"])
        self.assertEqual(ctx.exception.status, 403)
        self.store.reviewer_revoke(self.admin, self.guest["id"])
        self.assertFalse(self.store.can_review(self.guest))
        with self.assertRaises(HubError):
            self.store.reviewer_revoke(self.admin, self.guest["id"])  # 重复撤销 404

    def test_02_reviewer_can_review_publish(self):
        pkg, err = self.store.import_package(skill_zip("rv-pkg", "1.0.0"), self.author)
        self.assertFalse(err)
        req = self.store.publish_request(self.author, "rv-pkg", {})
        self.store.reviewer_appoint(self.admin, self.guest["id"], "审核员C")
        # HTTP 门禁和审核写事务都核对审核员身份
        self.assertTrue(self.store.can_review(self.guest))
        res = self.store.publish_review(self.guest, req["id"], "approve", "审核员通过", req["version_id"])
        self.assertEqual(res["status"], "approved")
        self.assertEqual(self.store.detail(self.guest, "rv-pkg")["publish_status"], "published")
        self.assertEqual(self.store.publish_recent()[0]["reviewed_by"], self.guest["id"])

    # ---- 记忆导入导出 ----
    def test_03_parse_memory_text_rules(self):
        s = self.store
        # 日期文件名 → 整篇作为当日日志
        r = s.parse_memory_text("今天做了很多事", "2026-12-07.md")
        self.assertEqual(r, [("daily", "2026-12-07", "今天做了很多事")])
        # 多个 ## 分块，纯标题文档头丢弃
        r = s.parse_memory_text("# MEMORY\n\n## 甲\n内容甲\n\n## 乙\n内容乙", "MEMORY.md")
        self.assertEqual(len(r), 2)
        self.assertTrue(r[0][2].startswith("## 甲"))
        self.assertTrue(r[1][2].startswith("## 乙"))
        # 无 ## 标题 → 整篇一条
        r = s.parse_memory_text("普通文本没有标题", "note.txt")
        self.assertEqual(len(r), 1)
        self.assertEqual(r[0][0], "long")
        self.assertEqual(s.parse_memory_text("", "x.md"), [])

    def test_04_memory_import_export_roundtrip(self):
        p = self.store.memory_profile_create(self.author, {"name": "我的记忆"})
        items = [
            {"section": "long", "content": "## 偏好\n龙斌偏好表格输出"},
            {"section": "daily", "entry_date": "2026-12-08", "content": "今日完成合并"},
        ]
        r = self.store.memory_import(self.author, p["id"], items)
        self.assertEqual(r["imported"], 2)
        self.assertEqual(r["skipped"], 0)
        exp = self.store.memory_export(self.author, p["id"])
        self.assertTrue(exp["filename"].endswith(".md"))
        self.assertIn("## 长期记忆", exp["content"])
        self.assertIn("2026-12-08", exp["content"])
        self.assertIn("### 2026-12-08", exp["content"])
        self.assertEqual(exp["entry_count"], 2)
        allx = self.store.memory_export_all(self.author)
        self.assertEqual(allx["count"], 1)
        self.assertEqual(allx["profiles"][0]["content"], exp["content"])

    def test_05_memory_import_skip_invalid(self):
        p = self.store.memory_profile_create(self.author, {"name": "M"})
        r = self.store.memory_import(self.author, p["id"], [
            {"section": "long", "content": "有效"}, {"section": "long", "content": ""},
        ])
        self.assertEqual(r["imported"], 1)
        self.assertEqual(r["skipped"], 1)
        with self.assertRaises(HubError):
            self.store.memory_import(self.author, p["id"], [])

    def test_06_memory_import_isolation(self):
        p = self.store.memory_profile_create(self.author, {"name": "私密"})
        with self.assertRaises(HubError) as ctx:
            self.store.memory_import(self.guest, p["id"], [{"section": "long", "content": "越权"}])
        self.assertEqual(ctx.exception.status, 404)
        with self.assertRaises(HubError):
            self.store.memory_export(self.guest, p["id"])

    def test_07_parse_memory_zip(self):
        import io, zipfile
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("MEMORY.md", "## 甲\n内容甲\n## 乙\n内容乙")
            z.writestr("2026-12-08.md", "当日日志")
            z.writestr("bad/../evil.md", "恶意路径")  # 路径穿越跳过
            z.writestr("notes.txt", "普通笔记")
        items, warnings = self.store.parse_memory_zip(buf.getvalue())
        self.assertGreaterEqual(len(items), 4)  # 甲、乙、当日日志、普通笔记
        self.assertTrue(any("跳过非法路径" in w for w in warnings))
        items2, warnings2 = self.store.parse_memory_zip(b"not a zip")
        self.assertEqual(items2, [])
        self.assertTrue(warnings2)

    # ---- 消息分页 ----
    def test_08_notifications_paging(self):
        with self.store.db() as db:
            for i in range(5):
                self.store._notify(db, self.author["id"], "system", "消息%d" % i, link="#hub/x")
            self.store._notify(db, self.author["id"], "system", "自发消息", actor=self.author)
        p1 = self.store.notifications(self.author, limit=2, offset=0)
        self.assertEqual(len(p1["items"]), 2)
        self.assertEqual(p1["total"], 5)
        self.assertTrue(p1["has_more"])
        p2 = self.store.notifications(self.author, limit=2, offset=4)
        self.assertEqual(len(p2["items"]), 1)
        self.assertFalse(p2["has_more"])
        self.assertEqual(p1["unread"], 5)


class HubDetailsHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="v2-hub-details-http-")
        data = Path(cls.tmp.name)
        cls.identity = Identity(data / "id.sqlite3")
        password = "audit-pass-123"
        cls.identity.bootstrap("audit", "合成管理员", secrets.token_hex(16),
                               cls.identity.password_hash(password, secrets.token_hex(16)), "v2-hub-details")
        # bootstrap 用上面 hash 的固定 salt 不一致，直接重设
        with cls.identity.db() as db:
            salt = secrets.token_hex(16)
            db.execute("UPDATE account SET salt=?,password=?,must_change_password=0 WHERE login='audit'",
                       (salt, cls.identity.password_hash(password, salt)))
        cls.token, _ = cls.identity.login("audit", password, False)
        cls.identity.create_account(cls.token, {
            "login": "member", "name": "成员", "role": "user", "tags": ["企划"],
            "active": True, "password": "member-pass-123"}, lambda login, name, prev: prev or "hub-" + login)
        with cls.identity.db() as db:
            row = db.execute("SELECT id FROM account WHERE login='member'").fetchone()
            mp, ms = secrets.token_urlsafe(20), secrets.token_hex(16)
            db.execute("UPDATE account SET salt=?,password=?,must_change_password=0 WHERE id=?",
                       (ms, cls.identity.password_hash(mp, ms), row["id"]))
        cls.member_token, _ = cls.identity.login("member", mp, False)
        cls.server = Server(SimpleNamespace(port=0, data=data), cls.identity, None)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.port = cls.server.server_port

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown(); cls.server.server_close(); cls.thread.join(); cls.tmp.cleanup()

    def request(self, path, method="GET", token=None, body=None, ctype=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {}
        if token:
            headers["Cookie"] = "bg_platform_session=" + token
        if method in ("POST", "PATCH", "PUT", "DELETE"):
            headers["Content-Type"] = ctype or "application/json"
            headers["Origin"] = "http://127.0.0.1:%d" % self.port
        conn.request(method, path, body=body, headers=headers)
        response = conn.getresponse()
        result = response.status, dict(response.getheaders()), response.read()
        conn.close()
        return result

    def json_post(self, path, obj, token):
        st, _, body = self.request(path, "POST", token,
                                   json.dumps(obj, ensure_ascii=False).encode("utf-8"), ctype="application/json")
        return st, json.loads(body)

    def test_10_http_session_flags(self):
        st, _, body = self.request(PREFIX + "/session", "GET", self.token)
        self.assertEqual(st, 200)
        d = json.loads(body)
        self.assertTrue(d["is_admin"])
        self.assertTrue(d["can_review"])
        st, _, body = self.request(PREFIX + "/session", "GET", self.member_token)
        d = json.loads(body)
        self.assertFalse(d["is_admin"])
        self.assertFalse(d["can_review"])

    def test_11_http_reviewer_gate(self):
        # member 非审核员 → 审核接口 403
        self.assertEqual(self.request(PREFIX + "/publish/pending", "GET", self.member_token)[0], 403)
        # admin 任命 member 账号为审核员
        with self.identity.db() as db:
            mid = db.execute("SELECT id FROM account WHERE login='member'").fetchone()["id"]
        st, data = self.json_post(PREFIX + "/reviewers/appoint", {"account_id": mid, "display_name": "审核员M"}, self.token)
        self.assertEqual(st, 200, data)
        self.assertEqual(self.request(PREFIX + "/publish/pending", "GET", self.member_token)[0], 200)
        st, _, body = self.request(PREFIX + "/session", "GET", self.member_token)
        self.assertTrue(json.loads(body)["can_review"])
        # 审核员不能任命/碰更新包
        self.assertEqual(self.json_post(PREFIX + "/reviewers/appoint", {"account_id": "x" * 32}, self.member_token)[0], 403)
        self.assertEqual(self.request(PREFIX + "/update/list", "GET", self.member_token)[0], 403)
        # 撤销后即时失效
        st, data = self.json_post(PREFIX + "/reviewers/revoke", {"account_id": mid}, self.token)
        self.assertEqual(st, 200, data)
        self.assertEqual(self.request(PREFIX + "/publish/pending", "GET", self.member_token)[0], 403)

    def test_12_http_memory_import_export(self):
        st, data = self.json_post(PREFIX + "/memory/profiles", {"name": "导入测试"}, self.member_token)
        self.assertEqual(st, 200, data)
        pid = data["profile"]["id"]
        text = "# MEMORY\n\n## 偏好\n龙斌偏好表格\n\n## 项目\n鸿蒙项目"
        st, data = self.json_post(PREFIX + "/memory/import", {"profile": pid, "text": text}, self.member_token)
        self.assertEqual(st, 200, data)
        self.assertEqual(data["imported"], 2)
        st, _, body = self.request(PREFIX + "/memory/entries?profile=%d" % pid, "GET", self.member_token)
        self.assertEqual(len(json.loads(body)["items"]), 2)
        st, _, body = self.request(PREFIX + "/memory/export?profile=%d" % pid, "GET", self.member_token)
        self.assertEqual(st, 200)
        exp = json.loads(body)
        self.assertIn("## 偏好", exp["content"])
        self.assertTrue(exp["filename"].endswith(".md"))
        st, _, body = self.request(PREFIX + "/memory/export-all", "GET", self.member_token)
        self.assertEqual(json.loads(body)["count"], 1)
        # 别人的身份不能导入
        self.assertEqual(self.json_post(PREFIX + "/memory/import", {"profile": pid, "text": "x"}, self.token)[0], 404)

    def test_13_http_notifications_paging(self):
        # member 收几条消息（借评论/点赞触发），验证分页字段
        st, _, body = self.request(PREFIX + "/upload", "POST", self.member_token,
                                   skill_zip("paging-pkg", "1.0.0"), ctype="application/zip")
        self.assertEqual(st, 200, body)
        self.json_post(PREFIX + "/publish/request", {"name": "paging-pkg"}, self.member_token)
        st, _, body = self.request(PREFIX + "/publish/pending", "GET", self.token)
        pending = json.loads(body)["items"][0]
        rid = pending["id"]
        self.json_post(PREFIX + "/publish/review", {"id": rid, "version_id": pending["version_id"], "action": "approve"}, self.token)
        for i in range(4):
            self.json_post(PREFIX + "/comments", {"name": "paging-pkg", "content": "评论%d" % i}, self.token)
        st, _, body = self.request(PREFIX + "/notifications?limit=2&offset=0", "GET", self.member_token)
        d = json.loads(body)
        self.assertEqual(len(d["items"]), 2)
        self.assertIn("total", d)
        self.assertIn("has_more", d)
        self.assertTrue(d["has_more"])
        st, _, body = self.request(PREFIX + "/notifications?box=unread&limit=50", "GET", self.member_token)
        self.assertGreater(json.loads(body)["total"], 0)


if __name__ == "__main__":
    unittest.main()
