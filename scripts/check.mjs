#!/usr/bin/env node
// node scripts/check.mjs [--full]   (Node >=22.18, Python >=3.12, web dependencies installed)
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const start = performance.now();
const elapsed = since => ((performance.now() - since) / 1000).toFixed(2) + "s";
const args = process.argv.slice(2);
if (args.some(a => a !== "--full")) {
  console.error("用法 node scripts/check.mjs [--full]");
  process.exit(2);
}

const node = process.execPath;
const windows = process.platform === "win32";
const python = process.env.PYTHON || (windows ? "python" : "python3.12");
const maxWarnings = 333;
const npm = script => windows
  ? ["cmd.exe", "/d", "/c", "npm", "--prefix", "web", "run", script]
  : ["npm", "--prefix", "web", "run", script];
const smoke = [python, "-B", "scripts/check_python.py"];
const jobs = [
  ["lint", npm("lint"), "按 oxlint 的文件、行号和 help 修复，错误须为 0，警告上限 " + maxWarnings],
  ["tsc + build", npm("build"), "按编译器定位修正类型、导入或构建资源。"],
  ["UI 令牌", [node, "scripts/audit_ui_tokens.mjs", "--changed", "web/src"]],
  ["原生控件", [node, "scripts/check_native.mjs"]],
  ["文档", [node, "scripts/check_docs.mjs"]],
  ["Node 专项", [node, "--test", "--test-reporter=tap", "services/ai-gateway/test/*.test.mjs", "tests/*.test.mjs"],
    "按失败用例的 location 和 stack 核对实现与断言。"],
  ["Python 最小", smoke],
];

async function run([name, [program, ...argv], hint]) {
  const since = performance.now();
  const options = { cwd: root, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, NO_COLOR: "1" } };
  const result = await promisify(execFile)(program, argv, options).catch(error => error);
  const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
  let ok = !(result instanceof Error);
  let summary = output.split("\n").at(-1) || "";
  if (name === "lint") {
    const match = output.match(/Found (\d+) warnings? and (\d+) errors?\./);
    ok &&= !!match && +match[1] <= maxWarnings && +match[2] === 0;
    summary = match ? `错误 ${match[2]}，警告 ${match[1]}/${maxWarnings}` : "未能读取 oxlint 统计";
  } else if (name === "Node 专项") {
    const count = output.match(/^# tests (\d+)/m)?.[1];
    ok &&= Number(count) > 0;
    summary = `测试 ${count ?? 0}，通过 ${output.match(/^# pass (\d+)/m)?.[1] ?? 0}`;
  } else if (name === "tsc + build" && ok) {
    summary = "tsc -b 和 vite build 完成";
  }
  if (!ok || !["lint", "tsc + build", "Node 专项"].includes(name)) {
    console.log("\n[" + name + "]", output || result.message || "无输出");
    if (!ok && hint) console.error(hint);
    if (result instanceof Error && result.code !== 1) console.error(program, result.code, result.signal);
  }
  return { 检查: name, 结果: ok ? "通过" : "失败", 耗时: elapsed(since), 摘要: summary };
}

// Run independent gates concurrently. Avoid running two unittest suites on the same fixtures.
const rows = await Promise.all(jobs.map(run));
if (args.includes("--full")) rows.push(await run(["Python 全量", [...smoke, "--full"]]));
console.table(rows);
const failed = rows.filter(row => row.结果 === "失败");
console.log(`总用时 ${elapsed(start)}，${rows.length - failed.length}/${rows.length} 项通过`);
process.exitCode = failed.length ? 1 : 0;
