#!/usr/bin/env python3
"""Read tracked sources, or the trusted tree for the first set of ceilings. No cache or checkout."""
import argparse
import ast
from collections import Counter, defaultdict
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tokenize

import check_addresses
import check_duplicates
import check_spacing

ROOT = Path(__file__).resolve().parents[1]
TAG = "refs/tags/governance-baselines-20261216"
BASELINE = "scripts/baselines/source-counts.json"
SPACING = ("web/src/", "底层能力/")
ROOTS = SPACING + ("web/index.html", "web/scheduler.html", "backend/",
                   "services/ai-gateway/src/", "services/ai-gateway/public/",
                   "services/ai-gateway/push-agent.mjs", "services/ai-gateway/runner-agent.mjs")
FROZEN = {
    "web/src/components/planning-center-wps-table.tsx",
}
SKIP = FROZEN | {
    "web/src/components/capability-pages.tsx", "web/src/components/status-page.tsx",
    "web/src/lib/data-control-demo-data.ts", "底层能力/表格组件/index.html",
    "底层能力/表格组件/src/fixtures.js", "底层能力/表格组件/src/preview.js",
    "底层能力/表格组件/vite.config.js",
} | {"底层能力/交互组件/src/ui/" + name for name in (
    "task-board.tsx", "task-card.tsx", "segmented-control.tsx",
    "faceted-filter.tsx", "research/drawio-embed.tsx")}
EXCLUDED = re.compile(
    r"/(?:third-party|vendor|docmost|editor-ext|bits|fonts|node_modules|dist|build|coverage|"
    r"test|tests|__tests__|fixtures|demo|demos|examples|assets|scripts|docs)/"
    r"|\.(?:test|spec|stories|min)\.|/test_|\.d\.ts$")
SOURCE = re.compile(r"\.(?:py|[cm]?[jt]sx?|css|html)$")


def git(*args, data=None):
    return subprocess.check_output(["git", *args], input=data, cwd=ROOT)


def sources(ref):
    """Filter paths before reading blobs. Bulk-read trusted objects by ID, never by working path."""
    command = ("ls-tree", "-rz", ref) if ref else ("ls-files", "-sz")
    files = {}
    for entry in git(*command, "--", *ROOTS).split(b"\0"):
        if not entry:
            continue
        meta, file = entry.decode().split("\t", 1)
        if file in SKIP or EXCLUDED.search(file) or not SOURCE.search(file):
            continue
        mode, second, third = meta.split()
        if not mode.startswith("100") or file in files:
            raise ValueError(f"{file} 不是唯一的普通源码文件")
        files[file] = third if ref else second
    if not files:
        raise ValueError("未找到受跟踪源码")
    if ref:
        stream = io.BytesIO(git("cat-file", "--batch", data="".join(v + "\n" for v in files.values()).encode()))
        for file, oid in files.items():
            key, kind, size = stream.readline().decode().split()
            if (key, kind) != (oid, "blob"):
                raise ValueError(file)
            yield file, stream.read(int(size)).decode()
            if stream.read(1) != b"\n":
                raise ValueError(file)
    else:
        for file in files:
            path = ROOT / file
            if path.is_symlink():
                raise ValueError(file)
            if path.exists():
                yield file, path.read_text(encoding="utf8")


def python_data(file, source):
    lines = defaultdict(list)
    numbers, literals = [], []
    for node in ast.walk(ast.parse(source, filename=file)):
        if isinstance(node, ast.Constant):
            if isinstance(node.value, str):
                literals.append((node.lineno, node.value))
            elif type(node.value) is int:
                numbers.append((node.lineno, node.value))
    normalized = {tokenize.STRING: "$str", tokenize.NUMBER: "$num", tokenize.FSTRING_MIDDLE: "$str"}
    for token in tokenize.generate_tokens(io.StringIO(source).readline):
        if token.type not in (tokenize.COMMENT, tokenize.INDENT, tokenize.DEDENT, tokenize.NL,
                              tokenize.NEWLINE, tokenize.ENDMARKER):
            lines[token.start[0]].append(normalized.get(token.type, token.string))
    return "py", list(lines.items()), source, literals, numbers


def parsed(ref):
    js = []
    for file, source in sources(ref):
        if file.endswith(".py"):
            yield file, *python_data(file, source)
        elif file.endswith((".css", ".html")):
            code = re.sub(r"/\*.*?\*/|<!--.*?-->", lambda m: "\n" * m[0].count("\n"), source, flags=re.S)
            values = list(enumerate(code.splitlines(), 1))
            lines = [(i, re.findall(r"[\w-]+|[^\s]", s)) for i, s in values if s.strip()]
            yield file, Path(file).suffix, lines, code, values, []
        else:
            js.append((file, source))
    output = subprocess.check_output(["node", "scripts/check_source_tokens.mjs"], cwd=ROOT,
                                     input=json.dumps(js, ensure_ascii=False).encode())
    records = output.split(b"\n")
    if len(records) != len(js) + 1 or records[-1]:
        raise ValueError("前端解析结果不完整")
    for (file, _), record in zip(js, records):
        item = json.loads(record)
        if item["file"] != file:
            raise ValueError(file)
        yield file, "js", item["lines"], item["code"], item["literals"], item["numbers"]


class _Hits(dict):
    def __init__(self):
        super().__init__((key, defaultdict(list)) for key in ("spacing", "duplicates", "addresses"))
        self.windows = defaultdict(list)
        self.spacing = defaultdict(list)


