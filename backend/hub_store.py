"""AI 能力资源库（把 skill-hub 能力并入 V2.0 平台）。

设计原则（严格对齐 V2.0 独立工程）：
- 只用 Python 标准库，不引入 Flask / PyYAML 等第三方依赖；
- 身份来自平台 identity：owner 用平台 account id（32 位 hex 字符串），
  不另建 users 表、不另发 session、不存第二套密码；
- 独立 SQLite（data/hub.sqlite3）+ 包落盘 data/packages/<name>/<version>/，
  与 research/planning 等库并列，互不用外键；
- 复用 skill-hub 的业务口径：版本三段归一 / 未声明自动续号 / 内容签名幂等 /
  同名归属裁决（仅原作者或管理员可更新）/ 首传落个人仓库（private）。

本批（P1 扩展）新增：
- 工具安装包 500MB：asset_type=tool，元数据来自表单、不解析 zip、sha256 判等、
  落盘名 <name>-<version>.<ext>，packages 增 platform/file_ext 两列；
- 分片上传：upload_id 绑定 account id 防越权、.part+.tmp 幂等、24h GC、
  流式合并（copyfileobj）绝不整包进内存，成功才回收分片；
- 工作台更新包分发（**平台内唯一一套协议**）：app_updates 表 + 严格语义化版本 +
  HMAC-SHA256 签名临时下载链接（TTL 900s）+ 仅管理员导入/上下架/删除。
  统一走同一条分片上传通道（merge 的 target=update），不再另立一套导入接口。
"""
import hashlib
import hmac
import io
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
import time
import zipfile
from contextlib import contextmanager

MB = 1024 * 1024
NAME_RE = re.compile(r"^[a-z][a-z0-9-]{2,49}$")
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")
CATEGORIES = ("市场调研", "产品企划", "需求分析", "原型设计", "UI设计", "效率提升")
MAX_TAGS = 10
MAX_TAG_LEN = 20
MAX_UPLOAD_MB = 100          # skill/expert zip
MAX_FILE_MB = 50
MAX_FILE_COUNT = 500
MAX_UNCOMPRESSED_MB = 500
EXCLUDE_DIRS = {".git", "node_modules", "__pycache__"}
EXEC_EXTS = (".exe", ".bat", ".ps1", ".sh")

# ---- 工具安装包（V2.0 口径）----
TOOL_EXTS = (".exe", ".dmg", ".apk", ".msi", ".appimage", ".zip",
             ".tar.gz", ".7z", ".deb", ".rpm", ".ipa")
TOOL_MAX_MB = 500
PLATFORMS = ("windows", "macos", "android", "ios", "linux")

# ---- 工作台更新包分发（V2.1 口径，平台内唯一一套）----
APP_UPDATE_EXTS = (".zip", ".exe", ".msi", ".dmg", ".pkg", ".7z", ".rar", ".tar.gz")
APP_UPDATE_MAX_MB = 500
APP_UPDATE_CHANNELS = {"stable": "稳定版", "beta": "测试版"}
APP_UPDATE_DEFAULT_CHANNEL = "stable"
APP_UPDATE_URL_TTL = 900
APP_UPDATE_NOTES_MAX = 4000
UPDATE_VERSION_RE = re.compile(r"^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$")

# ---- 分片上传 ----
CHUNK_TTL = 24 * 3600
CHUNK_ID_RE = re.compile(r"^([a-f0-9]{32})_[A-Za-z0-9]{8,64}$")  # 前缀即平台 account id
MAX_CHUNKS = 100000

# ---- 社区互动 / 记忆（V1.6~V1.8 口径）----
COMMENT_MIN_LEN = 2
COMMENT_MAX_LEN = 500
NOTE_MAX = 200
MEMORY_NAME_MAX = 40
MEMORY_DESC_MAX = 200
MEMORY_MAX_ENTRY_LEN = 4000
MEMORY_SCOPES = ("project", "personal", "global")
NOTIFY_KINDS = ("review_passed", "review_rejected", "comment", "like", "system")
# ---- 记忆批量导入导出（对齐 skill-hub memory.py 口径）----
MEMORY_IMPORT_MAX_FILES = 200
MEMORY_IMPORT_MAX_MB = 20
DATE_NAME_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})$")

# ---- 审核角色（hub 自治任命，账号本体仍来自平台 identity）----
REVIEWER_ID_MAX = 64

SCHEMA = """
CREATE TABLE IF NOT EXISTS packages (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    name                TEXT UNIQUE NOT NULL,
    display_name        TEXT NOT NULL,
    type                TEXT NOT NULL,
    summary             TEXT,
    description         TEXT,
    category            TEXT,
    tags                TEXT,
    author_id           TEXT NOT NULL,
    author_name         TEXT,
    publish_status      TEXT NOT NULL DEFAULT 'private',
    published_version_id INTEGER,
    download_count      INTEGER NOT NULL DEFAULT 0,
    latest_version_id   INTEGER,
    needs_review        INTEGER NOT NULL DEFAULT 0,
    created_at          TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
    platform            TEXT,
    file_ext            TEXT
);
CREATE TABLE IF NOT EXISTS package_versions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    package_id  INTEGER NOT NULL,
    version     TEXT NOT NULL,
    changelog   TEXT,
    file_path   TEXT NOT NULL,
    file_size   INTEGER NOT NULL DEFAULT 0,
    sha256      TEXT NOT NULL,
    content_sig TEXT NOT NULL DEFAULT '',
    uploaded_by TEXT NOT NULL,
    needs_review INTEGER NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'approved',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(package_id, version)
);
CREATE TABLE IF NOT EXISTS download_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    package_id  INTEGER NOT NULL,
    version_id  INTEGER NOT NULL,
    user_id     TEXT NOT NULL,
    ip          TEXT,
    ts          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS app_updates (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    version         TEXT NOT NULL,
    channel         TEXT NOT NULL DEFAULT 'stable',
    file_name       TEXT NOT NULL,
    file_path       TEXT NOT NULL,
    file_size       INTEGER NOT NULL DEFAULT 0,
    sha256          TEXT NOT NULL,
    notes           TEXT,
    min_version     TEXT,
    force_update    INTEGER NOT NULL DEFAULT 0,
    is_active       INTEGER NOT NULL DEFAULT 1,
    download_count  INTEGER NOT NULL DEFAULT 0,
    created_by      TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(version, channel)
);
CREATE INDEX IF NOT EXISTS idx_hub_pkg_status ON packages(publish_status);
CREATE INDEX IF NOT EXISTS idx_hub_pkg_author ON packages(author_id);
CREATE INDEX IF NOT EXISTS idx_hub_ver_pkg ON package_versions(package_id, id);
CREATE INDEX IF NOT EXISTS idx_hub_dl_pkg ON download_log(package_id);

-- 发布审核（V1.6）：广场版本冻结在 published_version_id，作者可继续传新版
CREATE TABLE IF NOT EXISTS publish_requests (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    package_id    INTEGER NOT NULL,
    version_id    INTEGER,
    kind          TEXT NOT NULL DEFAULT 'publish',
    status        TEXT NOT NULL DEFAULT 'pending',
    category      TEXT,
    tags          TEXT,
    summary       TEXT,
    note          TEXT,
    review_note   TEXT,
    reviewed_by   TEXT,
    reviewed_at   TEXT,
    submitted_by  TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 智能体记忆：多个记忆身份并存，日志区 append-only（只增/删，不改写）
CREATE TABLE IF NOT EXISTS memory_profiles (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     TEXT NOT NULL,
    name        TEXT NOT NULL,
    description TEXT,
    scope       TEXT NOT NULL DEFAULT 'project',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, name)
);
CREATE TABLE IF NOT EXISTS memory_entries (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id  INTEGER NOT NULL,
    section     TEXT NOT NULL DEFAULT 'long',
    entry_date  TEXT,
    content     TEXT NOT NULL,
    source      TEXT NOT NULL DEFAULT 'manual',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 站内消息：link 存前端裸 hash（#hub/<name>），渲染时才拼，不存部署前缀
CREATE TABLE IF NOT EXISTS notifications (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     TEXT NOT NULL,
    kind        TEXT NOT NULL,
    title       TEXT NOT NULL,
    body        TEXT,
    link        TEXT,
    actor_id    TEXT,
    actor_name  TEXT,
    target_type TEXT,
    target_id   INTEGER,
    is_read     INTEGER NOT NULL DEFAULT 0,
    read_at     TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 评论软删除（status=visible/hidden），计数与列表只认 visible
CREATE TABLE IF NOT EXISTS comments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    package_id  INTEGER NOT NULL,
    user_id     TEXT NOT NULL,
    user_name   TEXT,
    content     TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'visible',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
-- 一人一包一次，靠 UNIQUE + 代码层 toggle 双保险
CREATE TABLE IF NOT EXISTS likes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    package_id  INTEGER NOT NULL,
    user_id     TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(package_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_hub_pr_status ON publish_requests(status, id DESC);
CREATE INDEX IF NOT EXISTS idx_hub_mem_prof ON memory_profiles(user_id);
CREATE INDEX IF NOT EXISTS idx_hub_mem_entry ON memory_entries(profile_id, section);
CREATE INDEX IF NOT EXISTS idx_hub_msg_user ON notifications(user_id, is_read, id DESC);
CREATE INDEX IF NOT EXISTS idx_hub_cmt_pkg ON comments(package_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_hub_like_pkg ON likes(package_id);
CREATE INDEX IF NOT EXISTS idx_hub_upd_ch ON app_updates(channel, is_active, id DESC);
-- 审核员任命：只存平台 account id，不建第二套用户体系；admin 始终可审
CREATE TABLE IF NOT EXISTS hub_reviewers (
    account_id   TEXT PRIMARY KEY,
    display_name TEXT,
    appointed_by TEXT,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
"""


