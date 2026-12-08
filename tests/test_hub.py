"""AI 能力资源库：平台身份统一 + 资源包 + 工具包分片上传 + 工作台更新包分发。"""
import hashlib
import http.client
import io
import json
import os
import secrets
import tempfile
import threading
import time
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from http_server import Server
from identity import Identity
import hub_store as hs
from hub_store import (HubStore, HubError, normalize_version, next_patch,
                        parse_update_version, tool_ext)

PREFIX = "/platform/hub"


def skill_zip(name, version, *, extra=None, frontmatter=True):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        fm = ("---\nname: %s\nversion: %s\ndisplay_name: %s 工具\n"
              "description: 测试技能包说明\nsummary: 一句话简介\ncategory: 市场调研\n"
              "tags: 测试, 技能\n---\n" % (name, version, name)) if frontmatter else ""
        z.writestr("%s/SKILL.md" % name, fm + "# %s\n正文内容" % name)
        z.writestr("%s/references/guide.md" % name, "参考文档")
        for k, v in (extra or {}).items():
            z.writestr("%s/%s" % (name, k), v)
    return buf.getvalue()


def tool_meta(name="demo-tool", version="1.0.0", filename="demo-tool-1.0.0.exe", **kw):
    m = {
        "name": name, "version": version, "display_name": "演示工具",
        "description": "一个安装包", "category": "效率提升",
        "platform": "windows,macos", "file_ext": tool_ext(filename),
        "changelog": "首个版本",
    }
    m.update(kw)
    return m


class HubStoreUnitTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-hub-unit-")
        self.store = HubStore(Path(self.tmp.name))
        self.admin = {"id": "a" * 32, "name": "管理员", "role": "admin", "login": "admin"}
        self.user = {"id": "b" * 32, "name": "小王", "role": "user", "login": "wang"}
        self.other = {"id": "c" * 32, "name": "小李", "role": "user", "login": "li"}

    def tearDown(self):
        self.tmp.cleanup()

    # ---- 基础版本口径（P0/P1 回归）----
    def test_version_helpers(self):
        self.assertEqual(normalize_version("v1.2"), "1.2.0")
        self.assertEqual(normalize_version("2"), "2.0.0")
        self.assertEqual(normalize_version('"1.2.3-beta"'), "1.2.3")
        self.assertIsNone(normalize_version("abc"))
        self.assertEqual(next_patch(["1.0.0", "1.2.3"]), "1.2.4")
        self.assertGreater(parse_update_version("1.10.0"), parse_update_version("1.9.0"))
        self.assertIsNone(parse_update_version("1.2"))
        self.assertIsNone(parse_update_version("1.2.3-beta"))

    def test_upload_list_detail_download(self):
        pkg, err = self.store.import_package(skill_zip("tender-analysis", "1.0.0"), self.user)
        self.assertFalse(err, err)
        self.assertEqual(pkg["name"], "tender-analysis")
        self.assertEqual(pkg["publish_status"], "private")
        self.assertEqual(pkg["author_id"], self.user["id"])
        items = self.store.listing(self.user)
        self.assertEqual(len(items), 1)
        detail = self.store.detail(self.user, "tender-analysis")
        self.assertEqual(len(detail["versions"]), 1)
        path, filename = self.store.download(self.user, "tender-analysis")
        self.assertTrue(filename.startswith("tender-analysis-1.0.0"))
        self.assertTrue(Path(path).is_file())

    def test_idempotent_and_autonumber(self):
        self.store.import_package(skill_zip("auto-pkg", "1.0.0"), self.user)
        _, err = self.store.import_package(skill_zip("auto-pkg", "1.0.0"), self.user)
        self.assertFalse(err, err)
        self.assertEqual(len(self.store.detail(self.user, "auto-pkg")["versions"]), 1)
        self.store.import_package(skill_zip("auto-pkg", "", frontmatter=False), self.user)
        detail = self.store.detail(self.user, "auto-pkg")
        self.assertEqual(len(detail["versions"]), 2)
        self.assertEqual(detail["versions"][0]["version"], "1.0.1")

    def test_same_name_owner_guard(self):
        self.store.import_package(skill_zip("owned-pkg", "1.0.0"), self.user)
        _, err = self.store.import_package(skill_zip("owned-pkg", "2.0.0"), self.other)
        self.assertTrue(err)
        self.assertIn("原作者或管理员", err[0])
        _, err = self.store.import_package(skill_zip("owned-pkg", "2.0.0"), self.admin)
        self.assertFalse(err, err)

    def test_version_conflict_no_overwrite(self):
        self.store.import_package(skill_zip("conflict-pkg", "1.0.0"), self.user)
        _, err = self.store.import_package(
            skill_zip("conflict-pkg", "1.0.0", extra={"changed.txt": "不同内容"}), self.user)
        self.assertTrue(err)
        self.assertIn("未做覆盖", err[0])

    def test_path_traversal_rejected(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("evil/../../SKILL.md", "---\nname: evil\nversion: 1.0.0\n---\n# x")
        _, err = self.store.import_package(buf.getvalue(), self.user)
        self.assertTrue(err)
        self.assertIn("路径穿越", err[0])

    def test_private_invisible_to_other(self):
        self.store.import_package(skill_zip("secret-pkg", "1.0.0"), self.user)
        self.assertEqual(self.store.listing(self.other), [])
        with self.assertRaises(HubError):
            self.store.detail(self.other, "secret-pkg")
        with self.assertRaises(HubError):
            self.store.download(self.other, "secret-pkg")

    # ---- 工具安装包 500MB（选项 1）----
    def _tool_tmp(self, data=b"MZ-fake-installer-binary"):
        fd, path = tempfile.mkstemp(prefix="tool-", dir=self.tmp.name)
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        return path

    def _import_tool(self, data, meta, viewer=None):
        return self.store.import_package(None, viewer or self.user, asset_type="tool",
                                         meta=meta, raw_path=self._tool_tmp(data))

    def test_tool_import_metadata_and_ext(self):
        data = b"MZ-fake-installer-v1"
        pkg, err = self._import_tool(data, tool_meta())
        self.assertFalse(err, err)
        self.assertEqual(pkg["type"], "tool")
        self.assertEqual(pkg["platform"], "windows,macos")
        self.assertEqual(pkg["file_ext"], "exe")
        self.assertEqual(pkg["publish_status"], "private")
        self.assertEqual(len(self.store.detail(self.user, "demo-tool")["versions"]), 1)
        path, filename = self.store.download(self.user, "demo-tool")
        self.assertEqual(filename, "demo-tool-1.0.0.exe")
        self.assertEqual(Path(path).read_bytes(), data)  # 二进制原样落盘，不解析 zip

    def test_tool_ext_whitelist_and_platform(self):
        _, err = self._import_tool(b"x", tool_meta(file_ext="txt"))
        self.assertTrue(err)
        self.assertIn("格式", err[0])
        _, err = self._import_tool(b"x", tool_meta(platform="beos"))
        self.assertTrue(err)
        self.assertIn("平台", err[0])
        _, err = self._import_tool(b"x", tool_meta(category=""))
        self.assertTrue(err)
        self.assertIn("分类", err[0])

    def test_tool_dual_ext_and_sha256_idempotent(self):
        meta = tool_meta(filename="demo-tool-1.0.0.tar.gz")
        pkg, err = self._import_tool(b"tar-gz-binary", meta)
        self.assertFalse(err, err)
        self.assertEqual(pkg["file_ext"], "tar.gz")
        _, err = self._import_tool(b"tar-gz-binary", meta)  # 同内容重传 → 幂等
        self.assertFalse(err, err)
        self.assertEqual(len(self.store.detail(self.user, "demo-tool")["versions"]), 1)

    def test_tool_version_conflict_no_overwrite(self):
        self._import_tool(b"AAA", tool_meta())
        _, err = self._import_tool(b"BBB", tool_meta())
        self.assertTrue(err)
        self.assertIn("未做覆盖", err[0])

    # ---- 分片上传 ----
    def _do_chunks(self, upload_id, payload, chunk_size=4):
        chunks = [payload[i:i + chunk_size] for i in range(0, len(payload), chunk_size)]
        for idx, buf in enumerate(chunks):
            dst = self.store.chunk_target(upload_id, idx, self.user)
            with open(dst + ".tmp", "wb") as fh:
                fh.write(buf)
            os.replace(dst + ".tmp", dst)
        return len(chunks)

    def test_chunk_init_status_and_ownership(self):
        uid = self.store.chunk_init(self.user)
        self.assertTrue(uid.startswith(self.user["id"] + "_"))
        self.assertEqual(self.store.chunk_received(uid, self.user), [])
        self._do_chunks(uid, b"0123456789", 4)
        self.assertEqual(self.store.chunk_received(uid, self.user), [0, 1, 2])
        self.assertIsNone(self.store.chunk_dir(uid, self.other))  # 越权
        self.assertIsNone(self.store.chunk_dir(self.user["id"] + "_../../evil", self.user))  # 穿越
        with self.assertRaises(HubError):
            self.store.chunk_received("bogus", self.user)

    def test_chunk_merge_stream_and_cleanup(self):
        uid = self.store.chunk_init(self.user)
        payload = bytes(range(256)) * 40
        total = self._do_chunks(uid, payload, 512)
        merged = self.store.chunk_merge(uid, total, self.user)
        self.assertEqual(Path(merged).read_bytes(), payload)
        os.remove(merged)
        uid2 = self.store.chunk_init(self.user)
        self._do_chunks(uid2, b"abc", 2)  # 只放 0、1 片，却声称 3 片
        with self.assertRaises(HubError):
            self.store.chunk_merge(uid2, 3, self.user)
        self.store.chunk_cleanup(uid2, self.user)
        self.assertEqual(self.store.chunk_received(uid2, self.user), [])

    def test_chunk_gc_expired(self):
        uid = self.store.chunk_init(self.user)
        d = self.store.chunk_dir(uid, self.user)
        old = time.time() - (hs.CHUNK_TTL + 60)
        os.utime(d, (old, old))
        uid2 = self.store.chunk_init(self.user)  # init 顺带 GC
        self.assertFalse(os.path.isdir(d))
        self.assertTrue(os.path.isdir(self.store.chunk_dir(uid2, self.user)))

    # ---- 工作台更新包分发（平台内唯一一套协议，选项 3）----
    def _upd(self, version, filename=None, **meta):
        m = {"version": version, "channel": "stable", "notes": "修复若干问题",
             "filename": filename or ("workbench-%s.zip" % version)}
        m.update(meta)
        return m

    def _upd_tmp(self, data=b"PK-fake-update-package"):
        fd, path = tempfile.mkstemp(prefix="upd-", dir=self.tmp.name)
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        return path

    def test_update_import_validation(self):
        _, err = self.store.update_import(self._upd_tmp(), self.admin, self._upd("1.2"))
        self.assertTrue(err)
        _, err = self.store.update_import(self._upd_tmp(), self.admin, self._upd("1.2.0", channel="canary"))
        self.assertTrue(err)
        _, err = self.store.update_import(self._upd_tmp(), self.admin,
                                          self._upd("1.2.0", filename="x.txt"))
        self.assertTrue(err)
        _, err = self.store.update_import(self._upd_tmp(), self.admin,
                                          self._upd("1.2.0", min_version="abc"))
        self.assertTrue(err)

    def test_update_import_sha_and_latest_semver(self):
        data = b"PK-update-190"
        row, err = self.store.update_import(self._upd_tmp(data), self.admin, self._upd("1.9.0"))
        self.assertFalse(err, err)
        self.assertEqual(row["sha256"], hashlib.sha256(data).hexdigest())
        self.assertTrue(os.path.isfile(row["file_path"]))
        _, err = self.store.update_import(self._upd_tmp(), self.admin, self._upd("1.9.0"))
        self.assertTrue(err)
        self.assertIn("已存在", err[0])
        # 语义化：1.10.0 压过 1.9.0（字符串排序会误判为 1.9.0 更大）
        self.store.update_import(self._upd_tmp(b"PK-update-1100"), self.admin, self._upd("1.10.0"))
        self.assertEqual(self.store.update_latest_row("stable")["version"], "1.10.0")
        self.assertIsNone(self.store.update_latest_row("beta"))  # 通道隔离
        force_row, err = self.store.update_import(self._upd_tmp(), self.admin,
                                                  self._upd("2.0.0", channel="beta",
                                                           force_update="1", min_version="1.9.0"))
        self.assertFalse(err, err)
        self.assertEqual(force_row["force_update"], 1)
        self.assertEqual(force_row["min_version"], "1.9.0")
        self.assertEqual(self.store.update_latest_row("beta")["version"], "2.0.0")

    def test_update_sign_stable_and_download_validation(self):
        row, err = self.store.update_import(self._upd_tmp(b"PK-body"), self.admin, self._upd("1.2.0"))
        self.assertFalse(err, err)
        sig = self.store.update_sign("1.2.0", "stable", 9999999999)
        self.assertEqual(sig, HubStore(Path(self.tmp.name)).update_sign("1.2.0", "stable", 9999999999))
        exp = int(time.time()) + 600
        good = self.store.update_sign("1.2.0", "stable", exp)
        path, filename = self.store.update_download("1.2.0", "stable", exp, good)
        self.assertEqual(Path(path).read_bytes(), b"PK-body")
        self.assertEqual(filename, "workbench-1.2.0.zip")
        with self.assertRaises(HubError):
            self.store.update_download("1.2.1", "stable", exp, good)  # 篡改版本
        with self.assertRaises(HubError):
            self.store.update_download("1.2.0", "stable", 1,
                                        self.store.update_sign("1.2.0", "stable", 1))  # 过期
        with self.assertRaises(HubError):
            self.store.update_download("1.2.0", "stable", exp, "deadbeef")  # 错签
        with self.assertRaises(HubError):
            self.store.update_download("1.2.0", "", exp, good)  # 缺签
        self.store.update_toggle(row["id"])  # 下架后旧签名链接立即失效
        with self.assertRaises(HubError):
            self.store.update_download("1.2.0", "stable", exp, good)
        self.assertIsNone(self.store.update_latest_row("stable"))

    def test_update_delete_removes_disk(self):
        row, err = self.store.update_import(self._upd_tmp(), self.admin,
                                            self._upd("3.0.0", channel="beta"))
        self.assertFalse(err, err)
        ver_dir = os.path.dirname(row["file_path"])
        self.assertTrue(os.path.isdir(ver_dir))
        self.store.update_delete(row["id"])
        self.assertFalse(os.path.isdir(ver_dir))
        self.assertIsNone(self.store.update_latest_row("beta"))


class HubHTTPTests(unittest.TestCase):
    """真实 Server + 平台 identity 会话：验证身份统一、路由挂载与协议闭环。"""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-hub-http-")
        data = Path(self.tmp.name)
        self.identity = Identity(data / "identity.sqlite3")
        password, salt = secrets.token_urlsafe(20), secrets.token_hex(16)
        self.identity.bootstrap("audit", "合成管理员", salt,
                                self.identity.password_hash(password, salt), "v2-hub")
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

    def request(self, path, method="GET", token=None, body=None, origin=None, ctype=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {}
        if token:
            headers["Cookie"] = "bg_platform_session=" + token
        if method in ("POST", "PATCH", "PUT", "DELETE"):
            headers["Content-Type"] = ctype or "application/zip"
            headers["Origin"] = origin or ("http://127.0.0.1:%d" % self.port)
        conn.request(method, path, body=body, headers=headers)
        response = conn.getresponse()
        result = response.status, dict(response.getheaders()), response.read()
        conn.close()
        return result

    def jbody(self, obj):
        return json.dumps(obj, ensure_ascii=False).encode("utf-8")

    def chunked(self, token, payload, target, filename, meta, chunk_size=4):
        """走完整 init → chunk → merge 通道，返回 (merge_status, merge_json, upload_id)。"""
        st, _, body = self.request(PREFIX + "/upload/init", "POST", token, self.jbody({}),
                                  ctype="application/json")
        self.assertEqual(st, 200, body)
        uid = json.loads(body)["upload_id"]
        chunks = [payload[i:i + chunk_size] for i in range(0, len(payload), chunk_size)]
        for idx, buf in enumerate(chunks):
            st, _, body = self.request(
                PREFIX + "/upload/chunk?upload_id=%s&index=%d" % (uid, idx),
                "POST", token, buf, ctype="application/octet-stream")
            self.assertEqual(st, 200, body)
        payload_obj = {"upload_id": uid, "total": len(chunks), "target": target,
                      "filename": filename, "meta": meta}
        st, _, body = self.request(PREFIX + "/upload/merge", "POST", token,
                                  self.jbody(payload_obj), ctype="application/json")
        return st, json.loads(body), uid

    # ---- P0/P1 回归 ----
    def test_auth_required_and_module_permissions(self):
        self.assertEqual(self.request(PREFIX + "/")[0], 401)
        pw = secrets.token_urlsafe(20)
        self.identity.create_account(self.token, {
            "login": "fresh", "name": "新用户", "role": "user", "tags": ["企划"],
            "active": True, "password": pw}, lambda login, name, prev: prev or "hub-" + login)
        fresh, _ = self.identity.login("fresh", pw, False)
        self.assertEqual(self.request(PREFIX + "/", token=fresh)[0], 403)

    def test_upload_list_detail_download_via_http(self):
        status, _, body = self.request(PREFIX + "/upload", "POST", self.member_token,
                                       skill_zip("http-skill", "1.0.0"))
        self.assertEqual(status, 200, body)
        self.assertTrue(json.loads(body)["ok"])
        self.assertEqual(len(json.loads(self.request(PREFIX + "/", token=self.member_token)[2])["items"]), 1)
        self.assertEqual(json.loads(self.request(PREFIX + "/package/http-skill", token=self.member_token)[2])["name"], "http-skill")
        status, headers, body = self.request(PREFIX + "/download/http-skill", token=self.member_token)
        self.assertEqual(status, 200)
        self.assertTrue(body.startswith(b"PK"))
        self.assertIn("attachment", headers.get("Content-Disposition", ""))
        self.assertEqual(self.request(PREFIX + "/package/http-skill", token=self.token)[0], 200)

    def test_session_endpoint(self):
        status, _, body = self.request(PREFIX + "/session", token=self.member_token)
        data = json.loads(body)
        self.assertFalse(data["is_admin"])
        self.assertEqual(data["name"], "成员")

    # ---- 选项 1：工具包分片上传 HTTP 闭环 ----
    def test_tool_chunk_upload_http(self):
        data = b"MZ-fake-installer-through-chunks"
        st, result, uid = self.chunked(self.member_token, data, "tool", "web-tool-1.0.0.exe",
                                      tool_meta(name="web-tool", version="1.0.0",
                                                filename="web-tool-1.0.0.exe"), chunk_size=6)
        self.assertEqual(st, 200, result)
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["package"]["type"], "tool")
        st, _, body = self.request(PREFIX + "/upload/status?upload_id=" + uid,
                                  token=self.member_token)
        self.assertEqual(json.loads(body)["received"], [])  # 成功入库后分片已回收
        st, _, body = self.request(PREFIX + "/download/web-tool", token=self.member_token)
        self.assertEqual(body, data)

    def test_chunk_merge_failure_keeps_parts(self):
        """入库失败（非法元数据）保留分片，可改表单直接重试。"""
        data = b"MZ-retry-me"
        st, _, body = self.request(PREFIX + "/upload/init", "POST", self.member_token,
                                  self.jbody({}), ctype="application/json")
        uid = json.loads(body)["upload_id"]
        for idx, buf in enumerate([data[:5], data[5:]]):
            self.request(PREFIX + "/upload/chunk?upload_id=%s&index=%d" % (uid, idx),
                         "POST", self.member_token, buf, ctype="application/octet-stream")
        bad = {"upload_id": uid, "total": 2, "target": "tool",
               "filename": "x.exe", "meta": {"name": "BadName", "category": "效率提升",
                                            "platform": "windows", "file_ext": "exe"}}
        st, _, body = self.request(PREFIX + "/upload/merge", "POST", self.member_token,
                                    self.jbody(bad), ctype="application/json")
        self.assertEqual(st, 400)
        self.assertFalse(json.loads(body)["ok"])
        st, _, body = self.request(PREFIX + "/upload/status?upload_id=" + uid, token=self.member_token)
        self.assertEqual(json.loads(body)["received"], [0, 1])

    def test_chunk_ownership_guard_http(self):
        st, _, body = self.request(PREFIX + "/upload/init", "POST", self.token,
                                  self.jbody({}), ctype="application/json")
        uid = json.loads(body)["upload_id"]
        self.assertEqual(self.request(PREFIX + "/upload/status?upload_id=" + uid,
                                      token=self.member_token)[0], 400)
        self.assertEqual(self.request(PREFIX + "/upload/chunk?upload_id=%s&index=0" % uid,
                                       "POST", self.member_token, b"x",
                                       ctype="application/octet-stream")[0], 400)

    # ---- 选项 3：更新包分发（平台内唯一一套协议）----
    def test_latest_public_and_admin_only_management(self):
        st, _, body = self.request(PREFIX + "/update/latest")  # 无登录态也可读
        self.assertEqual(st, 404)
        self.assertFalse(json.loads(body)["ok"])
        self.assertEqual(self.request(PREFIX + "/update/latest?channel=canary")[0], 400)
        payload = b"PK-workbench-120"
        st, result, _ = self.chunked(self.member_token, payload, "update",
                                     "workbench-1.2.0.zip",
                                     {"version": "1.2.0", "channel": "stable", "notes": "首个更新包"})
        self.assertEqual(st, 403)  # 普通用户不能导入
        self.assertEqual(self.request(PREFIX + "/update/list", token=self.member_token)[0], 403)
        st, result, _ = self.chunked(self.token, payload, "update",
                                     "workbench-1.2.0.zip",
                                     {"version": "1.2.0", "channel": "stable", "notes": "首个更新包"})
        self.assertEqual(st, 200, result)
        self.assertTrue(result["ok"], result)
        self.assertEqual(result["update"]["sha256"], hashlib.sha256(payload).hexdigest())

    def test_latest_manifest_and_signed_download_http(self):
        payload = b"PK-workbench-200-bin"
        st, result, _ = self.chunked(self.token, payload, "update", "workbench-2.0.0.zip",
                                     {"version": "2.0.0", "channel": "stable",
                                      "notes": "大版本更新", "force_update": "1",
                                      "min_version": "1.5.0"})
        self.assertEqual(st, 200, result)
        rid = result["update"]["id"]
        st, _, body = self.request(PREFIX + "/update/latest?channel=stable&current=1.9.0")
        self.assertEqual(st, 200, body)
        data = json.loads(body)["data"]
        self.assertEqual(data["version"], "2.0.0")
        self.assertTrue(data["need_update"] and data["needUpdate"])
        self.assertTrue(data["force_update"] and data["forceUpdate"])
        self.assertEqual(data["minVersion"], "1.5.0")
        self.assertEqual(data["sha256"], hashlib.sha256(payload).hexdigest())
        self.assertEqual(data["size"], len(payload))
        self.assertEqual(data["url"], data["download_url"])
        self.assertFalse(json.loads(self.request(
            PREFIX + "/update/latest?channel=stable&current=2.0.0")[2])["data"]["need_update"])
        # 用返回的签名下载链接取回原包
        split = urlsplit(data["download_url"])
        st, _, body = self.request(split.path + "?" + split.query)
        self.assertEqual(st, 200, body)
        self.assertEqual(body, payload)
        # 篡改签名 / 过期 → 403
        self.assertEqual(self.request(split.path + "?" + split.query.replace("sig=", "sig=00"))[0], 403)
        parts = split.query.split("&")
        tampered = "&".join(("exp=1" if p.startswith("exp=") else p) for p in parts)
        self.assertEqual(self.request(split.path + "?" + tampered)[0], 403)
        # 下架后：latest 查不到、旧链接失效
        st, _, body = self.request(PREFIX + "/update/toggle", "POST", self.token,
                                  self.jbody({"id": rid}), ctype="application/json")
        self.assertEqual(st, 200, body)
        self.assertEqual(self.request(PREFIX + "/update/latest")[0], 404)
        self.assertEqual(self.request(split.path + "?" + split.query)[0], 404)
        # 重新上架后恢复
        self.request(PREFIX + "/update/toggle", "POST", self.token,
                     self.jbody({"id": rid}), ctype="application/json")
        self.assertEqual(self.request(PREFIX + "/update/latest")[0], 200)
        # 删除后记录与磁盘双清
        st, _, body = self.request(PREFIX + "/update/delete", "POST", self.token,
                                    self.jbody({"id": rid}), ctype="application/json")
        self.assertEqual(st, 200, body)
        self.assertEqual(self.request(PREFIX + "/update/latest")[0], 404)
        st, _, body = self.request(PREFIX + "/update/list", token=self.token)
        self.assertEqual(st, 200)
        self.assertEqual(json.loads(body)["items"], [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
