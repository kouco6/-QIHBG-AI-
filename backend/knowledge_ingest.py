"""Bridge approved final reviews into the department knowledge base.

The outbox row is written in the same business transaction as the publication.
Delivery to the knowledge store happens after commit (or on the next knowledge
request) and is idempotent through approvalRef + sourceHash.
"""
from __future__ import annotations

import hashlib
import io
import json
import logging
import re
import sqlite3
import threading
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

from knowledge import KnowledgeStore

_LOG = logging.getLogger(__name__)
_LOCK = threading.Lock()
OUTBOX = "kb_ingest_outbox"


def _stamp():
    return datetime.now(timezone.utc).isoformat()


def _json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def _clean_line(value):
    return re.sub(r"\s+", " ", str(value or "")).strip()


def _add(lines, value):
    if isinstance(value, str):
        text = _clean_line(value)
        if text:
            lines.append(text)
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        lines.append(str(value))
    elif isinstance(value, list):
        for item in value:
            _add(lines, item)
    elif isinstance(value, dict):
        for key in ("title", "metric", "headline", "heroVal", "heroSub", "label", "value",
                    "text", "note", "desc", "summary", "caption", "subtitle", "name"):
            _add(lines, value.get(key))


def _append_table(lines, table):
    if not isinstance(table, dict):
        return
    headers = table.get("headers")
    if isinstance(headers, list):
        head = [_clean_line(c) for c in headers if _clean_line(c)]
        if head:
            lines.append(" | ".join(head))
    rows = table.get("rows")
    if isinstance(rows, list):
        for row in rows:
            if isinstance(row, list):
                cells = [_clean_line(c) for c in row if _clean_line(c)]
                if cells:
                    lines.append(" | ".join(cells))


def _dedupe(lines):
    seen, out = set(), []
    for line in lines:
        text = _clean_line(line)
        if text and text not in seen:
            seen.add(text)
            out.append(text)
    return out


def _planning_center_sections(snapshot):
    from planning_center import tiptap_extract_first_table, tiptap_to_bullets

    result = []
    for sec in snapshot.get("sections") or []:
        if not isinstance(sec, dict) or sec.get("enabled") is False:
            continue
        chapter = _clean_line(sec.get("chapter"))
        title = _clean_line(sec.get("title"))
        heading = " · ".join(part for part in (chapter, title) if part) or f"第 {len(result) + 1} 页"
        lines = []

        rich = sec.get("richContent")
        if isinstance(rich, dict) and rich:
            try:
                lines.extend(tiptap_to_bullets(rich))
            except Exception:
                pass

        slots = sec.get("slots")
        if isinstance(slots, dict):
            for value in slots.values():
                _add(lines, value)

        table = sec.get("table") or {}
        if not isinstance(table, dict) or not table.get("headers"):
            extracted = tiptap_extract_first_table(rich) if isinstance(rich, dict) else None
            if extracted:
                table = extracted
        _append_table(lines, table)

        model = sec.get("contentModel")
        if isinstance(model, dict):
            for key in ("headline", "heroVal", "heroSub"):
                _add(lines, model.get(key))
            items = model.get("items")
            if isinstance(items, list):
                for item in items:
                    _add(lines, item)
            extra = model.get("extra")
            if isinstance(extra, dict):
                for value in extra.values():
                    _add(lines, value)
            blocks = model.get("blocks")
            if isinstance(blocks, dict):
                for block in blocks.values():
                    if not isinstance(block, dict):
                        continue
                    for key in ("title", "text", "label", "heroVal", "heroSub", "subtitle"):
                        _add(lines, block.get(key))
                    for key in ("items", "rows"):
                        _add(lines, block.get(key))
                    if isinstance(block.get("headers"), list):
                        _append_table(lines, {"headers": block.get("headers"), "rows": block.get("rows")})
            free_items = model.get("freeItems")
            if isinstance(free_items, list):
                for item in free_items:
                    _add(lines, item)

        content = "\n".join(_dedupe(lines))
        if content:
            result.append({"title": heading[:200], "content": content, "category": "企划沉淀"})
    return result


