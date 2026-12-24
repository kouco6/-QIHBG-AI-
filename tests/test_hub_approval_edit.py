"""发布审核并入审核中心 + 资源信息编辑 + 上传新版本 回归测试。"""
import http.client
import io
import json
import os
import secrets
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from hub_store import HubStore, HubError
from identity import Identity
from http_server import Server

PREFIX = "/platform/hub"


def skill_zip(name, version, changelog=None, body="正文内容", display_name=None):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        fm = ("---\nname: %s\nversion: %s\ndisplay_name: %s\n"
              "description: 原始详细说明\nsummary: 原始简介\ncategory: 市场调研\n"
              "tags: 测试, 技能\n" % (name, version, display_name or (name + " 技能")))
        if changelog:
            fm += "changelog: %s\n" % changelog
        fm += "---\n# %s\n%s" % (name, body)
        z.writestr("%s/SKILL.md" % name, fm)
        z.writestr("%s/references/guide.md" % name, "参考文档")
    return buf.getvalue()


class HubApprovalEditStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-hub-approval-")
        self.store = HubStore(Path(self.tmp.name))
        self.admin = {"id": "a" * 32, "name": "管理员", "role": "admin", "login": "admin"}
        self.author = {"id": "b" * 32, "name": "作者", "role": "user", "login": "author"}
        self.other = {"id": "c" * 32, "name": "路人", "role": "user", "login": "other"}

    def tearDown(self):
        self.tmp.cleanup()

    def test_meta_hint_version_changelog_override_and_name_hint(self):
        pkg, err = self.store.import_package(skill_zip("hint-pkg", "1.0.0", changelog="初始"), self.author)
        self.assertFalse(err, err)
        pkg2, err = self.store.import_package(
            skill_zip("different-frontmatter-name", "1.0.0", body="新版正文"),
            self.author, meta_hint={"name": "hint-pkg", "version": "1.1.0", "changelog": "表单更新日志"})
        self.assertFalse(err, err)
        self.assertEqual(pkg2["name"], "hint-pkg")
        info = pkg2["_info"]
        self.assertEqual(info["version"], "1.1.0")
        self.assertTrue(info["is_update"])
        detail = self.store.detail(self.author, "hint-pkg")
        vers = {v["version"]: v for v in detail["versions"]}
        self.assertIn("1.1.0", vers)
        self.assertEqual(vers["1.1.0"]["changelog"], "表单更新日志")
        # 未指定版本时仍沿用 frontmatter 版本号
        pkg3, err = self.store.import_package(
            skill_zip("hint-pkg", "1.2.0", changelog="源包日志", body="第三版"), self.author)
        self.assertFalse(err, err)
        self.assertEqual(pkg3["_info"]["version"], "1.2.0")
        detail = self.store.detail(self.author, "hint-pkg")
        vers = {v["version"]: v for v in detail["versions"]}
        self.assertEqual(vers["1.2.0"]["changelog"], "源包日志")

    def test_pending_request_rebinds_to_new_version(self):
        pkg, err = self.store.import_package(skill_zip("rebind-pkg", "1.0.0", body="旧内容"), self.author)
        self.assertFalse(err, err)
        req = self.store.publish_request(self.author, "rebind-pkg", {})
        pkg2, err = self.store.import_package(skill_zip("rebind-pkg", "1.0.1", body="新内容"), self.author,
                                              meta_hint={"version": "1.0.1", "changelog": "修复问题"})
        self.assertFalse(err, err)
        row = [r for r in self.store.publish_pending() if r["id"] == req["id"]][0]
        self.assertEqual(row["cur_version"], "1.0.1")
        self.assertEqual(row["changelog"], "修复问题")
        self.store.publish_review(self.admin, req["id"], "approve", "ok", row["version_id"])
        detail = self.store.detail(self.author, "rebind-pkg")
        self.assertEqual(detail["publish_status"], "published")
        self.assertEqual(detail["view_version"]["version"], "1.0.1")
        self.assertEqual(detail["published_version_id"], pkg2["latest_version_id"])

    def test_withdraw_pending(self):
        self.store.import_package(skill_zip("wd-pkg", "1.0.0"), self.author)
        req = self.store.publish_request(self.author, "wd-pkg", {})
        res = self.store.publish_withdraw(self.author, "wd-pkg")
        self.assertTrue(res["ok"])
        detail = self.store.detail(self.author, "wd-pkg")
        self.assertEqual(detail["publish_status"], "private")
        self.assertEqual(self.store.publish_pending(), [])
        self.assertTrue(any(r["id"] == req["id"] and r["status"] == "withdrawn"
                            for r in self.store.publish_recent()))

        for fetch in (self.store.publish_review_detail, self.store.publish_review_download):
            with self.subTest(fetch=fetch.__name__):
                with self.assertRaises(HubError) as ctx:
                    fetch(req["id"])
                self.assertEqual(ctx.exception.status, 404)

    def test_file_access_ends_with_review(self):
        for action in ("approve", "reject"):
            name = "reviewed-" + action
            self.store.import_package(skill_zip(name, "1.0.0"), self.author)
            req = self.store.publish_request(self.author, name, {})
            self.store.publish_review(self.admin, req["id"], action, "说明", req["version_id"])
            for fetch in (self.store.publish_review_detail, self.store.publish_review_download):
                with self.assertRaises(HubError) as ctx:
                    fetch(req["id"])
                self.assertEqual(ctx.exception.status, 404)

    def test_review_checks_role_and_current_package_state(self):
        self.store.import_package(skill_zip("inconsistent", "1.0.0"), self.author)
        req = self.store.publish_request(self.author, "inconsistent", {})
        self.store.reviewer_appoint(self.admin, self.other["id"])
        self.store.reviewer_revoke(self.admin, self.other["id"])
        with self.assertRaises(HubError) as ctx:
            self.store.publish_review(self.other, req["id"], "reject", "说明", req["version_id"])
        self.assertEqual(ctx.exception.status, 403)
        with self.store.db() as db:
            db.execute("UPDATE packages SET publish_status='private' WHERE id=?", (req["package_id"],))
        with self.assertRaises(HubError) as ctx:
            self.store.publish_review(self.admin, req["id"], "approve", "", req["version_id"])
        self.assertEqual(ctx.exception.status, 404)

    def test_review_detail_and_download(self):
        self.store.import_package(skill_zip("detail-pkg", "1.0.0", body="入口正文"), self.author)
        req = self.store.publish_request(self.author, "detail-pkg", {"summary": "申请简介"})
        data = self.store.publish_review_detail(req["id"])
        self.assertEqual(data["request"]["pkg_name"], "detail-pkg")
        self.assertEqual(data["version"]["version"], "1.0.0")
        paths = [f["path"] for f in data["files"]]
        self.assertIn("detail-pkg/SKILL.md", paths)
        self.assertIn("detail-pkg/references/guide.md", paths)
        self.assertFalse(any(f["executable"] for f in data["files"]))
        self.assertEqual(data["preview"]["path"], "detail-pkg/SKILL.md")
        self.assertIn("入口正文", data["preview"]["content"])
        self.assertNotIn("file_path", data["version"])
        path, filename = self.store.publish_review_download(req["id"])
        self.assertTrue(os.path.isfile(path))
        self.assertEqual(filename, "detail-pkg-1.0.0.zip")
        with self.assertRaises(HubError) as ctx:
            self.store.publish_review_detail(9999)
        self.assertEqual(ctx.exception.status, 404)

    def test_package_edit_permissions_and_validation(self):
        self.store.import_package(skill_zip("edit-pkg", "1.0.0"), self.author)
        pkg = self.store.package_edit(self.author, "edit-pkg", {
            "display_name": "新显示名", "summary": "新简介", "description": "新详细说明",
            "category": "产品企划", "tags": "标签A, 标签A, 标签B", "platform": "linux"})
        self.assertEqual(pkg["display_name"], "新显示名")
        self.assertEqual(pkg["summary"], "新简介")
        self.assertEqual(pkg["description"], "新详细说明")
        self.assertEqual(pkg["category"], "产品企划")
        self.assertEqual(pkg["tags"], "标签A,标签B")
        self.assertIsNone(pkg["platform"])
        self.assertEqual(pkg["name"], "edit-pkg")
        pkg = self.store.package_edit(self.admin, "edit-pkg", {"display_name": "管理员改名"})
        self.assertEqual(pkg["display_name"], "管理员改名")
        with self.assertRaises(HubError) as ctx:
            self.store.package_edit(self.other, "edit-pkg", {"display_name": "越权"})
        self.assertEqual(ctx.exception.status, 403)
        with self.assertRaises(HubError) as ctx:
            self.store.package_edit(self.author, "edit-pkg", {"display_name": "   "})
        self.assertEqual(ctx.exception.status, 422)
        with self.assertRaises(HubError) as ctx:
            self.store.package_edit(self.author, "edit-pkg", {"category": "不存在分类"})
        self.assertEqual(ctx.exception.status, 422)
        with self.assertRaises(HubError) as ctx:
            self.store.package_edit(self.author, "no-such", {"display_name": "x"})
        self.assertEqual(ctx.exception.status, 404)

    def test_package_edit_tool_platform(self):
        tmp = Path(self.tmp.name) / "installer.exe"
        tmp.write_bytes(b"MZ-demo-installer")
        pkg, err = self.store.import_package(None, self.author, asset_type="tool", meta={
            "name": "demo-tool", "version": "1.0.0", "display_name": "演示工具",
            "description": "说明", "category": "效率提升", "platform": "windows",
            "tags": "工具", "summary": "工具简介", "file_ext": "exe"}, raw_path=str(tmp))
        self.assertFalse(err, err)
        pkg = self.store.package_edit(self.author, "demo-tool", {"platform": "windows,macos"})
        self.assertEqual(pkg["platform"], "windows,macos")
        with self.assertRaises(HubError) as ctx:
            self.store.package_edit(self.author, "demo-tool", {"platform": "windows,plan9"})
        self.assertEqual(ctx.exception.status, 422)
        with self.assertRaises(HubError) as ctx:
            self.store.package_edit(self.author, "demo-tool", {"platform": " , "})
        self.assertEqual(ctx.exception.status, 422)


class HubApprovalEditHttpTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-hub-approval-http-")
        data = Path(self.tmp.name)
        self.identity = Identity(data / "identity.sqlite3")
        password, salt = secrets.token_urlsafe(20), secrets.token_hex(16)
        self.identity.bootstrap("audit", "合成管理员", salt,
                                self.identity.password_hash(password, salt), "v2-hub-approval")
        self.token, _ = self.identity.login("audit", password, False)
        self.identity.change_password(self.token, password, password + "-new")
        self.token, _ = self.identity.login("audit", password + "-new", False)
        self.identity.create_account(self.token, {
            "login": "member", "name": "成员", "role": "user", "tags": ["企划"],
            "active": True, "password": "member-pass-123"},
            lambda login, name, prev: prev or "hub-" + login)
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
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.tmp.cleanup()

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
                                   json.dumps(obj, ensure_ascii=False).encode("utf-8"),
                                   ctype="application/json")
        return st, json.loads(body)

    def test_upload_new_version_query_hint(self):
        st, _, body = self.request(PREFIX + "/upload", "POST", self.member_token,
                                   skill_zip("http-edit", "1.0.0", body="旧内容"), ctype="application/zip")
        self.assertEqual(st, 200, body)
        # 表单显式指定名称/版本/更新日志，覆盖 frontmatter
        st, _, body = self.request(
            PREFIX + "/upload?name=http-edit&version=1.1.0&changelog=%E8%A1%A8%E5%8D%95%E6%97%A5%E5%BF%97",
            "POST", self.member_token,
            skill_zip("other-frontmatter", "1.0.0", body="新内容"), ctype="application/zip")
        self.assertEqual(st, 200, body)
        data = json.loads(body)
        self.assertTrue(data["ok"])
        self.assertEqual(data["package"]["name"], "http-edit")
        self.assertEqual(data["info"]["version"], "1.1.0")
        self.assertTrue(data["info"]["is_update"])
        self.assertIsInstance(data["info"]["changes"], list)
        self.assertIsInstance(data["info"]["warnings"], list)
        st, _, body = self.request(PREFIX + "/package/http-edit", token=self.member_token)
        detail = json.loads(body)
        versions = {v["version"]: v for v in detail["versions"]}
        self.assertIn("1.1.0", versions)
        self.assertEqual(versions["1.1.0"]["changelog"], "表单日志")

    def test_package_edit_http(self):
        st, _, body = self.request(PREFIX + "/upload", "POST", self.member_token,
                                   skill_zip("http-own", "1.0.0"), ctype="application/zip")
        self.assertEqual(st, 200, body)
        st, _, body = self.request(PREFIX + "/upload", "POST", self.token,
                                   skill_zip("http-admin", "1.0.0"), ctype="application/zip")
        self.assertEqual(st, 200, body)
        st, data = self.json_post(PREFIX + "/package/edit", {
            "name": "http-own", "display_name": "改后的名字", "summary": "新简介",
            "description": "新说明", "category": "效率提升", "tags": "a,b"}, self.member_token)
        self.assertEqual(st, 200, data)
        self.assertEqual(data["package"]["display_name"], "改后的名字")
        st, _, body = self.request(PREFIX + "/package/http-own", token=self.member_token)
        self.assertEqual(json.loads(body)["display_name"], "改后的名字")
        # 不能改他人资源
        st, data = self.json_post(PREFIX + "/package/edit", {
            "name": "http-admin", "display_name": "越权"}, self.member_token)
        self.assertEqual(st, 403, data)
        # 管理员可以改他人资源
        st, data = self.json_post(PREFIX + "/package/edit", {
            "name": "http-own", "display_name": "管理员改名"}, self.token)
        self.assertEqual(st, 200, data)
        self.assertEqual(data["package"]["display_name"], "管理员改名")
        st, data = self.json_post(PREFIX + "/package/edit", {
            "name": "http-own", "display_name": " "}, self.member_token)
        self.assertEqual(st, 422, data)
        st, data = self.json_post(PREFIX + "/package/edit", {"name": "", "display_name": "x"}, self.member_token)
        self.assertEqual(st, 422, data)

    def test_old_review_cannot_follow_replacement_or_withdrawal(self):
        def upload(version):
            status, _, _ = self.request(PREFIX + "/upload", "POST", self.member_token,
                                        skill_zip("replace-me", version, body="版本" + version), ctype="application/zip")
            self.assertEqual(status, 200)

        upload("1.0.0")
        _, data = self.json_post(PREFIX + "/publish/request", {"name": "replace-me"}, self.member_token)
        req = data["request"]
        rid = req["id"]
        upload("1.1.0")
        for action in ("approve", "reject"):
            for value in (req["version_id"], None, True, "2"):
                status, _ = self.json_post(PREFIX + "/publish/review", {
                    "id": rid, "action": action, "version_id": value, "note": "测试"}, self.token)
                self.assertEqual(status, 409)
        _, _, body = self.request(PREFIX + "/publish/pending", token=self.token)
        fresh = json.loads(body)["items"][0]
        self.assertEqual(fresh["cur_version"], "1.1.0")
        for path in ("package", "download"):
            url = PREFIX + f"/publish/{path}?rid={rid}&version_id="
            self.assertEqual(self.request(url + str(req["version_id"]), token=self.token)[0], 409)
            self.assertEqual(self.request(url + str(fresh["version_id"]), token=self.token)[0], 200)
        status, _ = self.json_post(PREFIX + "/publish/withdraw", {"name": "replace-me"}, self.member_token)
        self.assertEqual(status, 200)
        for path in ("package", "download"):
            for method in ("GET", "HEAD"):
                self.assertEqual(self.request(PREFIX + f"/publish/{path}?rid={rid}", method, self.token)[0], 404)
        self.assertEqual(self.json_post(PREFIX + "/publish/review", {
            "id": rid, "version_id": fresh["version_id"], "action": "approve"}, self.token)[0], 404)

    def test_publish_review_detail_download_reviewer_gate(self):
        st, _, body = self.request(PREFIX + "/upload", "POST", self.member_token,
                                   skill_zip("http-review", "1.0.0", body="待审正文"),
                                   ctype="application/zip")
        self.assertEqual(st, 200, body)
        st, data = self.json_post(PREFIX + "/publish/request", {"name": "http-review", "note": "请审核"},
                                  self.member_token)
        self.assertEqual(st, 200, data)
        pending = data["request"]
        rid = pending["id"]
        # 普通用户 → 403
        self.assertEqual(self.request(PREFIX + "/publish/package?rid=%d" % rid, token=self.member_token)[0], 403)
        self.assertEqual(self.request(PREFIX + "/publish/download?rid=%d" % rid, token=self.member_token)[0], 403)
        # 管理员 → 200
        st, _, body = self.request(PREFIX + "/publish/package?rid=%d" % rid, token=self.token)
        self.assertEqual(st, 200, body)
        detail = json.loads(body)
        self.assertEqual(detail["request"]["pkg_name"], "http-review")
        self.assertEqual(detail["version"]["version"], "1.0.0")
        self.assertIn("http-review/SKILL.md", [f["path"] for f in detail["files"]])
        self.assertEqual(detail["preview"]["path"], "http-review/SKILL.md")
        self.assertIn("待审正文", detail["preview"]["content"])
        st, headers, body = self.request(PREFIX + "/publish/download?rid=%d" % rid, token=self.token)
        self.assertEqual(st, 200)
        self.assertTrue(body.startswith(b"PK"))
        self.assertIn("http-review-1.0.0.zip", headers.get("Content-Disposition", ""))
        self.assertEqual(self.request(PREFIX + "/publish/package?rid=99999", token=self.token)[0], 404)
        self.assertEqual(self.request(PREFIX + "/publish/package", token=self.token)[0], 400)
        # 任命审核员后普通用户可查看并审核通过
        st, data = self.json_post(PREFIX + "/reviewers/appoint",
                                  {"account_id": self.member_id, "display_name": "成员审核员"}, self.token)
        self.assertEqual(st, 200, data)
        st, _, body = self.request(PREFIX + "/publish/package?rid=%d" % rid, token=self.member_token)
        self.assertEqual(st, 200, body)
        st, headers, body = self.request(PREFIX + "/publish/download?rid=%d" % rid, token=self.member_token)
        self.assertEqual(st, 200)
        self.assertTrue(body.startswith(b"PK"))
        st, data = self.json_post(PREFIX + "/publish/review",
                                  {"id": rid, "version_id": pending["version_id"], "action": "approve", "note": "通过"}, self.token)
        self.assertEqual(st, 200, data)
        self.assertEqual(data["status"], "approved")
        # 审核通过后通知作者，link 指向资源详情 hash
        st, _, body = self.request(PREFIX + "/notifications", token=self.member_token)
        notes = json.loads(body)["items"]
        self.assertTrue(any(n.get("link") == "#hub/http-review" for n in notes))
        # 撤销审核员后普通用户立即失去详情/下载权限
        st, data = self.json_post(PREFIX + "/reviewers/revoke", {"account_id": self.member_id}, self.token)
        self.assertEqual(st, 200, data)
        self.assertEqual(self.request(PREFIX + "/publish/package?rid=%d" % rid, token=self.member_token)[0], 403)
        self.assertEqual(self.request(PREFIX + "/publish/download?rid=%d" % rid, token=self.member_token)[0], 403)


if __name__ == "__main__":
    unittest.main()
