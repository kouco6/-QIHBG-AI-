"""Approved-final review -> department knowledge base bridge tests."""
import hashlib
import io
import json
import sqlite3
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from knowledge import COST_SPACE, KnowledgeStore
from knowledge_ingest import (
    OUTBOX,
    build_final_payload,
    drain_outbox,
    enqueue_final,
    extract_pptx_text,
    extract_snapshot_sections,
)

ADMIN = {"id": "a" * 32, "name": "管理员", "role": "admin", "login": "admin", "must_change_password": False}
USER = {"id": "b" * 32, "name": "小王", "role": "user", "login": "wang", "must_change_password": False}


def slide_xml(text):
    return (
        '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
        ' xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">'
        "<p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>"
        + text
        + "</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"
    )


def make_pptx(slides):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        for index, text in enumerate(slides, start=1):
            archive.writestr(f"ppt/slides/slide{index}.xml", slide_xml(text))
    return buf.getvalue()


class IngestTestBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="v2-kb-ingest-")
        self.data = Path(self.tmp.name)
        self.db = sqlite3.connect(self.data / "research.sqlite3")
        self.db.executescript(
            """
            CREATE TABLE wf_materials(id TEXT PRIMARY KEY, project TEXT, content TEXT, created TEXT);
            CREATE TABLE wf_files(id TEXT PRIMARY KEY, material TEXT, filename TEXT, mime TEXT, payload BLOB);
            CREATE TABLE wf_flows(id TEXT PRIMARY KEY, owner TEXT, name TEXT, type TEXT, planning TEXT, created TEXT);
            """
        )
        self.db.execute("INSERT INTO wf_flows VALUES(?,?,?,?,?,?)",
                        ("flow-1", "owner-1", "E7 教育一体机企划", "single", None, "2026-12-25"))

    def tearDown(self):
        self.db.close()
        self.tmp.cleanup()

    def snapshot(self, raw, **kw):
        payload = {
            "kind": "planning_center", "outputMode": "internal", "name": "E7 教育一体机企划",
            "sections": [
                {
                    "chapter": "一、市场洞察", "title": "行业趋势",
                    "richContent": {"type": "doc", "content": [
                        {"type": "paragraph", "content": [
                            {"type": "text", "text": "教育信息化市场持续增长，招标项目增加。"}]},
                    ]},
                    "slots": {"summary": "细分机会聚焦智慧教室"},
                    "table": {"headers": ["指标", "数值"], "rows": [["增长率", "18%"]]},
                },
                {
                    "chapter": "二、竞品分析", "title": "竞品格局",
                    "richContent": {"type": "doc", "content": [
                        {"type": "paragraph", "content": [
                            {"type": "text", "text": "主要竞品与龙头企业在交互白板布局。"}]},
                    ]},
                },
                {
                    "chapter": "三、成本与报价", "title": "成本结构",
                    "contentModel": {"headline": "BOM 成本与报价策略", "items": [
                        {"title": "主板", "value": "成本占比最高"}]},
                },
                {
                    "chapter": "四、产品定义", "title": "功能与性能",
                    "contentModel": {"headline": "交互白板功能与性能要求",
                                     "freeItems": [{"text": "支持低延迟书写"}]},
                },
            ],
        }
        payload.update(kw)
        self.mid = "m" * 32
        self.db.execute("INSERT OR REPLACE INTO wf_materials VALUES(?,?,?,?)",
                        (self.mid, "project-1", json.dumps(payload, ensure_ascii=False), "2026-12-25"))
        return payload