def extract_pptx_text(payload, max_slides=80):
    """Best-effort visible text from a .pptx package; never evaluates external references."""
    if not isinstance(payload, (bytes, bytearray)) or not payload or len(payload) > 100 * 1024 * 1024:
        return []
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            names = []
            for name in archive.namelist():
                match = re.fullmatch(r"ppt/slides/slide(\d+)\.xml", name)
                if match:
                    names.append((int(match.group(1)), name))
            names.sort()
            slides = []
            for number, name in names[:max_slides]:
                info = archive.getinfo(name)
                if info.file_size > 5 * 1024 * 1024:
                    continue
                root = ET.fromstring(archive.read(name))
                paragraphs = []
                for node in root.iter():
                    if node.tag.rsplit("}", 1)[-1] != "p":
                        continue
                    text = "".join(
                        child.text or "" for child in node.iter()
                        if child.tag.rsplit("}", 1)[-1] == "t"
                    ).strip()
                    if text:
                        paragraphs.append(_clean_line(text))
                if paragraphs:
                    slides.append({"number": number, "lines": paragraphs})
            return slides
    except Exception:
        return []


def _external_sections(db, snapshot, mid):
    ext = snapshot.get("externalFile") or {}
    filename = _clean_line(ext.get("filename"))
    payload = None
    fid = ext.get("id")
    if mid and fid:
        try:
            row = db.execute("SELECT payload FROM wf_files WHERE material=? AND id=?", (mid, fid)).fetchone()
            payload = row[0] if row else None
        except sqlite3.Error:
            payload = None
    if filename.lower().endswith(".pptx") and payload:
        slides = extract_pptx_text(payload)
        if slides:
            content = "\n\n".join(
                f"第 {slide['number']} 页\n" + "\n".join(slide["lines"]) for slide in slides
            )
            return [{"title": "外部终版文件正文", "content": content[:500000], "category": "企划沉淀"}]
    note = f"外部终版文件 {filename or '（未命名）'} 已通过终审。正文为版式文件，未提取到可检索文本，请在企划中心查看原始终版。"
    return [{"title": filename or "外部终版文件", "content": note, "category": "企划沉淀"}]


def _dossier_sections(snapshot):
    dossier = snapshot.get("dossier")
    if not isinstance(dossier, dict) or not dossier.get("nodes"):
        return []
    try:
        from dossier_material import chapter_text
    except Exception:
        return []
    result = []
    try:
        for item in chapter_text(dossier):
            content = _clean_line(" ".join(str(item.get("content") or "").split()))
            if content:
                result.append({"title": _clean_line(item.get("title")) or "调研章节",
                               "content": content[:500000], "category": "企划沉淀"})
    except Exception:
        return []
    return result


def _fallback_sections(snapshot):
    skip = {
        "id", "ids", "assetId", "mediaId", "url", "href", "src", "mime", "hash", "sha256",
        "color", "colors", "style", "styles", "class", "className", "token", "path", "file",
        "material", "projectId", "themePackId", "backgroundId", "headerId", "themePack",
        "chromeAssets", "layouts", "pptxFile", "externalFile", "attachments",
    }
    visible = ("name", "title", "headline", "heroVal", "heroSub", "summary", "text", "content",
               "body", "desc", "label", "value", "note", "caption", "items", "rows", "blocks",
               "children", "sections", "nodes", "dimensions", "applied", "ask", "answer",
               "problem", "solution", "target", "plan", "reason", "conclusion")
    lines = []

    def walk(value, key="", depth=0):
        if depth > 8 or len(lines) > 400:
            return
        if isinstance(value, str):
            text = value.strip()
            if key in visible and text and "data:" not in text and not re.fullmatch(r"[a-f0-9]{24,}", text):
                lines.append(text[:4000])
        elif isinstance(value, list):
            for item in value:
                walk(item, key, depth + 1)
        elif isinstance(value, dict):
            for child_key, child in value.items():
                if child_key in skip or child_key.endswith(("Id", "Ids", "Url", "url", "Color", "Style")):
                    continue
                walk(child, child_key, depth + 1)

    walk(snapshot)
    content = "\n".join(_dedupe(lines))
    if not content:
        return []
    return [{"title": _clean_line(snapshot.get("name")) or "终版内容", "content": content[:500000],
             "category": "企划沉淀"}]


def extract_snapshot_sections(db, snapshot, mid=None):
    if not isinstance(snapshot, dict):
        return []
    kind = snapshot.get("kind")
    if kind == "planning_center":
        if snapshot.get("outputMode") == "external":
            return _external_sections(db, snapshot, mid)
        sections = _planning_center_sections(snapshot)
        if sections:
            return sections
    elif kind == "dossier":
        sections = _dossier_sections(snapshot)
        if sections:
            return sections
    return _fallback_sections(snapshot)