class HubError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------------------
# 版本 / 元数据工具（复用 skill-hub store.py 口径）
# ---------------------------------------------------------------------------
def normalize_version(raw):
    """归一成三段 x.y.z；兼容 1 / 1.2 / v1.2.3 / 1.2.3-beta；解析不出返回 None。"""
    if raw is None:
        return None
    s = str(raw).strip().strip('"').strip("'").strip()
    m = re.match(r"^[vV]?\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?", s)
    if not m:
        return None
    out = "%d.%d.%d" % (int(m.group(1)), int(m.group(2) or 0), int(m.group(3) or 0))
    return out if VERSION_RE.match(out) else None


def parse_update_version(text):
    """严格三段版本 → (major, minor, patch)；不合法返回 None（不依赖字符串排序）。"""
    m = UPDATE_VERSION_RE.match((text or "").strip().lstrip("vV"))
    return tuple(int(x) for x in m.groups()) if m else None


def version_key(v):
    try:
        return tuple(int(x) for x in str(v).split(".")[:3])
    except Exception:
        return (0, 0, 0)


def next_patch(versions):
    vers = [v for v in (versions or []) if v]
    if not vers:
        return "1.0.0"
    a, b, c = version_key(max(vers, key=version_key))
    return "%d.%d.%d" % (a, b, c + 1)


def _match_ext(filename, exts):
    """取扩展名，双段扩展（.tar.gz）优先匹配。"""
    name = (filename or "").lower()
    for ext in sorted(exts, key=len, reverse=True):
        if name.endswith(ext):
            return ext
    return os.path.splitext(name)[1]


def tool_ext(filename):
    return _match_ext(filename, TOOL_EXTS)


def _update_ext(filename):
    return _match_ext(filename, APP_UPDATE_EXTS)


def _safe_update_filename(filename, version, ext):
    """保留中文原名，只清路径分隔符与控制字符；取不到可用名就按版本兜底。"""
    base = os.path.basename((filename or "").replace("\\", "/"))
    base = re.sub(r"[\x00-\x1f<>:\"|?*]", "", base).strip(". ")
    if not base:
        base = "workbench-%s%s" % (version, ext or ".bin")
    return base[:120]


def _slugify(raw, seed=""):
    s = (raw or "").strip().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s)
    s = re.sub(r"-+", "-", s).strip("-")
    if not s or len(s) < 3:
        h = hashlib.sha1((seed or "pkg").encode("utf-8")).hexdigest()[:8]
        s = (s[:50] or "pkg") + "-" + h
    return s[:50]


def _dir_of(path):
    norm = (path or "").replace("\\", "/")
    d = norm.rsplit("/", 1)[0]
    return d.split("/")[-1] if d else ""


def _find_entry(zf, filename):
    for n in zf.namelist():
        norm = n.replace("\\", "/")
        if norm.split("/")[-1] == filename:
            try:
                return norm, zf.read(n).decode("utf-8", "ignore")
            except Exception:
                return norm, ""
    return None, None


def _read_frontmatter(text):
    """解析 SKILL.md / EXPERT.md 的轻量 YAML frontmatter（零第三方依赖）。"""
    if not text:
        return {}
    m = re.match(r"^---\s*\n([\s\S]*?)\n---", text)
    if not m:
        return {}
    meta = {}
    lines = m.group(1).replace("\r", "").split("\n")
    i = 0
    while i < len(lines):
        pair = re.match(r"^([A-Za-z0-9_-]+)\s*:\s*(.*)$", lines[i])
        if not pair:
            i += 1
            continue
        key, val = pair.group(1), pair.group(2).strip()
        if val in (">", "|", ">-", "|-"):
            block = []
            i += 1
            while i < len(lines) and (lines[i].startswith(" ") or not lines[i].strip()):
                block.append(lines[i].strip())
                i += 1
            meta[key] = " ".join(block) if val.startswith(">") else "\n".join(block)
            continue
        if val.startswith("[") and val.endswith("]"):
            val = val[1:-1]
        meta[key] = val.strip('"').strip("'")
        i += 1
    return meta


def _split_tags(raw):
    if isinstance(raw, str):
        parts = (raw.replace("，", ",").replace("、", ",")
                    .replace(";", ",").replace("；", ",").split(","))
    elif isinstance(raw, (list, tuple)):
        parts = [str(x) for x in raw]
    else:
        parts = []
    return [p.strip() for p in parts if p.strip()]


def _zip_signature(items):
    h = hashlib.sha256()
    for rel, data in sorted(items, key=lambda x: x[0]):
        h.update(rel.encode("utf-8"))
        h.update(b"\x00")
        h.update(hashlib.sha256(data).hexdigest().encode("ascii"))
        h.update(b"\n")
    return h.hexdigest()


def content_signature_of_bytes(raw):
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            items = [(n.replace("\\", "/"), z.read(n))
                     for n in z.namelist() if not n.replace("\\", "/").endswith("/")]
        return _zip_signature(items)
    except Exception:
        return ""


def _sha256_of_file(path, chunk=1024 * 1024):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for blk in iter(lambda: fh.read(chunk), b""):
            h.update(blk)
    return h.hexdigest()