def measure(ref):
    blocks = {}
    hits = _Hits()
    for file, lang, lines, code, literals, numbers in parsed(ref):
        blocks[file] = lang, lines
        if file.startswith(SPACING):
            for line, match in check_spacing.hits(code):
                prop, sep, value = match.partition(": ")
                identity = (prop.lower().replace("-", ""), value) if sep else match
                hits.spacing[file].append((line, match, identity))
            for line, match in check_spacing.hits(code, legacy=True):
                hits["spacing"][file].append((line, match, match))
        for line, kind, value in check_addresses.hits(code, literals, numbers):
            hits["addresses"][file].append((line, kind, (kind, value)))
    pairs = list(check_duplicates.pairs(blocks, hits.windows))
    for a, b in pairs:
        for left, right in [(a, b)] if a[0] == b[0] else [(a, b), (b, a)]:
            hits["duplicates"][left[0]].append((left[1], (left, right), None))
    return hits, len(pairs), len(blocks)


def counts(hits):
    return {key: {file: len(rows) for file, rows in sorted(group.items())} for key, group in hits.items()}


def changed_lines(file):
    # Prefer actual additions, even when inserted before old hits.
    diff = git("diff", "--no-ext-diff", "--no-renames", "-U0", TAG, "--", file)
    result = set()
    for start, length in re.findall(rb"^@@ -[\d,]+ \+(\d+)(?:,(\d+))? @@", diff, re.M):
        result.update(range(int(start), int(start) + int(length or 1)))
    return result


def _new_rows(rows, previous):
    # Keep endpoint values in memory only. Counts include repeated occurrences in one file.
    remaining = Counter(row[2] for row in previous)
    for row in sorted(rows, key=lambda item: item[0]):
        if remaining[row[2]]:
            remaining[row[2]] -= 1
        else:
            yield row


def _report(key, file, rows):
    end = 0
    for line, match, _ in sorted(rows, key=lambda row: row[0]):
        if key == "duplicates":
            # Report once per contiguous run of overlapping windows.
            if line > end:
                locations = " ↔ ".join(f"{f}:{lo}-{hi}" for f, lo, hi in match)
                print(locations, "[重复代码] 请提取共用逻辑。")
            end = max(end, match[0][2])
        elif key == "spacing":
            print(f"{file}:{line} [写死间距] {match}", check_spacing.HINT)
        else:
            print(f"{file}:{line} [写死地址] {match}，请使用现有配置。")


def _delta(key, group, old):
    added = removed = 0
    for file in sorted(group.keys() | old.keys()):
        rows, before = group.get(file, ()), old.get(file, ())
        new = list(_new_rows(rows, before))
        added += len(new)
        removed += sum(1 for _ in _new_rows(before, rows))
        _report(key, file, new)
    label = "重复窗口" if key == "duplicates" else key
    print(f"{label} 对比 HEAD {sum(map(len, old.values()))} → {sum(map(len, group.values()))}，新增 {added}，减少 {removed}")
    return added


def verify(hits, pairs, files, baseline, previous):
    failed = False
    totals = {}
    trusted = None
    for key, group in hits.items():
        limits = baseline[key]
        if not isinstance(limits, dict) or any(type(n) is not int or n < 0 for n in limits.values()):
            raise ValueError(key + " 数量无效")
        count, cap = sum(map(len, group.values())), sum(limits.values())
        totals[key] = f"{count}/{cap}"
        if key == "duplicates":
            new, old = hits.windows, previous.windows
        elif key == "spacing":
            new, old = hits.spacing, previous.spacing
        else:
            new, old = group, previous[key]
        added = _delta(key, new, old)
        failed |= bool(added)
        if count < cap and not added:
            print(key, "减少", cap - count, "可收紧基线")
        for file, rows in group.items():
            limit = limits.get(file, 0)
            if len(rows) <= limit:
                continue
            # A deletion can re-pair two untouched files. Only disregard a
            # shifted historical pairing if no windows were added to this file
            # since the trusted tree and its original cap was not tightened.
            if key == "duplicates" and not added:
                if trusted is None:
                    trusted = measure(TAG)[0]
                if (limit == len(trusted[key].get(file, ())) and
                        not any(_new_rows(new.get(file, ()), trusted.windows.get(file, ())))):
                    print(file, "历史重复配对变化，未增加重复窗口")
                    continue
            failed = True
            print(file, key, "历史上限", limit, "当前", len(rows))
            if not added:
                changed = changed_lines(file)
                ordered = sorted(rows, key=lambda r: (r[0] in changed, r[0]), reverse=True)
                _report(key, file, ordered[:len(rows) - limit])
    print(f"源码 {files}，间距 {totals['spacing']}，重复 {pairs} 对（文件计次 {totals['duplicates']}），"
          f"地址 {totals['addresses']}")
    return int(failed)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--trusted-counts", action="store_true", help="只输出可信标签源码的统计")
    args = parser.parse_args()
    hits, pairs, files = measure(TAG if args.trusted_counts else None)
    if args.trusted_counts:
        print(json.dumps(counts(hits), ensure_ascii=False, indent=2))
        return 0
    baseline = json.loads((ROOT / BASELINE).read_text(encoding="utf8"))
    changed = git("diff", "--no-ext-diff", "--name-only", "-z", "HEAD", "--", *ROOTS)
    previous = measure("HEAD")[0] if changed else hits
    return verify(hits, pairs, files, baseline, previous)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    sys.exit(main())