def build_final_payload(db, subject, review_id, mid, artifact="", actor_name="", approved_at=""):
    row = db.execute("SELECT content FROM wf_materials WHERE id=?", (mid,)).fetchone()
    if not row or not row[0]:
        raise ValueError("终版材料不存在。")
    raw = row[0]
    raw_bytes = raw.encode("utf-8") if isinstance(raw, str) else bytes(raw)
    snapshot = json.loads(raw_bytes.decode("utf-8"))
    title = _clean_line(snapshot.get("name"))
    if not title and subject.get("flow"):
        try:
            flow = db.execute("SELECT name FROM wf_flows WHERE id=?", (subject["flow"],)).fetchone()
            title = _clean_line(flow[0]) if flow else ""
        except sqlite3.Error:
            title = ""
    title = title or "企划终版"
    sections = extract_snapshot_sections(db, snapshot, mid)
    if not sections:
        sections = [{"title": title, "content": "终版已通过评审，暂无可检索文本，请在企划中心查看原始终版。",
                     "category": "企划沉淀"}]
    version = f"V{subject.get('major', 1)}.{subject.get('minor', 0)}"
    return {
        "sourceSystem": "qihbg",
        "sourceRef": subject["project"],
        "sourceVersion": version,
        "sourceHash": hashlib.sha256(raw_bytes).hexdigest(),
        "approvalRef": review_id,
        "approvedBy": _clean_line(actor_name) or "评审人",
        "approvedAt": approved_at or _stamp(),
        "title": title[:200],
        "docType": "planning_archive",
        "sections": sections[:200],
    }


def enqueue_final(db, subject, review_id, mid, artifact="", actor_name="", approved_at=""):
    """Insert a durable outbox row inside the caller's review transaction."""
    if not subject.get("unified") or subject.get("kind") != "planning":
        return None
    payload = build_final_payload(db, subject, review_id, mid, artifact, actor_name, approved_at)
    job_id = hashlib.sha256(f"{payload['approvalRef']}:{payload['sourceHash']}".encode("utf-8")).hexdigest()[:32]
    db.execute(
        f"CREATE TABLE IF NOT EXISTS {OUTBOX}("
        "id TEXT PRIMARY KEY,payload TEXT NOT NULL,created TEXT NOT NULL,"
        "processed TEXT,attempts INTEGER NOT NULL DEFAULT 0,"
        "last_error TEXT NOT NULL DEFAULT '')"
    )
    db.execute(
        f"INSERT OR IGNORE INTO {OUTBOX}(id,payload,created) VALUES(?,?,?)",
        (job_id, _json(payload), _stamp()),
    )
    return payload


def _outbox_path(data_dir):
    return Path(data_dir) / "research.sqlite3"


def _mark(data_dir, job_id, error=""):
    db = sqlite3.connect(_outbox_path(data_dir), timeout=15)
    try:
        if error:
            db.execute(
                f"UPDATE {OUTBOX} SET attempts=attempts+1,last_error=? WHERE id=?",
                (error[:500], job_id),
            )
        else:
            db.execute(
                f"UPDATE {OUTBOX} SET attempts=attempts+1,last_error='',processed=? WHERE id=?",
                (_stamp(), job_id),
            )
        db.commit()
    finally:
        db.close()


def drain_outbox(data_dir, limit=20):
    """Push pending business outbox rows into the knowledge store; safe to re-run."""
    path = _outbox_path(data_dir)
    if not path.is_file():
        return {"processed": 0, "failed": 0}
    with _LOCK:
        db = None
        try:
            db = sqlite3.connect(path, timeout=15)
            exists = db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (OUTBOX,)
            ).fetchone()
            if not exists:
                return {"processed": 0, "failed": 0}
            rows = db.execute(
                f"SELECT id,payload FROM {OUTBOX} WHERE processed IS NULL"
                " ORDER BY created,rowid LIMIT ?", (limit,)
            ).fetchall()
        except sqlite3.Error:
            _LOG.exception("read knowledge outbox failed")
            return {"processed": 0, "failed": 0}
        finally:
            if db is not None:
                db.close()
        if not rows:
            return {"processed": 0, "failed": 0}
        done = failed = 0
        store = None
        for job_id, raw in rows:
            try:
                payload = json.loads(raw)
                if store is None:
                    store = KnowledgeStore(Path(data_dir))
                store.ingest_approved_final(payload)
                _mark(data_dir, job_id)
                done += 1
            except Exception as error:
                failed += 1
                try:
                    _mark(data_dir, job_id, f"{type(error).__name__}: {error}")
                except sqlite3.Error:
                    _LOG.exception("mark knowledge outbox failed")
        return {"processed": done, "failed": failed}
