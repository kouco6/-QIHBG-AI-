"""AI 能力平台并入 V2.0：发布审核 / 记忆 / 站内消息 / 评论点赞。

本文件独立于 test_hub.py（不继承其测试类，避免 unittest 重复收集），
但复用它的 skill_zip / Server 构造模式与 backend sys.path 注入。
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

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from http_server import Server
from identity import Identity
from hub_store import HubStore, HubError


def accounts():
    return (
        {"id": "a" * 32, "name": "管理员", "role": "admin", "login": "admin"},
        {"id": "b" * 32, "name": "作者", "role": "user", "login": "author"},
        {"id": "c" * 32, "name": "访客", "role": "user", "login": "guest"},
    )


class HubSocialUnitTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-hub-social-unit-")
        self.store = HubStore(Path(self.tmp.name))
        self.admin, self.author, self.guest = accounts()

    def tearDown(self):
        self.tmp.cleanup()

    def published(self, name="demo-pkg", version="1.0.0", extra=None):
        pkg, err = self.store.import_package(skill_zip(name, version, extra=extra), self.author)
        self.assertFalse(err, err)
        req = self.store.publish_request(self.author, name, {})
        self.store.publish_review(self.admin, req["id"], "approve", "通过", req["version_id"])
        return pkg

    # ---- 发布审核与广场冻结版本 ----
    def test_01_publish_flow_freezes_guest_version(self):
        pkg, err = self.store.import_package(skill_zip("frozen-pkg", "1.0.0"), self.author)
        self.assertFalse(err, err)
        self.assertEqual(pkg["publish_status"], "private")
        with self.assertRaises(HubError) as ctx:
            self.store.detail(self.guest, "frozen-pkg")
        self.assertEqual(ctx.exception.status, 403)

        req = self.store.publish_request(self.author, "frozen-pkg", {"note": "请审核"})
        self.assertEqual(req["kind"], "publish")
        self.assertEqual(len(self.store.publish_pending()), 1)
        self.store.publish_review(self.admin, req["id"], "approve", "通过", req["version_id"])
        detail = self.store.detail(self.guest, "frozen-pkg")
        self.assertEqual(detail["publish_status"], "published")
        self.assertTrue(detail["published_version_id"])

        # 作者继续迭代：广场访客仍拿冻结版，作者拿最新版
        self.store.import_package(
            skill_zip("frozen-pkg", "1.0.1", extra={"new.txt": "changed"}), self.author)
        self.assertIn("1.0.0", self.store.download(self.guest, "frozen-pkg")[1])
        self.assertIn("1.0.1", self.store.download(self.author, "frozen-pkg")[1])
        req2 = self.store.publish_request(self.author, "frozen-pkg", {})
        self.assertEqual(req2["kind"], "update")

    def test_02_reject_then_resubmit(self):
        pkg, _ = self.store.import_package(skill_zip("reject-pkg", "1.0.0"), self.author)
        req = self.store.publish_request(self.author, pkg["name"], {})
        self.store.publish_review(self.admin, req["id"], "reject", "说明不足", req["version_id"])
        self.assertEqual(self.store.workspace(self.author)[0]["publish_status"], "rejected")
        self.assertIn("说明不足", self.store.workspace(self.author)[0]["reject_note"])
        kinds = [n["kind"] for n in self.store.notifications(self.author)["items"]]
        self.assertIn("review_rejected", kinds)
        req2 = self.store.publish_request(self.author, pkg["name"], {})
        self.store.publish_review(self.admin, req2["id"], "approve", "补齐后通过", req2["version_id"])
        self.assertEqual(self.store.detail(self.guest, pkg["name"])["publish_status"], "published")
        self.assertEqual(len(self.store.publish_recent()), 2)

    def test_03_withdraw_back_to_private(self):
        self.published("withdraw-pkg")
        self.store.publish_withdraw(self.author, "withdraw-pkg")
        row = self.store.workspace(self.author)[0]
        self.assertEqual(row["publish_status"], "private")
        with self.store.db() as db:
            self.assertIsNone(db.execute("SELECT published_version_id FROM packages WHERE name=?",
                                         ("withdraw-pkg",)).fetchone()["published_version_id"])

    def test_04_pending_guard_and_owner_guard(self):
        pkg, _ = self.store.import_package(skill_zip("guard-pkg", "1.0.0"), self.author)
        self.store.publish_request(self.author, pkg["name"], {})
        with self.assertRaises(HubError) as ctx:
            self.store.publish_request(self.author, pkg["name"], {})
        self.assertEqual(ctx.exception.status, 400)
        with self.assertRaises(HubError) as ctx:
            self.store.publish_request(self.guest, pkg["name"], {})
        self.assertEqual(ctx.exception.status, 403)
        with self.assertRaises(HubError):
            self.store.publish_withdraw(self.guest, pkg["name"])

    def test_05_review_validation(self):
        pkg, _ = self.store.import_package(skill_zip("review-invalid", "1.0.0"), self.author)
        rid = self.store.publish_request(self.author, pkg["name"], {})["id"]
        with self.assertRaises(HubError):
            self.store.publish_review(self.admin, rid, "unknown", "", pkg["latest_version_id"])
        self.store.publish_review(self.admin, rid, "approve", "ok", pkg["latest_version_id"])
        with self.assertRaises(HubError) as ctx:
            self.store.publish_review(self.admin, rid, "approve", "重复", pkg["latest_version_id"])
        self.assertEqual(ctx.exception.status, 404)

    # ---- 评论 / 点赞 ----
    def test_06_interaction_requires_published(self):
        pkg, _ = self.store.import_package(skill_zip("private-social", "1.0.0"), self.author)
        with self.assertRaises(HubError) as ctx:
            self.store.add_comment(self.guest, pkg["name"], "不错")
        self.assertEqual(ctx.exception.status, 403)
        with self.assertRaises(HubError):
            self.store.toggle_like(self.guest, pkg["name"])

    def test_07_comment_soft_delete_and_permissions(self):
        self.published("comment-pkg")
        c = self.store.add_comment(self.guest, "comment-pkg", "很好用")
        social = self.store.social_detail(self.guest, "comment-pkg")
        self.assertEqual(social["comment_count"], 1)
        self.assertEqual(len(social["comments"]), 1)
        with self.assertRaises(HubError) as ctx:
            self.store.delete_comment(self.author, c["id"])   # 非本人、非管理员
        self.assertEqual(ctx.exception.status, 403)
        self.store.delete_comment(self.guest, c["id"])
        self.assertEqual(self.store.social_detail(self.guest, "comment-pkg")["comment_count"], 0)
        with self.assertRaises(HubError):
            self.store.add_comment(self.guest, "comment-pkg", "x")      # 太短
        with self.assertRaises(HubError):
            self.store.add_comment(self.guest, "comment-pkg", "字" * 501)  # 太长

    def test_08_like_toggle_dedup_and_no_self_notify(self):
        self.published("like-pkg")
        first = self.store.toggle_like(self.guest, "like-pkg")
        self.assertTrue(first["liked"] and first["count"] == 1)
        self.assertFalse(self.store.toggle_like(self.guest, "like-pkg")["liked"])
        self.assertTrue(self.store.toggle_like(self.guest, "like-pkg")["liked"])
        likes = [n for n in self.store.notifications(self.author)["items"] if n["kind"] == "like"]
        self.assertEqual(len(likes), 1, "反复 toggle 只能产生一条未读点赞消息")
        # 作者给自己点赞：自己不通知自己
        self.store.toggle_like(self.author, "like-pkg")
        likes2 = [n for n in self.store.notifications(self.author)["items"] if n["kind"] == "like"]
        self.assertEqual(len(likes2), 1)
        self.assertTrue(self.store.social_detail(self.guest, "like-pkg")["liked"])
        self.assertEqual(self.store.social_detail(self.guest, "like-pkg")["like_count"], 2)

    # ---- 站内消息 ----
    def test_09_notifications_isolation_and_read(self):
        self.published("notify-pkg")
        self.store.add_comment(self.guest, "notify-pkg", "留个言")
        notes = self.store.notifications(self.author)
        kinds = {n["kind"] for n in notes["items"]}
        self.assertEqual(kinds, {"review_passed", "comment"})
        self.assertEqual(notes["unread"], 2)
        self.assertEqual(self.store.notifications(self.guest)["items"], [])
        mid = notes["items"][0]["id"]
        self.assertEqual(self.store.notification_mark(self.guest, mid)["updated"], 0)
        self.assertEqual(self.store.notification_mark(self.author, mid)["updated"], 1)
        self.assertEqual(self.store.notifications(self.author)["unread"], 1)
        self.assertIn("#hub/notify-pkg", notes["items"][0]["link"])
        self.assertEqual(len(self.store.notifications(self.author, box="unread")["items"]), 1)
        self.store.notification_mark(self.author, all=True)
        self.assertEqual(self.store.notifications(self.author)["unread"], 0)
        self.store.notification_delete(self.author, mid)
        with self.assertRaises(HubError):
            self.store.notification_delete(self.guest, mid)

    # ---- 记忆 ----
    def test_10_memory_profiles_crud_and_isolation(self):
        p = self.store.memory_profile_create(self.author, {"name": "鸿蒙项目", "scope": "project"})
        self.assertEqual(len(self.store.memory_profiles(self.author)), 1)
        with self.assertRaises(HubError):
            self.store.memory_profile_create(self.author, {"name": "鸿蒙项目"})
        self.store.memory_profile_update(self.author, p["id"], {"name": "鸿蒙项目V2", "description": "说明"})
        self.assertEqual(self.store.memory_profiles(self.author)[0]["name"], "鸿蒙项目V2")
        self.assertEqual(self.store.memory_profiles(self.guest), [])
        with self.assertRaises(HubError) as ctx:
            self.store.memory_entries(self.guest, p["id"])
        self.assertEqual(ctx.exception.status, 404)
        self.store.memory_entry_add(self.author, p["id"], {"section": "long", "content": "条目"})
        self.store.memory_profile_delete(self.author, p["id"])
        self.assertEqual(self.store.memory_profiles(self.author), [])
        with self.assertRaises(HubError) as ctx:
            self.store.memory_entries(self.author, p["id"])
        self.assertEqual(ctx.exception.status, 404)

    def test_11_memory_entries_append_only(self):
        p = self.store.memory_profile_create(self.author, {"name": "日志测试"})
        long_e = self.store.memory_entry_add(self.author, p["id"], {"section": "long", "content": "长期"})
        self.assertIn("改写", self.store.memory_entry_update(
            self.author, p["id"], long_e["id"], "改写后的内容")["content"])
        daily = self.store.memory_entry_add(
            self.author, p["id"], {"section": "daily", "content": "日志", "entry_date": "2026-12-08"})
        self.assertEqual(daily["entry_date"], "2026-12-08")
        with self.assertRaises(HubError) as ctx:
            self.store.memory_entry_update(self.author, p["id"], daily["id"], "不允许")
        self.assertIn("只追加", str(ctx.exception))
        with self.assertRaises(HubError):
            self.store.memory_entry_add(self.author, p["id"],
                                        {"section": "daily", "content": "日志", "entry_date": "2026/12/08"})
        self.store.memory_entry_delete(self.author, p["id"], daily["id"])
        self.assertEqual(len(self.store.memory_entries(self.author, p["id"])), 1)

    def test_12_workspace_and_listing_visibility(self):
        self.published("visible-pkg")
        self.assertEqual(len(self.store.workspace(self.author)), 1)
        self.assertEqual(self.store.workspace(self.guest), [])
        self.assertEqual(len(self.store.listing(self.guest)), 1)
        self.assertEqual(len(self.store.listing(self.admin)), 1)


class HubSocialHTTPTests(unittest.TestCase):
    """真实 Server + 平台会话：审核 / 互动 / 消息 / 记忆的 HTTP 闭环。"""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-hub-social-http-")
        data = Path(self.tmp.name)
        self.identity = Identity(data / "identity.sqlite3")
        password, salt = secrets.token_urlsafe(20), secrets.token_hex(16)
        self.identity.bootstrap("audit", "合成管理员", salt,
                                self.identity.password_hash(password, salt), "v2-hub-social")
        self.token, _ = self.identity.login("audit", password, False)
        self.identity.change_password(self.token, password, password + "-new")
        self.token, _ = self.identity.login("audit", password + "-new", False)
        self.identity.create_account(self.token, {
            "login": "member", "name": "成员", "role": "user", "tags": ["企划"],
            "active": True, "password": "member-pass-123"}, lambda login, name, prev: prev or "hub-" + login)
        with self.identity.db() as db:
            row = db.execute("SELECT id FROM account WHERE login='member'").fetchone()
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

    def jbody(self, obj):
        return json.dumps(obj, ensure_ascii=False).encode("utf-8")

    def json_post(self, path, obj, token):
        st, _, body = self.request(path, "POST", token, self.jbody(obj), ctype="application/json")
        return st, json.loads(body)

    def make_published(self, name, token):
        st, _, body = self.request(PREFIX + "/upload", "POST", token,
                                   skill_zip(name, "1.0.0"), ctype="application/zip")
        self.assertEqual(st, 200, body)
        st, data = self.json_post(PREFIX + "/publish/request", {"name": name}, token)
        self.assertEqual(st, 200, data)
        st, _, body = self.request(PREFIX + "/publish/pending", "GET", self.token)
        self.assertEqual(st, 200, body)
        pending = json.loads(body)["items"][0]
        rid = pending["id"]
        st, data = self.json_post(PREFIX + "/publish/review",
                                  {"id": rid, "version_id": pending["version_id"], "action": "approve", "note": "通过"}, self.token)
        self.assertEqual(st, 200, data)
        return rid

    def test_13_http_all_new_routes_require_login(self):
        for path in ("/workspace", "/publish/pending", "/notifications",
                     "/memory/profiles", "/comments?name=x"):
            self.assertEqual(self.request(PREFIX + path)[0], 401, path)

    def test_14_http_publish_review_and_guest_download(self):
        name = "http-published"
        self.make_published(name, self.member_token)
        st, _, body = self.request(PREFIX + "/", "GET", self.member_token)
        self.assertEqual(st, 200)
        self.assertIn(name, [p["name"] for p in json.loads(body)["items"]])
        st, _, body = self.request(PREFIX + "/download/" + name, "GET", self.member_token)
        self.assertEqual(st, 200)
        self.assertTrue(body.startswith(b"PK"), "下载内容应为 zip")
        st, _, body = self.request(PREFIX + "/workspace", "GET", self.member_token)
        self.assertEqual(json.loads(body)["items"][0]["publish_status"], "published")

    def test_15_http_admin_only_gates(self):
        for path, obj in (("/publish/pending", None), ("/publish/review", {"id": 1, "action": "approve"}),
                          ("/update/list", None)):
            if obj is None:
                st = self.request(PREFIX + path, "GET", self.member_token)[0]
            else:
                st, _ = self.json_post(PREFIX + path, obj, self.member_token)
            self.assertEqual(st, 403, path)

    def test_16_http_comment_like_and_notifications(self):
        name = "http-social"
        self.make_published(name, self.member_token)
        # admin 作为另一个身份评论/点赞，作者（member）收消息
        st, data = self.json_post(PREFIX + "/comments", {"name": name, "content": "很好用"}, self.token)
        self.assertEqual(st, 200, data)
        cid = data["comment"]["id"]
        st, data = self.json_post(PREFIX + "/likes/toggle", {"name": name}, self.token)
        self.assertEqual(st, 200, data)
        self.assertTrue(data["liked"])
        st, _, body = self.request(PREFIX + "/comments?name=" + name, "GET", self.member_token)
        social = json.loads(body)
        self.assertEqual(social["comment_count"], 1)
        self.assertEqual(social["like_count"], 1)
        st, _, body = self.request(PREFIX + "/notifications", "GET", self.member_token)
        notes = json.loads(body)
        self.assertEqual(notes["unread"], 3)   # review_passed + comment + like
        kinds = {n["kind"] for n in notes["items"]}
        self.assertEqual(kinds, {"review_passed", "comment", "like"})
        st, data = self.json_post(PREFIX + "/notifications/read", {"id": notes["items"][0]["id"]}, self.member_token)
        self.assertEqual(data["updated"], 1)
        st, data = self.json_post(PREFIX + "/comments/delete", {"id": cid}, self.token)
        self.assertEqual(st, 200, data)
        st, _, body = self.request(PREFIX + "/comments?name=" + name, "GET", self.member_token)
        self.assertEqual(json.loads(body)["comment_count"], 0)
        st, data = self.json_post(PREFIX + "/notifications/read-all", {}, self.member_token)
        self.assertEqual(st, 200, data)

    def test_17_http_memory_crud(self):
        st, data = self.json_post(PREFIX + "/memory/profiles", {"name": "项目记忆", "scope": "project"}, self.member_token)
        self.assertEqual(st, 200, data)
        pid = data["profile"]["id"]
        st, data = self.json_post(PREFIX + "/memory/entries/add",
                                  {"profile": pid, "section": "long", "content": "长期记忆"}, self.member_token)
        self.assertEqual(st, 200, data)
        eid = data["entry"]["id"]
        st, data = self.json_post(PREFIX + "/memory/entries/edit",
                                  {"profile": pid, "id": eid, "content": "改写后"}, self.member_token)
        self.assertEqual(data["entry"]["content"], "改写后")
        st, data = self.json_post(PREFIX + "/memory/entries/add",
                                  {"profile": pid, "section": "daily", "content": "日志", "entry_date": "2026-12-08"},
                                  self.member_token)
        self.assertEqual(st, 200, data)
        did = data["entry"]["id"]
        st, _ = self.json_post(PREFIX + "/memory/entries/edit",
                               {"profile": pid, "id": did, "content": "不允许"}, self.member_token)
        self.assertEqual(st, 400)
        st, _, body = self.request(PREFIX + "/memory/entries?profile=%d" % pid, "GET", self.member_token)
        self.assertEqual(len(json.loads(body)["items"]), 2)
        # 管理员看不到别人的记忆身份
        st, _, body = self.request(PREFIX + "/memory/entries?profile=%d" % pid, "GET", self.token)
        self.assertEqual(st, 404)
        st, data = self.json_post(PREFIX + "/memory/profiles/delete", {"id": pid}, self.member_token)
        self.assertEqual(st, 200, data)


if __name__ == "__main__":
    unittest.main()