def _validate_tool_meta(meta, size_bytes=0):
    """工具包元数据校验（体积传 0 可跳过，用于上传前预检）。"""
    ext = str(meta.get("file_ext") or "").lower().lstrip(".")
    if ("." + ext) not in TOOL_EXTS:
        return ["不支持的安装包格式：.%s（仅允许 %s）"
                % (ext or "未知", ", ".join(TOOL_EXTS))]
    if size_bytes > TOOL_MAX_MB * MB:
        return ["安装包体积 %dMB 超过上限 %dMB" % (size_bytes // MB, TOOL_MAX_MB)]
    name = str(meta.get("name") or "").strip()
    if not name:
        return ["请填写工具名称"]
    if not NAME_RE.match(name):
        return ["工具名称只能是小写字母、数字、连字符（3-50 位，字母开头）"]
    if not str(meta.get("category") or "").strip():
        return ["请选择分类"]
    plats = _split_tags(meta.get("platform"))
    if not plats:
        return ["请至少选择一个适用平台"]
    bad = [p for p in plats if p not in PLATFORMS]
    if bad:
        return ["未知适用平台：%s" % "、".join(bad)]
    return []


# ---------------------------------------------------------------------------
# 存储
# ---------------------------------------------------------------------------
class HubStore:
    def __init__(self, data):
        self.data = os.fspath(data)
        self.packages_dir = os.path.join(self.data, "packages")
        self.updates_dir = os.path.join(self.data, "hub-updates")
        self.chunks_dir = os.path.join(self.data, "hub-chunks")
        self.tmp_dir = os.path.join(self.data, "hub-tmp")
        self.secret_path = os.path.join(self.data, "hub-update-secret")
        for d in (self.packages_dir, self.updates_dir, self.chunks_dir, self.tmp_dir):
            os.makedirs(d, exist_ok=True)
        with self.db() as db:
            db.executescript(SCHEMA)
            self._migrate(db)
        self._secret()   # 首次运行即生成平台级签名密钥，重启不变

    @contextmanager
    def db(self):
        db = sqlite3.connect(os.path.join(self.data, "hub.sqlite3"), timeout=30)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA journal_mode=WAL")
        try:
            with db:
                yield db
        finally:
            db.close()

    def _migrate(self, db):
        """旧库补列：CREATE TABLE IF NOT EXISTS 不会新增列，必须显式 ALTER。"""
        cols = {r["name"] for r in db.execute("PRAGMA table_info(packages)")}
        for col in ("platform", "file_ext"):
            if col not in cols:
                db.execute("ALTER TABLE packages ADD COLUMN %s TEXT" % col)

    def _secret(self):
        """平台持久化签名密钥（对齐 runtime.py 的 private-token 模式，零配置）。"""
        if not os.path.isfile(self.secret_path):
            with open(self.secret_path, "w", encoding="utf-8") as fh:
                fh.write(secrets.token_hex(32))
            try:
                os.chmod(self.secret_path, 0o600)
            except OSError:
                pass
        with open(self.secret_path, encoding="utf-8") as fh:
            return fh.read().strip().encode("utf-8")

    def update_sign(self, version, channel, exp):
        """下载链接签名：绑定 版本 + 通道 + 过期时间，改任一字段都会失效。"""
        msg = ("%s|%s|%s" % (version, channel, exp)).encode("utf-8")
        return hmac.new(self._secret(), msg, hashlib.sha256).hexdigest()

    # ---- 读 ----
    def listing(self, viewer, q="", category="", sort="new", atype=""):
        """广场列表：published 全可见；作者额外能看到自己的 private 包；管理员见全部。"""
        viewer_id = viewer["id"]
        is_admin = viewer.get("role") == "admin"
        if is_admin:
            conditions = ["1=1"]
            params = []
        else:
            conditions = ["p.publish_status='published' OR (p.author_id=? AND p.publish_status='private')"]
            params = [viewer_id]
        if q:
            conditions.append("(p.name LIKE ? OR p.display_name LIKE ? OR p.summary LIKE ? OR p.tags LIKE ?)")
            like = "%" + q + "%"
            params += [like, like, like, like]
        if category:
            conditions.append("p.category=?")
            params.append(category)
        if atype == "tool":
            conditions.append("p.type='tool'")
        elif atype == "skill":
            conditions.append("p.type IN ('skill','expert')")
        order = {"new": "p.updated_at DESC, p.id DESC",
                 "hot": "p.download_count DESC, p.id DESC",
                 "downloads": "p.download_count DESC, p.id DESC"}.get(sort, "p.updated_at DESC, p.id DESC")
        sql = ("SELECT p.*, COALESCE("
               "(SELECT version FROM package_versions v WHERE v.id=p.published_version_id), "
               "(SELECT version FROM package_versions v2 WHERE v2.package_id=p.id ORDER BY v2.id DESC LIMIT 1)"
               ") AS latest_version FROM packages p WHERE (" + " OR ".join(conditions[:1]) + ")"
               + (" AND " + " AND ".join(conditions[1:]) if len(conditions) > 1 else "")
               + " ORDER BY " + order)
        with self.db() as db:
            rows = db.execute(sql, params).fetchall()
        return [dict(r) for r in rows]

    def detail(self, viewer, name):
        with self.db() as db:
            pkg = db.execute("SELECT * FROM packages WHERE name=?", (name,)).fetchone()
            if not pkg:
                raise HubError("资源不存在", 404)
            if not self._can_view(pkg, viewer):
                raise HubError("该资源尚在作者的个人能力仓库中，未发布到广场", 403)
            versions = db.execute(
                "SELECT id,version,changelog,file_size,created_at,status FROM package_versions "
                "WHERE package_id=? ORDER BY id DESC", (pkg["id"],)).fetchall()
        result = dict(pkg)
        result["versions"] = [dict(v) for v in versions]
        result["view_version"] = self._view_version(dict(pkg), [dict(v) for v in versions], viewer)
        return result

    def _can_view(self, pkg, viewer):
        if pkg["publish_status"] == "published":
            return True
        return pkg["author_id"] == viewer["id"] or viewer.get("role") == "admin"

    def _view_version(self, pkg, versions, viewer):
        """下载版本：包主=最新 approved，广场访客=published_version_id。"""
        approved = [v for v in versions if v["status"] == "approved"]
        if not approved:
            return None
        owner = pkg["author_id"] == viewer["id"] or viewer.get("role") == "admin"
        if owner:
            return max(approved, key=lambda v: version_key(v["version"]))
        for v in approved:
            if v["id"] == pkg.get("published_version_id"):
                return v
        return None

    def download(self, viewer, name, version=None):
        with self.db() as db:
            pkg = db.execute("SELECT * FROM packages WHERE name=?", (name,)).fetchone()
            if not pkg:
                raise HubError("资源不存在", 404)
            if not self._can_view(pkg, viewer):
                raise HubError("该资源尚未发布到广场", 403)
            versions = [dict(v) for v in db.execute(
                "SELECT * FROM package_versions WHERE package_id=? ORDER BY id DESC", (pkg["id"],)).fetchall()]
            if version:
                ver = next((v for v in versions if v["version"] == version), None)
                if not ver:
                    raise HubError("版本不存在", 404)
                owner = pkg["author_id"] == viewer["id"] or viewer.get("role") == "admin"
                view = self._view_version(dict(pkg), versions, viewer)
                if not owner and ver["id"] != (pkg.get("published_version_id") or (view or {}).get("id")):
                    raise HubError("该版本未在广场发布，仅作者本人可见", 403)
            else:
                ver = self._view_version(dict(pkg), versions, viewer)
            if not ver:
                raise HubError("该包暂无可下载版本", 404)
            if ver["status"] != "approved":
                raise HubError("该版本待审核，暂不可下载", 403)
            if not os.path.isfile(ver["file_path"]):
                raise HubError("文件缺失，请联系管理员", 404)
            counted = db.execute(
                "SELECT 1 FROM download_log WHERE package_id=? AND user_id=? "
                "AND ts > datetime('now','-24 hours')", (pkg["id"], viewer["id"])).fetchone() is None
            db.execute("INSERT INTO download_log (package_id,version_id,user_id) VALUES (?,?,?)",
                       (pkg["id"], ver["id"], viewer["id"]))
            if counted:
                db.execute("UPDATE packages SET download_count=download_count+1 WHERE id=?", (pkg["id"],))
            suffix = (pkg["file_ext"] or "bin") if pkg["type"] == "tool" else "zip"
            filename = "%s-%s.%s" % (pkg["name"], ver["version"], suffix)
        return ver["file_path"], filename

    # ---- 写：资源包（skill/expert zip 与 tool 安装包共用一套版本裁决）----
    def import_package(self, raw, viewer, meta_hint=None,
                       asset_type="skill", meta=None, raw_path=None):
        """导入资源包，返回 (包信息, 错误列表)。

        skill/expert：raw 为 zip bytes；
        tool：raw 忽略，raw_path 为已流式落盘的临时文件路径（500MB 不进内存）。
        """
        tool_mode = (asset_type == "tool")
        meta = dict(meta or {})
        warnings, changes = [], []
        needs_review, platform, file_ext, ptype, entry_dir = 0, "", "", "skill", ""

        if tool_mode:
            if not raw_path or not os.path.isfile(raw_path):
                return None, ["工具安装包缺失，请重新上传"]
            size = os.path.getsize(raw_path)
            if size <= 0:
                return None, ["安装包为空"]
            errs = _validate_tool_meta(meta, size)
            if errs:
                return None, errs
            name = str(meta.get("name") or "").strip()
            raw_version = str(meta.get("version") or "").strip()
            version = normalize_version(raw_version)
            display_name = str(meta.get("display_name") or name).strip() or name
            description = str(meta.get("description") or "").strip()
            summary = str(meta.get("summary") or description).strip()[:50] or display_name[:50]
            category = str(meta.get("category") or "未分类").strip()
            if category not in CATEGORIES:
                category = "未分类"
            raw_tags = _split_tags(meta.get("tags"))
            tags = ",".join([t for t in raw_tags if len(t) <= MAX_TAG_LEN][:MAX_TAGS])
            declared = {k for k, v in meta.items() if v not in (None, "", [], {})}
            author_name = str(meta.get("author") or viewer.get("name") or viewer.get("login") or "")
            new_sha = _sha256_of_file(raw_path)
            new_sig = ""        # 二进制安装包无「内容签名」，sha256 不等即视为不同
            platform = ",".join(_split_tags(meta.get("platform")))
            file_ext = str(meta.get("file_ext") or "").lower().lstrip(".")
            ptype = "tool"
        else:
            if not isinstance(raw, (bytes, bytearray)) or len(raw) < 4:
                return None, ["上传内容为空或无效"]
            if len(raw) > MAX_UPLOAD_MB * MB:
                return None, ["技能包体积 %dMB 超过上限 %dMB" % (len(raw) // MB, MAX_UPLOAD_MB)]
            if not zipfile.is_zipfile(io.BytesIO(raw)):
                return None, ["上传文件不是有效的 zip 包"]
            with zipfile.ZipFile(io.BytesIO(raw)) as zf:
                names, infos = zf.namelist(), zf.infolist()
                for n in names:
                    norm = n.replace("\\", "/")
                    parts = norm.split("/")
                    if norm.startswith("/") or ".." in parts or os.path.isabs(norm):
                        return None, ["包内含非法路径（路径穿越），已拒绝：%s" % n]
                clean = [n for n in names
                         if not any(p in EXCLUDE_DIRS for p in n.replace("\\", "/").split("/"))]
                if len(clean) > MAX_FILE_COUNT:
                    return None, ["文件数 %d 超过上限 %d" % (len(clean), MAX_FILE_COUNT)]
                total = 0
                for zi in infos:
                    total += zi.file_size
                    if zi.file_size > MAX_FILE_MB * MB:
                        return None, ["单文件 %s 超过 %dMB" % (zi.filename, MAX_FILE_MB)]
                if total > MAX_UNCOMPRESSED_MB * MB:
                    return None, ["解压后总大小超过 %dMB（疑似 zip 炸弹）" % MAX_UNCOMPRESSED_MB]
                needs_review = 1 if any(n.lower().endswith(EXEC_EXTS) for n in names) else 0
                skill_path, skill_text = _find_entry(zf, "SKILL.md")
                expert_path, expert_text = _find_entry(zf, "EXPERT.md")
                front = {}
                if skill_path:
                    front, entry_dir = _read_frontmatter(skill_text), _dir_of(skill_path)
                elif expert_path:
                    front, entry_dir = _read_frontmatter(expert_text), _dir_of(expert_path)
                else:
                    return None, ["无法识别的包：需包含 SKILL.md（技能）或 EXPERT.md（专家）。"]
                meta = dict(front)
                try:
                    m = _read_frontmatter(zf.read("manifest.yaml").decode("utf-8", "ignore"))
                    for k, v in m.items():
                        if meta.get(k) in (None, "", [], {}):
                            meta[k] = v
                except KeyError:
                    pass
            if meta_hint:
                for k, v in meta_hint.items():
                    if v in (None, "", [], {}):
                        continue
                    # 上传表单显式填写的版本/更新日志优先于 frontmatter
                    if k in ("version", "changelog") or meta.get(k) in (None, "", [], {}):
                        meta[k] = v
                # 显式指定资源名称（「上传新版本」指向已有资源）；归属校验仍在下方统一执行
                hint_name = str(meta_hint.get("name") or "").strip()
                if hint_name and NAME_RE.match(hint_name):
                    meta["name"] = hint_name
            name = str(meta.get("name") or "").strip()
            if not NAME_RE.match(name):
                seed = hashlib.sha256(raw).hexdigest()[:32]
                name = _slugify(entry_dir or "pkg", seed)
            raw_version = str(meta.get("version") or "").strip()
            version = normalize_version(raw_version)
            display_name = str(meta.get("display_name") or meta.get("name") or entry_dir or name).strip()
            description = str(meta.get("description") or "").strip()
            summary = str(meta.get("summary") or description).strip()[:50] or display_name[:50]
            category = str(meta.get("category") or "未分类").strip()
            if category not in CATEGORIES:
                category = "未分类"
            raw_tags = _split_tags(meta.get("tags"))
            too_long = [t for t in raw_tags if len(t) > MAX_TAG_LEN]
            tags = ",".join([t for t in raw_tags if len(t) <= MAX_TAG_LEN][:MAX_TAGS])
            if too_long:
                warnings.append("标签超过 %d 字已忽略：%s" % (MAX_TAG_LEN, "、".join(too_long)))
            declared = {k for k, v in meta.items() if v not in (None, "", [], {})}
            author_name = str(meta.get("author") or viewer.get("name") or viewer.get("login") or "")
            new_sha = hashlib.sha256(raw).hexdigest()
            new_sig = content_signature_of_bytes(raw)

        if raw_version and version is None:
            warnings.append("源包 version「%s」无法识别，已按未声明处理" % raw_version)
        elif raw_version and version != raw_version:
            warnings.append("版本号已归一：%s → %s" % (raw_version, version))
        auto_numbered = False
        info = {"idempotent": False}

        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            pkg = db.execute("SELECT * FROM packages WHERE name=?", (name,)).fetchone()
            cur_versions, rows = [], []
            if pkg:
                rows = db.execute("SELECT * FROM package_versions WHERE package_id=? ORDER BY id",
                                  (pkg["id"],)).fetchall()
                cur_versions = [r["version"] for r in rows]
                if pkg["author_id"] != viewer["id"] and viewer.get("role") != "admin":
                    return None, ["《%s》已由 %s 创建，同名包只允许原作者或管理员更新。"
                                  % (pkg["display_name"] or name, pkg["author_name"] or "他人")]

                def _same(row):
                    if row is None:
                        return False
                    if row["sha256"] and row["sha256"] == new_sha:
                        return True
                    if tool_mode:
                        return False
                    sig = row["content_sig"] or ""
                    return bool(sig) and sig == new_sig

                if version is not None and version in cur_versions:
                    same = db.execute("SELECT * FROM package_versions WHERE package_id=? AND version=?",
                                      (pkg["id"], version)).fetchone()
                    if _same(same):
                        info.update(idempotent=True, name=name, version=version)
                        return dict(pkg), []
                    return None, ["《%s》v%s 已存在，且内容与本次上传不同，未做覆盖。" % (name, version)]
                for row in rows:
                    if _same(row):
                        info.update(idempotent=True, name=name, version=row["version"])
                        return dict(pkg), []
                if version is None:
                    version = next_patch(cur_versions)
                    auto_numbered = True
            elif version is None:
                version = "1.0.0"

            pkg_dir = os.path.join(self.packages_dir, name, version)
            os.makedirs(pkg_dir, exist_ok=True)
            stored_name = ("%s-%s.%s" % (name, version, file_ext)) if tool_mode \
                else ("%s-%s.zip" % (name, version))
            final_path = os.path.join(pkg_dir, stored_name)
            if tool_mode:
                shutil.move(raw_path, final_path)   # 同盘零拷贝改名，500MB 不进内存
                file_size = os.path.getsize(final_path)
            else:
                with open(final_path, "wb") as fh:
                    fh.write(raw)
                file_size = len(raw)

            if not pkg:
                cur = db.execute(
                    "INSERT INTO packages (name,display_name,type,summary,description,category,tags,"
                    "author_id,author_name,publish_status,needs_review,platform,file_ext) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (name, display_name, ptype, summary, description, category or None,
                     tags, viewer["id"], author_name, "private", needs_review,
                     platform if tool_mode else None, file_ext if tool_mode else None))
                package_id = cur.lastrowid
            else:
                package_id = pkg["id"]
                upd = {}

                def _sync(col, val):
                    if (pkg[col] or "") != (val or ""):
                        upd[col] = val
                        changes.append("%s：%s → %s" % (col, pkg[col] or "（空）", val or "（空）"))

                if "display_name" in declared:
                    _sync("display_name", display_name)
                if "summary" in declared:
                    _sync("summary", summary)
                if "description" in declared:
                    _sync("description", description)
                if "tags" in declared:
                    old = set(_split_tags(pkg["tags"]))
                    merged = [t for t in list(old) + _split_tags(tags)][:MAX_TAGS]
                    _sync("tags", ",".join(merged))
                if tool_mode and platform:
                    _sync("platform", platform)
                if needs_review:
                    upd["needs_review"] = 1
                if upd:
                    db.execute("UPDATE packages SET %s, updated_at=datetime('now') WHERE id=?"
                               % ", ".join("%s=?" % k for k in upd), list(upd.values()) + [package_id])

            vcur = db.execute(
                "INSERT INTO package_versions (package_id,version,changelog,file_path,file_size,sha256,"
                "content_sig,uploaded_by,needs_review,status) VALUES (?,?,?,?,?,?,?,?,?,'approved')",
                (package_id, version, str(meta.get("changelog") or ""), final_path, file_size,
                 new_sha, new_sig, viewer["id"], needs_review))
            version_id = vcur.lastrowid
            db.execute("UPDATE packages SET latest_version_id=?, updated_at=datetime('now') WHERE id=?",
                       (version_id, package_id))
            # 审核中重新上传新版本时，待审申请改为绑定最新版本，避免通过后冻结旧版本
            db.execute("UPDATE publish_requests SET version_id=? "
                       "WHERE package_id=? AND status='pending'", (version_id, package_id))
            result = dict(db.execute("SELECT * FROM packages WHERE id=?", (package_id,)).fetchone())
        if auto_numbered:
            warnings.append("源包未声明 version，系统已自动编号为 v%s" % version)
        info.update(name=name, version=version, is_update=bool(pkg),
                    asset_type=ptype, changes=changes, warnings=warnings)
        result["_info"] = info
        return result, []

    # ---- 分片上传（工具包与更新包共用同一条流式通道）----
    def chunk_init(self, current):
        self._gc_chunks()
        upload_id = "%s_%s" % (current["id"], secrets.token_hex(16))
        os.makedirs(os.path.join(self.chunks_dir, upload_id), exist_ok=True)
        return upload_id

    def chunk_dir(self, upload_id, current):
        """upload_id 前缀必须是当前平台 account id：既防路径穿越也防越权续传。"""
        m = CHUNK_ID_RE.match(upload_id or "")
        if not m or m.group(1) != current["id"]:
            return None
        return os.path.join(self.chunks_dir, upload_id)

    def chunk_received(self, upload_id, current):
        d = self.chunk_dir(upload_id, current)
        if not d:
            raise HubError("上传会话无效，请刷新页面重试", 400)
        got = []
        if os.path.isdir(d):
            for fn in os.listdir(d):
                if fn.endswith(".part") and fn[:-5].isdigit():
                    got.append(int(fn[:-5]))
        return sorted(got)

    def chunk_target(self, upload_id, index, current):
        d = self.chunk_dir(upload_id, current)
        if not d:
            raise HubError("上传会话无效，请刷新页面重试", 400)
        if index < 0 or index >= MAX_CHUNKS:
            raise HubError("分片序号越界", 400)
        os.makedirs(d, exist_ok=True)
        return os.path.join(d, "%06d.part" % index)

    def _gc_chunks(self, keep_dir=None):
        now = time.time()
        if not os.path.isdir(self.chunks_dir):
            return
        for name in os.listdir(self.chunks_dir):
            path = os.path.join(self.chunks_dir, name)
            if path == keep_dir or not os.path.isdir(path):
                continue
            try:
                if now - os.path.getmtime(path) > CHUNK_TTL:
                    shutil.rmtree(path, ignore_errors=True)
            except OSError:
                pass

    def chunk_merge(self, upload_id, total, current):
        """流式合并分片到临时文件；返回临时路径，由调用方入库后清理。"""
        d = self.chunk_dir(upload_id, current)
        if not d or not os.path.isdir(d):
            raise HubError("上传会话已失效，请重新上传", 400)
        if total <= 0 or total >= MAX_CHUNKS:
            raise HubError("分片总数无效", 400)
        missing = [i for i in range(total)
                   if not os.path.isfile(os.path.join(d, "%06d.part" % i))]
        if missing:
            raise HubError("缺少 %d 个分片，上传未完成" % len(missing), 400)
        fd, tmp_path = tempfile.mkstemp(prefix="hub-merge-", suffix=".part", dir=self.tmp_dir)
        os.close(fd)
        try:
            with open(tmp_path, "wb") as out:
                for i in range(total):
                    with open(os.path.join(d, "%06d.part" % i), "rb") as fh:
                        shutil.copyfileobj(fh, out, 4 * MB)
            size = os.path.getsize(tmp_path)
            if size <= 0:
                raise HubError("合并后的文件为空，请重新上传", 400)
            if size > max(TOOL_MAX_MB, APP_UPDATE_MAX_MB) * MB:
                raise HubError("文件 %dMB 超过上限 %dMB" % (size // MB, TOOL_MAX_MB), 400)
        except Exception:
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
            raise
        return tmp_path

    def chunk_cleanup(self, upload_id, current):
        """只有入库成功才回收分片；失败保留 24h 供改完表单直接重试。"""
        d = self.chunk_dir(upload_id, current)
        if d and os.path.isdir(d):
            shutil.rmtree(d, ignore_errors=True)

    # ---- 工作台更新包分发（平台内唯一一套协议）----
    def update_latest_row(self, channel):
        """按严格语义化版本取该通道最新的已上架记录（1.10.0 > 1.9.0）。"""
        with self.db() as db:
            rows = db.execute("SELECT * FROM app_updates WHERE channel=? AND is_active=1",
                              (channel,)).fetchall()
        best, best_key = None, None
        for row in rows:
            key = parse_update_version(row["version"])
            if key and (best_key is None or key > best_key):
                best, best_key = dict(row), key
        return best

    def update_list(self):
        with self.db() as db:
            rows = db.execute("SELECT * FROM app_updates ORDER BY id DESC").fetchall()
        return [dict(r) for r in rows]

    def update_import(self, tmp_path, viewer, meta):
        """导入更新包（调用方已保证 viewer 是 admin）。返回 (row, errors)。"""
        version = str(meta.get("version") or "").strip().lstrip("vV")
        channel = str(meta.get("channel") or APP_UPDATE_DEFAULT_CHANNEL).strip().lower()
        notes = str(meta.get("notes") or "").strip()
        min_version = str(meta.get("min_version") or "").strip().lstrip("vV")
        force = 1 if str(meta.get("force_update") or "").lower() in ("1", "on", "true", "yes") else 0
        filename = str(meta.get("filename") or "")
        if not parse_update_version(version):
            return None, ["版本号必须是三段数字，例如 1.2.0"]
        if channel not in APP_UPDATE_CHANNELS:
            return None, ["未知更新通道"]
        if len(notes) > APP_UPDATE_NOTES_MAX:
            return None, ["更新说明最长 %d 字" % APP_UPDATE_NOTES_MAX]
        if min_version and not parse_update_version(min_version):
            return None, ["最低版本 min_version 必须是三段数字"]
        ext = _update_ext(filename)
        if ext not in APP_UPDATE_EXTS:
            return None, ["不支持的更新包格式 %s（允许：%s）"
                          % (ext or "未知", " ".join(APP_UPDATE_EXTS))]
        if not os.path.isfile(tmp_path):
            return None, ["更新包文件缺失"]
        size = os.path.getsize(tmp_path)
        if size <= 0:
            return None, ["更新包为空"]
        if size > APP_UPDATE_MAX_MB * MB:
            return None, ["更新包 %dMB 超过上限 %dMB" % (size // MB, APP_UPDATE_MAX_MB)]
        with self.db() as db:
            if db.execute("SELECT 1 FROM app_updates WHERE version=? AND channel=?",
                          (version, channel)).fetchone():
                return None, ["该通道的 %s 版本已存在，请先删除或换版本号" % version]
            digest = _sha256_of_file(tmp_path)
            file_name = _safe_update_filename(filename, version, ext)
            dest_dir = os.path.join(self.updates_dir, channel, version)
            os.makedirs(dest_dir, exist_ok=True)
            dest = os.path.join(dest_dir, file_name)
            shutil.move(tmp_path, dest)
            cur = db.execute(
                "INSERT INTO app_updates (version,channel,file_name,file_path,file_size,sha256,"
                "notes,min_version,force_update,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (version, channel, file_name, dest, size, digest, notes,
                 min_version, force, viewer["id"]))
            row = db.execute("SELECT * FROM app_updates WHERE id=?", (cur.lastrowid,)).fetchone()
        return dict(row), []

    def update_toggle(self, rid):
        """上架 / 下架。下架后客户端查不到，旧签名链接同时失效。"""
        with self.db() as db:
            row = db.execute("SELECT * FROM app_updates WHERE id=?", (rid,)).fetchone()
            if not row:
                return None
            state = 0 if row["is_active"] else 1
            db.execute("UPDATE app_updates SET is_active=? WHERE id=?", (state, rid))
        return state

    def update_delete(self, rid):
        with self.db() as db:
            row = db.execute("SELECT * FROM app_updates WHERE id=?", (rid,)).fetchone()
            if not row:
                return None
            db.execute("DELETE FROM app_updates WHERE id=?", (rid,))
        # channel 来自受控枚举、version 由三段数字正则校验过，拼出的路径不可能穿越
        ver_dir = os.path.join(self.updates_dir, row["channel"], row["version"])
        if os.path.isdir(ver_dir):
            shutil.rmtree(ver_dir, ignore_errors=True)
        return dict(row)

    def update_download(self, version, channel, exp, sig):
        """验签下载：签名缺失/过期/不符 → 403；已下架 → 404。返回 (path, filename)。"""
        if not channel or not sig or not exp:
            raise HubError("缺少下载签名", 403)
        if exp < int(time.time()):
            raise HubError("下载链接已过期，请重新检查更新", 403)
        if not hmac.compare_digest(str(sig), self.update_sign(version, channel, exp)):
            raise HubError("下载签名无效", 403)
        with self.db() as db:
            row = db.execute(
                "SELECT * FROM app_updates WHERE version=? AND channel=? AND is_active=1",
                (version, channel)).fetchone()
            if not row or not os.path.isfile(row["file_path"]):
                raise HubError("该版本不存在或已下架", 404)
            db.execute("UPDATE app_updates SET download_count=download_count+1 WHERE id=?",
                       (row["id"],))
        return row["file_path"], row["file_name"]


    # ------------------------------------------------------------------
    # 发布审核（V1.6 口径：广场冻结版本，作者继续迭代不影响访客）
    # ------------------------------------------------------------------
    def workspace(self, viewer, q="", category="", status=""):
        """个人能力仓库：只看自己的包（管理员的审核走 /publish/pending）。"""
        cond = ["p.author_id=?"]
        params = [viewer["id"]]
        if q:
            cond.append("(p.name LIKE ? OR p.display_name LIKE ? OR p.summary LIKE ?)")
            like = "%" + q + "%"
            params += [like, like, like]
        if category:
            cond.append("p.category=?")
            params.append(category)
        if status in ("private", "pending", "published", "rejected"):
            cond.append("p.publish_status=?")
            params.append(status)
        sql = ("SELECT p.*, "
               "(SELECT version FROM package_versions v WHERE v.id=p.latest_version_id) AS latest_version, "
               "(SELECT version FROM package_versions v2 WHERE v2.id=p.published_version_id) AS published_version, "
               "(SELECT review_note FROM publish_requests r WHERE r.package_id=p.id "
               "  AND r.status='rejected' ORDER BY r.id DESC LIMIT 1) AS reject_note "
               "FROM packages p WHERE " + " AND ".join(cond) +
               " ORDER BY p.updated_at DESC, p.id DESC")
        with self.db() as db:
            rows = db.execute(sql, params).fetchall()
        return [dict(r) for r in rows]

    def publish_request(self, viewer, name, meta):
        meta = meta or {}
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            pkg = db.execute("SELECT * FROM packages WHERE name=?", (name,)).fetchone()
            if not pkg:
                raise HubError("资源不存在", 404)
            if pkg["author_id"] != viewer["id"] and viewer.get("role") != "admin":
                raise HubError("只有资源作者可提交发布申请", 403)
            if pkg["publish_status"] == "pending":
                raise HubError("已有待审核的发布申请，请等待审核结果", 400)
            ver = db.execute("SELECT * FROM package_versions WHERE package_id=? "
                             "ORDER BY id DESC LIMIT 1", (pkg["id"],)).fetchone()
            if not ver:
                raise HubError("该资源暂无可用版本，无法发布", 400)
            category = str(meta.get("category") or pkg["category"] or "未分类").strip()
            if category not in CATEGORIES:
                category = pkg["category"] or "未分类"
            summary = str(meta.get("summary") or pkg["summary"] or "").strip()[:200]
            tags = str(meta.get("tags") or pkg["tags"] or "").strip()
            note = str(meta.get("note") or "").strip()[:NOTE_MAX]
            kind = "update" if pkg["publish_status"] == "published" else "publish"
            db.execute("UPDATE packages SET publish_status='pending', updated_at=datetime('now') "
                       "WHERE id=?", (pkg["id"],))
            cur = db.execute(
                "INSERT INTO publish_requests (package_id,version_id,kind,status,category,tags,"
                "summary,note,submitted_by) VALUES (?,?,?,?,?,?,?,?,?)",
                (pkg["id"], ver["id"], kind, "pending", category, tags, summary, note, viewer["id"]))
            row = dict(db.execute("SELECT * FROM publish_requests WHERE id=?",
                                  (cur.lastrowid,)).fetchone())
        return row

    def publish_withdraw(self, viewer, name):
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            pkg = db.execute("SELECT * FROM packages WHERE name=?", (name,)).fetchone()
            if not pkg:
                raise HubError("资源不存在", 404)
            if pkg["author_id"] != viewer["id"] and viewer.get("role") != "admin":
                raise HubError("只有资源作者可撤回", 403)
            db.execute("UPDATE packages SET publish_status='private', published_version_id=NULL, "
                       "updated_at=datetime('now') WHERE id=?", (pkg["id"],))
            db.execute("UPDATE publish_requests SET status='withdrawn' "
                       "WHERE package_id=? AND status='pending'", (pkg["id"],))
        return {"ok": True}

    def publish_pending(self):
        with self.db() as db:
            rows = db.execute(
                "SELECT r.*, p.name AS pkg_name, p.display_name, p.type, p.author_name, "
                "p.download_count, p.summary, p.category, p.tags, "
                "v.version AS cur_version, v.file_size, v.needs_review, v.changelog, "
                "pub.version AS published_version "
                "FROM publish_requests r JOIN packages p ON r.package_id=p.id "
                "JOIN package_versions v ON r.version_id=v.id AND v.package_id=p.id "
                "LEFT JOIN package_versions pub ON pub.id=p.published_version_id "
                "WHERE r.status='pending' AND p.publish_status='pending' ORDER BY r.id DESC").fetchall()
        return [dict(r) for r in rows]

    def publish_recent(self, limit=10):
        with self.db() as db:
            rows = db.execute(
                "SELECT r.*, p.name AS pkg_name, p.display_name FROM publish_requests r "
                "JOIN packages p ON r.package_id=p.id "
                "WHERE r.status IN ('approved','rejected','withdrawn') "
                "ORDER BY r.id DESC LIMIT ?", (limit,)).fetchall()
        return [dict(r) for r in rows]

    @staticmethod
    def _check_review_version(req, version_id):
        if type(version_id) is not int or req["version_id"] != version_id:
            raise HubError("待审版本已变化或缺少版本信息，请刷新申请并重新核对文件。", 409)

    def publish_review(self, viewer, rid, action, note, version_id):
        """审核：通过 → 冻结该版本为广场版本；驳回 → 退回个人仓库。均发站内消息。"""
        if action not in ("approve", "reject"):
            raise HubError("未知审核动作", 400)
        note = str(note or "").strip()[:NOTE_MAX]
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            if viewer.get("must_change_password") or not self.can_review(viewer, db):
                raise HubError("仅管理员或审核员可执行此操作", 403)
            req = db.execute("SELECT * FROM publish_requests WHERE id=?", (rid,)).fetchone()
            if not req or req["status"] != "pending":
                raise HubError("申请不存在或已处理", 404)
            self._check_review_version(req, version_id)
            pkg = db.execute(
                "SELECT p.* FROM packages p JOIN package_versions v ON v.package_id=p.id "
                "WHERE p.id=? AND p.publish_status='pending' AND v.id=?",
                (req["package_id"], version_id)).fetchone()
            if not pkg:
                raise HubError("资源不存在", 404)
            if action == "approve":
                db.execute("UPDATE publish_requests SET status='approved', review_note=?, "
                           "reviewed_by=?, reviewed_at=datetime('now') WHERE id=?",
                           (note, viewer["id"], rid))
                db.execute("UPDATE packages SET publish_status='published', published_version_id=?, "
                           "updated_at=datetime('now') WHERE id=?", (req["version_id"], pkg["id"]))
                upd = {}
                if req["category"] in CATEGORIES:
                    upd["category"] = req["category"]
                if req["tags"]:
                    upd["tags"] = req["tags"]
                if req["summary"]:
                    upd["summary"] = req["summary"]
                if upd:
                    db.execute("UPDATE packages SET %s WHERE id=?"
                               % ", ".join("%s=?" % k for k in upd),
                               list(upd.values()) + [pkg["id"]])
                self._notify(db, pkg["author_id"], "review_passed",
                             "《%s》已通过审核，已上架能力广场" % (pkg["display_name"] or pkg["name"]),
                             body=note or "审核通过", link="#hub/" + pkg["name"],
                             actor=viewer, target_type="publish_request", target_id=rid)
            else:
                db.execute("UPDATE publish_requests SET status='rejected', review_note=?, "
                           "reviewed_by=?, reviewed_at=datetime('now') WHERE id=?",
                           (note or "未通过审核", viewer["id"], rid))
                db.execute("UPDATE packages SET publish_status='rejected', "
                           "updated_at=datetime('now') WHERE id=?", (pkg["id"],))
                self._notify(db, pkg["author_id"], "review_rejected",
                             "《%s》的发布申请被驳回" % (pkg["display_name"] or pkg["name"]),
                             body=note or "未通过审核", link="#hub/" + pkg["name"],
                             actor=viewer, target_type="publish_request", target_id=rid)
        return {"ok": True, "status": "approved" if action == "approve" else "rejected"}

    def publish_review_detail(self, rid, version_id=None):
        """审核用：返回申请单对应版本的元数据、文件清单与入口文档预览。"""
        with self.db() as db:
            req = db.execute(
                "SELECT r.*, p.name AS pkg_name, p.display_name, p.type, p.author_name, "
                "p.description AS pkg_description, p.summary AS pkg_summary, "
                "p.category AS pkg_category, p.tags AS pkg_tags, p.platform AS pkg_platform "
                "FROM publish_requests r JOIN packages p ON r.package_id=p.id "
                "WHERE r.id=? AND r.status='pending' AND p.publish_status='pending'",
                (rid,)).fetchone()
            if not req:
                raise HubError("审核申请不存在", 404)
            if version_id is not None:
                self._check_review_version(req, version_id)
            ver = db.execute("SELECT * FROM package_versions WHERE id=? AND package_id=?",
                             (req["version_id"], req["package_id"])).fetchone()
            if not ver:
                raise HubError("申请对应的版本不存在", 404)
        ver = dict(ver)
        path = ver.get("file_path") or ""
        if not os.path.isfile(path):
            raise HubError("资源文件缺失，无法查看", 404)
        files, preview = [], None
        if req["type"] in ("skill", "expert"):
            try:
                with zipfile.ZipFile(path) as zf:
                    for zi in zf.infolist():
                        norm = zi.filename.replace("\\", "/")
                        if norm.endswith("/") or zi.is_dir():
                            continue
                        files.append({"path": norm, "size": zi.file_size,
                                      "executable": norm.lower().endswith(EXEC_EXTS)})
                    for cand in ("SKILL.md", "EXPERT.md", "manifest.yaml", "README.md"):
                        entry, text = _find_entry(zf, cand)
                        if entry is not None:
                            body = text or ""
                            preview = {"path": entry, "content": body[:30000],
                                       "truncated": len(body) > 30000}
                            break
            except (zipfile.BadZipFile, OSError):
                raise HubError("资源压缩包无法读取", 422)
        else:
            files.append({"path": os.path.basename(path), "size": ver.get("file_size") or 0, "executable": True})
        version = {k: v for k, v in ver.items() if k not in ("file_path", "content_sig")}
        return {"request": dict(req), "version": version, "files": files, "preview": preview}

    def publish_review_download(self, rid, version_id=None):
        """审核员下载待审包：只按待审申请单定位版本，不放宽普通私有包的可见范围。"""
        with self.db() as db:
            row = db.execute(
                "SELECT r.version_id, p.name AS pkg_name, p.type AS pkg_type, p.file_ext AS file_ext, "
                "v.version AS version, v.file_path AS file_path "
                "FROM publish_requests r JOIN packages p ON r.package_id=p.id "
                "JOIN package_versions v ON r.version_id=v.id AND v.package_id=p.id "
                "WHERE r.id=? AND r.status='pending' AND p.publish_status='pending'", (rid,)).fetchone()
        if not row:
            raise HubError("审核申请不存在", 404)
        if version_id is not None:
            self._check_review_version(row, version_id)
        if not row["file_path"] or not os.path.isfile(row["file_path"]):
            raise HubError("资源文件缺失，无法下载", 404)
        suffix = (row["file_ext"] or "bin") if row["pkg_type"] == "tool" else "zip"
        filename = "%s-%s.%s" % (row["pkg_name"], row["version"], suffix)
        return row["file_path"], filename

    def package_edit(self, viewer, name, meta):
        """作者或管理员编辑资源展示信息；不改资源标识 name，也不改版本内容。"""
        meta = meta or {}
        with self.db() as db:
            pkg = db.execute("SELECT * FROM packages WHERE name=?", (name,)).fetchone()
            if not pkg:
                raise HubError("资源不存在", 404)
            if pkg["author_id"] != viewer["id"] and viewer.get("role") != "admin":
                raise HubError("只有资源作者或管理员可编辑资源信息", 403)
            upd = {}
            if "display_name" in meta:
                dn = str(meta.get("display_name") or "").strip()[:80]
                if not dn:
                    raise HubError("显示名称不能为空", 422)
                if dn != (pkg["display_name"] or ""):
                    upd["display_name"] = dn
            if "summary" in meta:
                summary = str(meta.get("summary") or "").strip()[:200]
                if summary != (pkg["summary"] or ""):
                    upd["summary"] = summary
            if "description" in meta:
                desc = str(meta.get("description") or "").strip()[:4000]
                if desc != (pkg["description"] or ""):
                    upd["description"] = desc
            if "category" in meta:
                cat = str(meta.get("category") or "").strip()
                if cat and cat not in CATEGORIES:
                    raise HubError("未知分类：%s" % cat, 422)
                if cat and cat != (pkg["category"] or ""):
                    upd["category"] = cat
            if "tags" in meta:
                seen = []
                for t in _split_tags(meta.get("tags")):
                    if len(t) <= MAX_TAG_LEN and t not in seen:
                        seen.append(t)
                tags = ",".join(seen[:MAX_TAGS])
                if tags != (pkg["tags"] or ""):
                    upd["tags"] = tags
            if pkg["type"] == "tool" and "platform" in meta:
                plats = _split_tags(meta.get("platform"))
                if not plats:
                    raise HubError("请至少选择一个适用平台", 422)
                bad = [p for p in plats if p not in PLATFORMS]
                if bad:
                    raise HubError("未知适用平台：%s" % "、".join(bad), 422)
                platform = ",".join(plats)
                if platform != (pkg["platform"] or ""):
                    upd["platform"] = platform
            if not upd:
                return dict(pkg)
            cols = list(upd)
            db.execute("UPDATE packages SET %s, updated_at=datetime('now') WHERE id=?"
                       % ", ".join("%s=?" % c for c in cols),
                       [upd[c] for c in cols] + [pkg["id"]])
            return dict(db.execute("SELECT * FROM packages WHERE id=?", (pkg["id"],)).fetchone())

    # ------------------------------------------------------------------
    # 站内消息（不给自己发 / 点赞 dedup / 按收件人严格隔离 / link 存裸 hash）
    # ------------------------------------------------------------------
    @staticmethod
    def _notify(db, user_id, kind, title, body="", link="", actor=None,
                target_type=None, target_id=None, dedup=False):
        if not user_id:
            return None
        actor_id = actor.get("id") if isinstance(actor, dict) else None
        actor_name = (actor.get("name") or actor.get("login") or "") if isinstance(actor, dict) else ""
        if actor_id and actor_id == user_id:
            return None
        if dedup:
            cond = ["user_id=?", "kind=?", "is_read=0"]
            params = [user_id, kind]
            if actor_id:
                cond.append("actor_id=?")
                params.append(actor_id)
            if target_type:
                cond.append("target_type=?")
                params.append(target_type)
            if target_id is not None:
                cond.append("target_id=?")
                params.append(target_id)
            if db.execute("SELECT 1 FROM notifications WHERE " + " AND ".join(cond) + " LIMIT 1",
                          params).fetchone():
                return None
        cur = db.execute(
            "INSERT INTO notifications (user_id,kind,title,body,link,actor_id,actor_name,"
            "target_type,target_id) VALUES (?,?,?,?,?,?,?,?,?)",
            (user_id, kind, title, body or "", link or "", actor_id, actor_name,
             target_type, target_id))
        return cur.lastrowid

    def notifications(self, viewer, box="all", kind="", limit=50, offset=0):
        cond = ["user_id=?"]
        params = [viewer["id"]]
        if box == "unread":
            cond.append("is_read=0")
        if kind in NOTIFY_KINDS:
            cond.append("kind=?")
            params.append(kind)
        limit = max(1, min(200, int(limit or 50)))
        offset = max(0, int(offset or 0))
        with self.db() as db:
            rows = db.execute(
                "SELECT * FROM notifications WHERE " + " AND ".join(cond) +
                " ORDER BY id DESC LIMIT ? OFFSET ?", params + [limit, offset]).fetchall()
            total = db.execute("SELECT COUNT(*) AS c FROM notifications WHERE " +
                               " AND ".join(cond), params).fetchone()["c"]
            unread = db.execute("SELECT COUNT(*) AS c FROM notifications "
                                "WHERE user_id=? AND is_read=0", (viewer["id"],)).fetchone()["c"]
        return {"items": [dict(r) for r in rows], "unread": unread,
                "total": total, "limit": limit, "offset": offset,
                "has_more": (offset + len(rows)) < total}

    def notification_mark(self, viewer, mid=None, all=False):
        with self.db() as db:
            if all:
                cur = db.execute("UPDATE notifications SET is_read=1, read_at=datetime('now') "
                                 "WHERE user_id=? AND is_read=0", (viewer["id"],))
            else:
                cur = db.execute("UPDATE notifications SET is_read=1, read_at=datetime('now') "
                                 "WHERE id=? AND user_id=? AND is_read=0", (mid, viewer["id"]))
        return {"ok": True, "updated": cur.rowcount}

    def notification_delete(self, viewer, mid):
        with self.db() as db:
            cur = db.execute("DELETE FROM notifications WHERE id=? AND user_id=?",
                             (mid, viewer["id"]))
            if cur.rowcount == 0:
                raise HubError("消息不存在", 404)
        return {"ok": True}

    # ------------------------------------------------------------------
    # 评论 / 点赞（仅对已发布到广场的资源开放）
    # ------------------------------------------------------------------
    @staticmethod
    def _pkg_for_interact(db, name):
        pkg = db.execute("SELECT * FROM packages WHERE name=?", (name,)).fetchone()
        if not pkg:
            raise HubError("资源不存在", 404)
        if pkg["publish_status"] != "published":
            raise HubError("该资源未发布到广场，暂不支持评论与点赞", 403)
        return pkg

    def social_detail(self, viewer, name):
        with self.db() as db:
            pkg = self._pkg_for_interact(db, name)
            rows = db.execute("SELECT * FROM comments WHERE package_id=? AND status='visible' "
                              "ORDER BY id ASC LIMIT 200", (pkg["id"],)).fetchall()
            cc = db.execute("SELECT COUNT(*) AS c FROM comments WHERE package_id=? "
                            "AND status='visible'", (pkg["id"],)).fetchone()["c"]
            lc = db.execute("SELECT COUNT(*) AS c FROM likes WHERE package_id=?",
                            (pkg["id"],)).fetchone()["c"]
            liked = bool(db.execute("SELECT 1 FROM likes WHERE package_id=? AND user_id=?",
                                    (pkg["id"], viewer["id"])).fetchone())
        return {"comments": [dict(r) for r in rows], "comment_count": cc,
                "like_count": lc, "liked": liked}

    def add_comment(self, viewer, name, content):
        text = str(content or "").strip()
        if len(text) < COMMENT_MIN_LEN:
            raise HubError("评论至少 %d 个字" % COMMENT_MIN_LEN, 400)
        if len(text) > COMMENT_MAX_LEN:
            raise HubError("评论最多 %d 个字（当前 %d）" % (COMMENT_MAX_LEN, len(text)), 400)
        with self.db() as db:
            pkg = self._pkg_for_interact(db, name)
            cur = db.execute("INSERT INTO comments (package_id,user_id,user_name,content) "
                             "VALUES (?,?,?,?)",
                             (pkg["id"], viewer["id"], viewer.get("name") or viewer.get("login") or "", text))
            self._notify(db, pkg["author_id"], "comment",
                         "%s 评论了《%s》" % (viewer.get("name") or viewer.get("login") or "有人",
                                           pkg["display_name"] or pkg["name"]),
                         body=text[:80], link="#hub/" + pkg["name"], actor=viewer,
                         target_type="package", target_id=pkg["id"])
            row = dict(db.execute("SELECT * FROM comments WHERE id=?",
                                  (cur.lastrowid,)).fetchone())
        return row

    def delete_comment(self, viewer, cid):
        with self.db() as db:
            cmt = db.execute("SELECT * FROM comments WHERE id=?", (cid,)).fetchone()
            if not cmt:
                raise HubError("评论不存在", 404)
            if cmt["user_id"] != viewer["id"] and viewer.get("role") != "admin":
                raise HubError("只能删除自己的评论", 403)
            db.execute("UPDATE comments SET status='hidden', updated_at=datetime('now') "
                       "WHERE id=?", (cid,))
        return {"ok": True}

    def toggle_like(self, viewer, name):
        with self.db() as db:
            pkg = self._pkg_for_interact(db, name)
            hit = db.execute("SELECT 1 FROM likes WHERE package_id=? AND user_id=?",
                             (pkg["id"], viewer["id"])).fetchone()
            if hit:
                db.execute("DELETE FROM likes WHERE package_id=? AND user_id=?",
                           (pkg["id"], viewer["id"]))
                liked = False
            else:
                db.execute("INSERT INTO likes (package_id,user_id) VALUES (?,?)",
                           (pkg["id"], viewer["id"]))
                liked = True
                self._notify(db, pkg["author_id"], "like",
                             "%s 赞了《%s》" % (viewer.get("name") or viewer.get("login") or "有人",
                                             pkg["display_name"] or pkg["name"]),
                             link="#hub/" + pkg["name"], actor=viewer,
                             target_type="package", target_id=pkg["id"], dedup=True)
            count = db.execute("SELECT COUNT(*) AS c FROM likes WHERE package_id=?",
                               (pkg["id"],)).fetchone()["c"]
        return {"liked": liked, "count": count}

    # ------------------------------------------------------------------
    # 智能体记忆（长期区可改、日志区 append-only；严格按 account id 隔离）
    # ------------------------------------------------------------------
    @staticmethod
    def _own_profile(db, viewer, pid):
        row = db.execute("SELECT * FROM memory_profiles WHERE id=? AND user_id=?",
                         (pid, viewer["id"])).fetchone()
        if not row:
            raise HubError("记忆不存在或无权访问", 404)
        return row

    def memory_profiles(self, viewer):
        with self.db() as db:
            rows = db.execute(
                "SELECT p.*, "
                "(SELECT COUNT(*) FROM memory_entries e WHERE e.profile_id=p.id) AS entry_count, "
                "(SELECT COUNT(*) FROM memory_entries e WHERE e.profile_id=p.id AND e.section='daily') AS daily_count, "
                "(SELECT COALESCE(SUM(LENGTH(e.content)),0) FROM memory_entries e WHERE e.profile_id=p.id) AS char_count "
                "FROM memory_profiles p WHERE p.user_id=? ORDER BY p.updated_at DESC, p.id DESC",
                (viewer["id"],)).fetchall()
        return [dict(r) for r in rows]

    def memory_profile_create(self, viewer, meta):
        name = str(meta.get("name") or "").strip()
        if not name:
            raise HubError("记忆名称不能为空", 400)
        if len(name) > MEMORY_NAME_MAX:
            raise HubError("记忆名称不超过 %d 字" % MEMORY_NAME_MAX, 400)
        scope = str(meta.get("scope") or "project").strip()
        if scope not in MEMORY_SCOPES:
            scope = "project"
        with self.db() as db:
            if db.execute("SELECT 1 FROM memory_profiles WHERE user_id=? AND name=?",
                          (viewer["id"], name)).fetchone():
                raise HubError("已存在同名记忆「%s」" % name, 400)
            cur = db.execute("INSERT INTO memory_profiles (user_id,name,description,scope) "
                             "VALUES (?,?,?,?)",
                             (viewer["id"], name, str(meta.get("description") or "").strip()[:MEMORY_DESC_MAX], scope))
            row = dict(db.execute("SELECT * FROM memory_profiles WHERE id=?",
                                  (cur.lastrowid,)).fetchone())
        return row

    def memory_profile_update(self, viewer, pid, meta):
        with self.db() as db:
            self._own_profile(db, viewer, pid)
            upd = {}
            if "name" in meta:
                name = str(meta.get("name") or "").strip()
                if not name or len(name) > MEMORY_NAME_MAX:
                    raise HubError("记忆名称须为 1-%d 字" % MEMORY_NAME_MAX, 400)
                if db.execute("SELECT 1 FROM memory_profiles WHERE user_id=? AND name=? AND id<>?",
                              (viewer["id"], name, pid)).fetchone():
                    raise HubError("已存在同名记忆「%s」" % name, 400)
                upd["name"] = name
            if "description" in meta:
                upd["description"] = str(meta.get("description") or "").strip()[:MEMORY_DESC_MAX]
            if meta.get("scope") in MEMORY_SCOPES:
                upd["scope"] = meta["scope"]
            if upd:
                db.execute("UPDATE memory_profiles SET %s, updated_at=datetime('now') WHERE id=?"
                           % ", ".join("%s=?" % k for k in upd), list(upd.values()) + [pid])
            row = dict(db.execute("SELECT * FROM memory_profiles WHERE id=?", (pid,)).fetchone())
        return row

    def memory_profile_delete(self, viewer, pid):
        with self.db() as db:
            self._own_profile(db, viewer, pid)
            db.execute("DELETE FROM memory_entries WHERE profile_id=?", (pid,))
            db.execute("DELETE FROM memory_profiles WHERE id=?", (pid,))
        return {"ok": True}

    def memory_entries(self, viewer, pid, section="", keyword=""):
        cond = ["profile_id=?"]
        params = [pid]
        if section in ("long", "daily"):
            cond.append("section=?")
            params.append(section)
        if keyword:
            cond.append("content LIKE ?")
            params.append("%" + str(keyword)[:80] + "%")
        with self.db() as db:
            self._own_profile(db, viewer, pid)
            rows = db.execute(
                "SELECT * FROM memory_entries WHERE " + " AND ".join(cond) +
                " ORDER BY CASE WHEN section='long' THEN 0 ELSE 1 END, id DESC", params).fetchall()
        return [dict(r) for r in rows]

    def memory_entry_add(self, viewer, pid, meta):
        content = str(meta.get("content") or "").strip()
        if not content:
            raise HubError("记忆内容不能为空", 400)
        if len(content) > MEMORY_MAX_ENTRY_LEN:
            raise HubError("单条记忆不超过 %d 字" % MEMORY_MAX_ENTRY_LEN, 400)
        section = str(meta.get("section") or "long").strip()
        if section not in ("long", "daily"):
            section = "long"
        entry_date = None
        if section == "daily":
            import datetime as _dt
            entry_date = str(meta.get("entry_date") or "").strip() or _dt.date.today().isoformat()
            if not re.match(r"^\d{4}-\d{2}-\d{2}$", entry_date):
                raise HubError("日志日期格式应为 YYYY-MM-DD", 400)
        with self.db() as db:
            self._own_profile(db, viewer, pid)
            cur = db.execute("INSERT INTO memory_entries (profile_id,section,entry_date,content,source) "
                             "VALUES (?,?,?,?,?)",
                             (pid, section, entry_date, content, str(meta.get("source") or "manual")))
            db.execute("UPDATE memory_profiles SET updated_at=datetime('now') WHERE id=?", (pid,))
            row = dict(db.execute("SELECT * FROM memory_entries WHERE id=?",
                                  (cur.lastrowid,)).fetchone())
        return row

    def memory_entry_update(self, viewer, pid, eid, content):
        text = str(content or "").strip()
        if not text or len(text) > MEMORY_MAX_ENTRY_LEN:
            raise HubError("记忆内容须为 1-%d 字" % MEMORY_MAX_ENTRY_LEN, 400)
        with self.db() as db:
            self._own_profile(db, viewer, pid)
            row = db.execute("SELECT * FROM memory_entries WHERE id=? AND profile_id=?",
                             (eid, pid)).fetchone()
            if not row:
                raise HubError("记忆条目不存在", 404)
            if row["section"] == "daily":
                raise HubError("日志条目只追加、不可改写（可删除后重新追加）", 400)
            db.execute("UPDATE memory_entries SET content=?, updated_at=datetime('now') WHERE id=?",
                       (text, eid))
            db.execute("UPDATE memory_profiles SET updated_at=datetime('now') WHERE id=?", (pid,))
            return dict(db.execute("SELECT * FROM memory_entries WHERE id=?", (eid,)).fetchone())

    def memory_entry_delete(self, viewer, pid, eid):
        with self.db() as db:
            self._own_profile(db, viewer, pid)
            cur = db.execute("DELETE FROM memory_entries WHERE id=? AND profile_id=?", (eid, pid))
            if cur.rowcount == 0:
                raise HubError("记忆条目不存在", 404)
            db.execute("UPDATE memory_profiles SET updated_at=datetime('now') WHERE id=?", (pid,))
        return {"ok": True}

    # ------------------------------------------------------------------
    # 审核员角色（hub 自治任命，账号本体来自平台 identity，不建第二套用户）
    # ------------------------------------------------------------------
    @staticmethod
    def is_admin(account):
        return bool(account) and account.get("role") == "admin"

    def can_review(self, account, db=None):
        """管理员或被任命的审核员可审核发布；每次实时查任命表，撤销即时生效。"""
        if self.is_admin(account):
            return True
        aid = (account or {}).get("id")
        if not aid:
            return False
        if db is None:
            with self.db() as connection:
                return self.can_review(account, connection)
        return bool(db.execute("SELECT 1 FROM hub_reviewers WHERE account_id=?", (aid,)).fetchone())

    def reviewer_list(self):
        with self.db() as db:
            rows = db.execute("SELECT * FROM hub_reviewers ORDER BY created_at DESC, account_id").fetchall()
        return [dict(r) for r in rows]

    def reviewer_appoint(self, admin, account_id, display_name=""):
        if not self.is_admin(admin):
            raise HubError("仅管理员可任命审核员", 403)
        aid = str(account_id or "").strip()
        if not aid or len(aid) > REVIEWER_ID_MAX:
            raise HubError("账号 ID 无效", 400)
        with self.db() as db:
            db.execute("INSERT OR REPLACE INTO hub_reviewers "
                       "(account_id,display_name,appointed_by) VALUES (?,?,?)",
                       (aid, str(display_name or "").strip()[:MEMORY_NAME_MAX], admin.get("id")))
            row = dict(db.execute("SELECT * FROM hub_reviewers WHERE account_id=?",
                                  (aid,)).fetchone())
        return row

    def reviewer_revoke(self, admin, account_id):
        if not self.is_admin(admin):
            raise HubError("仅管理员可撤销审核员", 403)
        with self.db() as db:
            cur = db.execute("DELETE FROM hub_reviewers WHERE account_id=?",
                             (str(account_id or "").strip(),))
            if cur.rowcount == 0:
                raise HubError("该账号不是审核员", 404)
        return {"ok": True}

    # ------------------------------------------------------------------
    # 智能体记忆：批量导入 / 导出（口径对齐 skill-hub memory.py）
    # ------------------------------------------------------------------
    @staticmethod
    def parse_memory_text(content, filename=""):
        """文本 → [(section, entry_date, content), ...]
        · 文件名/名为 YYYY-MM-DD.md → 整体作为该日日志
        · 否则按行首 `## ` 分块；纯标题块（文档头）丢弃；无标题则整篇作为一条长期记忆
        """
        content = (content or "").replace("\r\n", "\n").strip()
        if not content:
            return []
        stem = (filename or "").rsplit("/", 1)[-1]
        stem = re.sub(r"\.(md|markdown|txt)$", "", stem, flags=re.I)
        m = DATE_NAME_RE.match(stem)
        if m:
            return [("daily", m.group(1), content)]
        raw, cur = [], None
        for ln in content.split("\n"):
            if re.match(r"^##\s+", ln):
                if cur is not None:
                    raw.append("\n".join(cur).strip())
                cur = [ln]
            else:
                if cur is None:
                    cur = []
                cur.append(ln)
        if cur is not None:
            raw.append("\n".join(cur).strip())
        blocks = []
        for b in raw:
            if not b:
                continue
            lines = [ln for ln in b.split("\n") if ln.strip()]
            if lines and all(re.match(r"^#{1,6}\s+", ln.strip()) for ln in lines):
                continue
            blocks.append(b)
        if not blocks:
            return [("long", None, content)]
        if len(blocks) == 1 and not re.match(r"^##\s+", blocks[0]):
            return [("long", None, content)]
        return [("long", None, b) for b in blocks]

    @classmethod
    def parse_memory_zip(cls, raw):
        """zip 压缩包 → (items, warnings)。非法路径/非文本/超限项跳过并告警。"""
        out, warnings = [], []
        try:
            zf = zipfile.ZipFile(io.BytesIO(raw))
        except Exception:
            return [], ["不是有效的 zip 压缩包"]
        names = [n for n in zf.namelist() if not n.endswith("/")]
        if len(names) > MEMORY_IMPORT_MAX_FILES:
            return [], ["压缩包内文件数超过上限 %d 个" % MEMORY_IMPORT_MAX_FILES]
        total, cap = 0, MEMORY_IMPORT_MAX_MB * MB
        for n in names:
            norm = n.replace("\\", "/")
            if norm.startswith("/") or ".." in norm.split("/"):
                warnings.append("跳过非法路径：" + n)
                continue
            if not re.search(r"\.(md|markdown|txt)$", norm, re.I):
                continue
            try:
                data = zf.read(n)
            except Exception:
                continue
            total += len(data)
            if total > cap:
                warnings.append("解压内容超过 %dMB，已停止解析后续文件" % MEMORY_IMPORT_MAX_MB)
                break
            out.extend(cls.parse_memory_text(data.decode("utf-8", "ignore"), norm))
        if not out:
            warnings.append("压缩包内没有可解析的 .md / .txt 记忆文件")
        return out, warnings

    def memory_import(self, viewer, pid, items, source="import"):
        """批量写入记忆条目（复用单条校验口径），返回 {imported, skipped, errors}。"""
        if not isinstance(items, list) or not items:
            raise HubError("没有可导入的记忆内容", 400)
        if len(items) > 2000:
            raise HubError("单次导入条目过多（上限 2000）", 400)
        imported, skipped, errors = 0, 0, []
        with self.db() as db:
            self._own_profile(db, viewer, pid)
            for it in items:
                try:
                    # parse_memory_text() 产出 (section, entry_date, content) 元组；
                    # 前端直接提交则为 dict。两种入口都收，统一成 dict。
                    if isinstance(it, (tuple, list)) and len(it) == 3:
                        it = {"section": it[0], "entry_date": it[1], "content": it[2]}
                    if not isinstance(it, dict):
                        raise HubError("条目格式无效")
                    section = str(it.get("section") or "long").strip()
                    entry_date = it.get("entry_date")
                    meta = {"section": section, "content": it.get("content") or ""}
                    if section == "daily":
                        meta["entry_date"] = entry_date
                    row = self.memory_entry_add(viewer, pid, meta)
                    if row:
                        imported += 1
                except HubError as err:
                    skipped += 1
                    if len(errors) < 20:
                        errors.append(str(err))
        return {"ok": True, "imported": imported, "skipped": skipped,
                "errors": errors, "profile": self.memory_profile_row(viewer, pid)}

    def memory_profile_row(self, viewer, pid):
        with self.db() as db:
            self._own_profile(db, viewer, pid)
            return dict(db.execute("SELECT * FROM memory_profiles WHERE id=?", (pid,)).fetchone())

    def memory_export(self, viewer, pid):
        """导出某个记忆身份为 markdown（可放回 WorkBuddy 的 memory 目录）。"""
        with self.db() as db:
            profile = dict(self._own_profile(db, viewer, pid))
            entries = [dict(r) for r in db.execute(
                "SELECT * FROM memory_entries WHERE profile_id=? "
                "ORDER BY CASE WHEN section='long' THEN 0 ELSE 1 END, id", (pid,)).fetchall()]
        lines = ["# " + profile["name"]]
        if profile["description"]:
            lines += ["", profile["description"]]
        longs = [e for e in entries if e["section"] == "long"]
        dailies = [e for e in entries if e["section"] == "daily"]
        if longs:
            lines += ["", "## 长期记忆", ""]
            for e in longs:
                lines += [e["content"], ""]
        if dailies:
            lines += ["", "## 日志", ""]
            for e in sorted(dailies, key=lambda x: (x["entry_date"] or "", x["id"])):
                stamp = e["entry_date"] or (e["created_at"] or "")[:10]
                lines += ["### " + stamp, "", e["content"], ""]
        content = "\n".join(lines).rstrip() + "\n"
        safe = re.sub(r'[\\/:*?"<>|\s]+', "_", (profile["name"] or "memory").strip()) or "memory"
        return {"ok": True, "filename": safe[:40] + ".md", "content": content,
                "entry_count": len(entries), "name": profile["name"]}

    def memory_export_all(self, viewer):
        """导出全部记忆身份（每个一份 markdown），供一次下载打包。"""
        out = []
        for p in self.memory_profiles(viewer):
            one = self.memory_export(viewer, p["id"])
            out.append({"name": p["name"], "filename": one["filename"], "content": one["content"]})
        return {"ok": True, "profiles": out, "count": len(out)}
