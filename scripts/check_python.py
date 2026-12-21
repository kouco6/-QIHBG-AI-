"""Run the smoke or full suite, comparing unittest IDs without parsing tracebacks."""
import argparse
import os
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
BASELINE = Path("scripts/baselines/python-known-failures.txt")
SMOKE = ("SourcePublicationTests", "test_work_overview.OverviewTests",
         "test_research_transfer_does_not_create_planning")


class Result(unittest.TestResult):
    def __init__(self):
        super().__init__()
        self.passed = set()

    def addSuccess(self, test):
        super().addSuccess(test)
        self.passed.add(test.id())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--full", action="store_true")
    args = parser.parse_args()
    os.chdir(ROOT)
    sys.path.insert(0, str(ROOT))
    known = {line.strip() for line in BASELINE.read_text(encoding="utf-8").splitlines() if line.strip()}
    loader = unittest.TestLoader()
    if not args.full:
        loader.testNamePatterns = [f"*{name}*" for name in SMOKE]
    suite = loader.discover("tests", pattern="test_*.py")
    result = Result()
    suite.run(result)
    new = 0
    failures = result.errors + result.failures
    if args.full:
        remaining = {test.id() for test, _ in failures} & known
        print(f"命中已知失败 {len(remaining)}/{len(known)}")
        missing = known - remaining - result.passed
        print(f"已知项转绿 {len(known & result.passed)}，未确认 {len(missing)}")
        new += len(missing)
        for name in sorted(missing):
            print(f"{name} 未确认通过，请检查是否跳过、删除或改名。")
    for test, trace in failures:
        if test.id() not in known:
            new += 1
            print(f"{test.id()} [Python 新失败] 按以下位置核对实现和断言，勿直接扩充白名单。\n{trace}")
    for test in result.unexpectedSuccesses:
        new += 1
        print(f"{test.id()} 意外通过，请核对 expectedFailure 标记。")
    for name in sorted(known & result.passed):
        print(f"{name} 已通过，请用户核对后从 {BASELINE} 移除。")
    if not result.testsRun:
        print("tests/test_*.py 未运行任何测试，请检查发现路径和筛选条件。")
    print(f"运行 {result.testsRun}，通过 {len(result.passed)}，跳过 {len(result.skipped)}，"
          f"错误 {len(result.errors)}，断言失败 {len(result.failures)}，新增异常 {new}")
    return int(bool(new) or not result.testsRun)


if __name__ == "__main__":
    sys.exit(main())