class SnapshotExtractionTests(IngestTestBase):
    def test_planning_center_sections_extract_text_tables_and_cost(self):
        self.snapshot("")
        sections = extract_snapshot_sections(self.db, json.loads(
            self.db.execute("SELECT content FROM wf_materials WHERE id=?", (self.mid,)).fetchone()[0]))
        self.assertEqual(len(sections), 4)
        self.assertIn("教育信息化市场持续增长", sections[0]["content"])
        self.assertIn("细分机会聚焦智慧教室", sections[0]["content"])
        self.assertIn("指标 | 数值", sections[0]["content"])
        self.assertIn("BOM 成本与报价策略", sections[2]["content"])
        self.assertIn("支持低延迟书写", sections[3]["content"])

    def test_external_pptx_extracts_slide_text(self):
        payload = make_pptx(["市场趋势：教育一体机需求增长", "第二页内容"])
        self.assertEqual(extract_pptx_text(payload)[0]["lines"], ["市场趋势：教育一体机需求增长"])
        self.assertEqual(len(extract_pptx_text(payload)), 2)
        self.assertEqual(extract_pptx_text(b"not a zip"), [])
        self.assertEqual(extract_pptx_text(b""), [])

        self.mid = "m" * 32
        snapshot = {"kind": "planning_center", "outputMode": "external", "name": "外部终版",
                    "externalFile": {"id": "f" * 32, "filename": "E7 外部终版.pptx"}}
        self.db.execute("INSERT INTO wf_files VALUES(?,?,?,?,?)",
                        ("f" * 32, self.mid, "E7 外部终版.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                         payload))
        sections = extract_snapshot_sections(self.db, snapshot, self.mid)
        self.assertEqual(len(sections), 1)
        self.assertIn("第 1 页", sections[0]["content"])
        self.assertIn("市场趋势：教育一体机需求增长", sections[0]["content"])
        self.assertIn("第 2 页", sections[0]["content"])

    def test_external_non_pptx_creates_placeholder(self):
        self.mid = "m" * 32
        snapshot = {"kind": "planning_center", "outputMode": "external", "name": "外部终版",
                    "externalFile": {"id": "f" * 32, "filename": "E7 终版.pdf"}}
        sections = extract_snapshot_sections(self.db, snapshot, self.mid)
        self.assertEqual(sections[0]["title"], "E7 终版.pdf")
        self.assertIn("请在企划中心查看原始终版", sections[0]["content"])

    def test_build_final_payload_metadata(self):
        self.snapshot("")
        subject = {"project": "project-1", "kind": "planning", "unified": True,
                   "major": 2, "minor": 3, "flow": "flow-1"}
        payload = build_final_payload(self.db, subject, "review-9", self.mid, "document", "终审人", "2026-12-25T03:00:00Z")
        raw = self.db.execute("SELECT content FROM wf_materials WHERE id=?", (self.mid,)).fetchone()[0]
        self.assertEqual(payload["sourceHash"], hashlib.sha256(raw.encode("utf-8")).hexdigest())
        self.assertEqual(payload["sourceVersion"], "V2.3")
        self.assertEqual(payload["approvalRef"], "review-9")
        self.assertEqual(payload["approvedBy"], "终审人")
        self.assertEqual(payload["approvedAt"], "2026-12-25T03:00:00Z")
        self.assertEqual(payload["title"], "E7 教育一体机企划")
        self.assertEqual(len(payload["sections"]), 4)


class OutboxTests(IngestTestBase):
    def test_enqueue_idempotent_and_drain_splits_cost_space(self):
        self.snapshot("")
        subject = {"project": "project-1", "kind": "planning", "unified": True,
                   "major": 1, "minor": 2, "flow": "flow-1"}
        first = enqueue_final(self.db, subject, "review-7", self.mid, "document", "终审委")
        self.db.commit()
        self.assertEqual(self.db.execute(f"SELECT count(*) FROM {OUTBOX}").fetchone()[0], 1)
        enqueue_final(self.db, subject, "review-7", self.mid, "document", "终审委")
        self.db.commit()
        self.assertEqual(self.db.execute(f"SELECT count(*) FROM {OUTBOX}").fetchone()[0], 1)
        self.assertEqual(first["sourceVersion"], "V1.2")

        result = drain_outbox(self.data)
        self.assertEqual(result, {"processed": 1, "failed": 0})
        row = self.db.execute(f"SELECT processed,attempts,last_error FROM {OUTBOX}").fetchone()
        self.assertIsNotNone(row[0])
        self.assertEqual(row[1], 1)
        self.assertEqual(row[2], "")
        self.assertEqual(drain_outbox(self.data), {"processed": 0, "failed": 0})

        store = KnowledgeStore(self.data)
        admin, user = dict(ADMIN), dict(USER)
        listing = store.list_documents(admin)
        self.assertEqual(listing["total"], 3)
        self.assertEqual({i["spaceKey"] for i in listing["items"]}, {"market", "competitor", "planning"})
        self.assertTrue(all(i["status"] == "published" for i in listing["items"]))
        self.assertTrue(all(i["sourceVersion"] == "V1.2" for i in listing["items"]))
        self.assertTrue(all(i["approvalRef"] == "review-7" for i in listing["items"]))
        self.assertTrue(all(i["sourceRef"] == "project-1" for i in listing["items"]))
        self.assertFalse(any("成本" in i["title"] or "BOM" in (i.get("excerpt") or "") for i in listing["items"]))
        market_doc = next(i for i in store.list_documents(admin, space="market")["items"])
        self.assertEqual(store.get_document(admin, market_doc["id"])["title"], "E7 教育一体机企划 · 市场资讯")
        planning_doc = next(i for i in store.list_documents(admin, space="planning")["items"])
        self.assertEqual(store.get_document(admin, planning_doc["id"])["title"], "E7 教育一体机企划 · 企划沉淀")
        self.assertIn("交互白板功能与性能要求", store.get_document(admin, planning_doc["id"])["content"])
        self.assertEqual(store.list_documents(admin, q="BOM 成本")["total"], 0)
        self.assertEqual(store.list_documents(admin, space=COST_SPACE)["total"], 0)

        store.set_member(admin, COST_SPACE, {"accountId": user["id"], "action": "grant"})
        self.assertEqual(store.list_documents(user, space=COST_SPACE)["total"], 1)
        cost_doc = store.list_documents(user, space=COST_SPACE)["items"][0]
        self.assertEqual(cost_doc["title"], "E7 教育一体机企划 · 成本与定价")
        self.assertEqual(cost_doc["docType"], "cost_pricing")
        detail = store.get_document(user, cost_doc["id"])
        self.assertIn("BOM 成本与报价策略", detail["content"])
        self.assertIn("主板", detail["content"])
        self.assertEqual(detail["approvedBy"], "终审委")
        self.assertEqual(len(detail["versions"]), 1)

    def test_second_approval_creates_new_version(self):
        self.snapshot("")
        subject = {"project": "project-1", "kind": "planning", "unified": True,
                   "major": 1, "minor": 0, "flow": "flow-1"}
        enqueue_final(self.db, subject, "review-a", self.mid, "document", "终审委")
        self.db.commit()
        self.assertEqual(drain_outbox(self.data)["processed"], 1)
        store = KnowledgeStore(self.data)
        admin = dict(ADMIN)
        before = {i["spaceKey"]: i["id"] for i in store.list_documents(admin)["items"]}

        self.snapshot("")
        enqueue_final(self.db, subject, "review-b", self.mid, "document", "终审委")
        self.db.commit()
        self.assertEqual(drain_outbox(self.data)["processed"], 1)
        after = {i["spaceKey"]: i for i in store.list_documents(admin)["items"]}
        self.assertEqual(before, {k: v["id"] for k, v in after.items()})
        self.assertTrue(all(v["currentVersion"] == 2 for v in after.values()))
        self.assertTrue(all(v["approvalRef"] == "review-b" for v in after.values()))

    def test_failed_payload_keeps_row_for_retry(self):
        self.db.execute(f"CREATE TABLE {OUTBOX}(id TEXT PRIMARY KEY,payload TEXT NOT NULL,"
                        "created TEXT NOT NULL,processed TEXT,attempts INTEGER NOT NULL DEFAULT 0,"
                        "last_error TEXT NOT NULL DEFAULT '')")
        self.db.execute(f"INSERT INTO {OUTBOX}(id,payload,created) VALUES(?,?,?)",
                        ("bad-job", "{}", "2026-12-25T00:00:00Z"))
        self.db.commit()
        self.assertEqual(drain_outbox(self.data), {"processed": 0, "failed": 1})
        row = self.db.execute(f"SELECT processed,attempts,last_error FROM {OUTBOX} WHERE id='bad-job'").fetchone()
        self.assertIsNone(row[0])
        self.assertEqual(row[1], 1)
        self.assertIn("KnowledgeError", row[2])
        self.assertEqual(drain_outbox(self.data), {"processed": 0, "failed": 1})
        row = self.db.execute(f"SELECT attempts FROM {OUTBOX} WHERE id='bad-job'").fetchone()
        self.assertEqual(row[0], 2)

    def test_enqueue_skips_non_unified_and_non_planning(self):
        self.snapshot("")
        base = {"project": "project-1", "kind": "planning", "unified": True, "major": 1, "minor": 0}
        self.assertIsNone(enqueue_final(self.db, {**base, "unified": False}, "r1", self.mid))
        self.assertIsNone(enqueue_final(self.db, {**base, "kind": "research"}, "r2", self.mid))
        self.db.commit()
        exists = self.db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (OUTBOX,)).fetchone()
        self.assertIsNone(exists)


if __name__ == "__main__":
    unittest.main()
