"""Frozen business contract tests: 12 dimensions and planning acceptance rules."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
import business_contracts as bc


class ContractTests(unittest.TestCase):
    def test_twelve_dimensions_and_cost_band(self):
        self.assertEqual(len(bc.DIMENSIONS), 12)
        self.assertEqual([d["id"] for d in bc.DIMENSIONS], [f"DIM-{i:02d}" for i in range(1, 13)])
        cost = bc.DIMENSION_BY_ID[bc.COST_DIMENSION_ID]
        self.assertEqual(cost["name"], "成本优势（市售价）")
        self.assertEqual(set(cost["levels"]), set(bc.RATINGS))
        for rating in bc.RATINGS:
            self.assertEqual(bc.COST_BANDS[rating], cost["levels"][rating].split("：")[0])
        for text in cost["levels"].values():
            self.assertFalse(any(ch.isdigit() for ch in text), text)

    def test_score_is_equal_weight_percentage(self):
        self.assertEqual(bc.score_ratings(["A"] * 12), 100.0)
        self.assertEqual(bc.score_ratings(["D"] * 12), 40.0)
        self.assertEqual(bc.score_ratings(["A", "B", "C", "D"]), 70.0)
        self.assertEqual(bc.score_ratings([]), 0.0)
        self.assertEqual(bc.score_grade(85), "A")
        self.assertEqual(bc.score_grade(84.9), "B")
        self.assertEqual(bc.score_grade(75), "B")
        self.assertEqual(bc.score_grade(60), "C")
        self.assertEqual(bc.score_grade(59.9), "D")
        with self.assertRaises(ValueError):
            bc.score_ratings(["E"])

    def test_deviation_rules_and_boundaries(self):
        rows = [{"priority": "A", "deviated": False}] * 3 + \
               [{"priority": "B", "deviated": False}] * 10 + \
               [{"priority": "C", "deviated": False}] * 2
        result = bc.compute_deviation(rows)
        self.assertTrue(result["passed"])
        self.assertEqual(result["overall"], 0.0)

        result = bc.compute_deviation([{"priority": "A", "deviated": True}] + rows)
        self.assertFalse(result["passed"])
        self.assertIn("A 级", result["reasons"][0])

        # B exactly 30% and C exactly 50% are allowed by level rules,
        # but the weighted overall is 11% and must fail.
        rows = [{"priority": "A", "deviated": False}] * 1 + \
               [{"priority": "B", "deviated": True}] * 3 + \
               [{"priority": "B", "deviated": False}] * 7 + \
               [{"priority": "C", "deviated": True}] * 1 + \
               [{"priority": "C", "deviated": False}] * 1
        result = bc.compute_deviation(rows)
        self.assertFalse(result["passed"])
        self.assertEqual(result["rates"], {"A": 0.0, "B": 0.3, "C": 0.5})
        self.assertEqual(result["overall"], 0.11)
        self.assertEqual(len(result["reasons"]), 1)
        self.assertIn("综合功能偏离度", result["reasons"][0])

        result = bc.compute_deviation([
            {"priority": "B", "deviated": True}, {"priority": "B", "deviated": True},
            {"priority": "B", "deviated": False}, {"priority": "B", "deviated": False},
        ])
        self.assertFalse(result["passed"])
        self.assertTrue(any("B 级偏离" in reason for reason in result["reasons"]))

        result = bc.compute_deviation([{"priority": "C", "deviated": True}] * 2)
        self.assertFalse(result["passed"])
        self.assertTrue(any("C 级偏离" in reason for reason in result["reasons"]))

        with self.assertRaises(ValueError):
            bc.compute_deviation([{"priority": "D"}])

    def test_planning_item_validation(self):
        item = bc.validate_planning_item({
            "productName": "ignored", "product_name": " 教育一体机 E7 ", "requirement_category": "显示与投屏",
            "module": "无线投屏", "function_param": "4K 低延迟投屏 / 端到端 ≤60ms",
            "description": "支持无线投屏、多端协作与低延迟传输。", "priority": "A",
            "remark": "对应 DIM-06 性能稳", "requirement_sea": "HY-2031",
        })
        self.assertEqual(item["product_name"], "教育一体机 E7")
        self.assertEqual(item["priority"], "A")
        with self.assertRaises(ValueError):
            bc.validate_planning_item({**item, "priority": "D"})
        with self.assertRaises(ValueError):
            bc.validate_planning_item({**item, "description": "  "})
        self.assertEqual(bc.PRIORITIES, {"A": "基本功能", "B": "投标功能", "C": "可选功能"})
        self.assertEqual(bc.ACCEPTANCE_RULES["form_no"], "FM-RDC094-A/0")
        self.assertEqual([label for _, label in bc.PLANNING_ITEM_COLUMNS],
                         ["产品名称", "需求分类", "模块", "功能/参数", "需求描述", "优先级", "备注", "关联需求海洋"])


if __name__ == "__main__":
    unittest.main()
