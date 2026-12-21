#!/usr/bin/env node
// node scripts/check.mjs [--full] [--base v2.0]   (Node >=22.18, Python >=3.12, web dependencies installed)
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const start = performance.now();
const elapsed = since => ((performance.now() - since) / 1000).toFixed(2) + "s";
const args = process.argv.slice(2);
const baseArgs = args.filter(arg => arg !== "--full");
if (baseArgs.length && (baseArgs.length !== 2 || baseArgs[0] !== "--base" || baseArgs[1].startsWith("-"))) {
  console.error("用法 node scripts/check.mjs [--full] [--base v2.0]");
  process.exit(2);
}

const node = process.execPath;
const windows = process.platform === "win32";
const python = process.env.PYTHON || (windows ? "python" : "python3.12");
let limits = {};
try {
  limits = JSON.parse(readFileSync(resolve(root, "scripts/baselines/limits.json"), "utf8"));
} catch {
  console.error("无法读取 scripts/baselines/limits.json，请恢复基线。");
}
const scopes = {
  bits: "底层能力/交互组件/src/bits",
  hooks: "底层能力/交互组件/src/hooks",
  gatewaySrc: "services/ai-gateway/src",
  gatewayPublic: "services/ai-gateway/public",
};
const npm = script => windows
  ? ["cmd.exe", "/d", "/c", "npm", "--prefix", "web", "run", script]
  : ["npm", "--prefix", "web", "run", script];
const smoke = [python, "-B", "scripts/check_python.py"];
const jobs = [
  ["基线防篡改", [node, "scripts/check_baselines.mjs"]],
  ["间距/重复/地址", [python, "-B", "scripts/check_source.py"]],
  ["凭据扫描", [python, "-B", "scripts/check_secrets.py"], "移除对应位置的明文凭据，改用环境变量。"],
  ["lint", npm("lint"), "按 oxlint 的文件、行号和 help 修复，错误须为 0，警告上限 " + limits.lint],
  ...Object.entries(scopes).map(([name, path]) => [name, [node, "web/node_modules/oxlint/bin/oxlint",
    "--no-ignore", "--config", "web/.oxlintrc.json", "--format=json", path]]),
  ["tsc + build", npm("build"), "按编译器定位修正类型、导入或构建资源。"],
  ["UI 令牌", [node, "scripts/audit_ui_tokens.mjs", "--changed", "web/src", "底层能力/交互组件/src/ui"]],
  ["原生控件", [node, "scripts/check_native.mjs"]],
  ["文档", [node, "scripts/check_docs.mjs"]],
  ["文档引用", [node, "scripts/check_doc_refs.mjs"]],
  ["生成文档同步", [node, "scripts/check_generated_docs.mjs"]],
  ["Node 专项", [node, "--test", "--test-reporter=tap", "services/ai-gateway/test/*.test.mjs", "tests/*.test.mjs"],
    "按失败用例的 location 和 stack 核对实现与断言。"],
  ["Python 最小", smoke],
];

async function run([name, [program, ...argv], hint]) {
  const since = performance.now();
  const options = { cwd: root, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, NO_COLOR: "1" } };
  const result = await promisify(execFile)(program, argv, options).catch(error => error);
  let output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
  let ok = !(result instanceof Error);
  let summary = output.split("\n").at(-1) || "";
  const maxWarnings = limits[name];
  // Warnings go to stderr and can otherwise replace the actual summary in the table.
  if (ok && name === "基线防篡改") {
    summary = result.stdout.trim().split("\n").at(-1);
  } else if (ok && name === "文档") {
    const manual = output.match(/^人工复核 /gm)?.length ?? 0;
    summary = result.stdout.trim().split("\n").at(-1) + "，人工复核 " + manual;
  } else if (name === "Python 全量") {
    summary = output.split("\n").filter(line => /^(命中已知失败 |已知项转绿 |运行 \d+)/.test(line)).join("，") || summary;
  } else if (Object.hasOwn(scopes, name)) {
    try {
      const { diagnostics, number_of_files: files } = JSON.parse(result.stdout);
      const warnings = diagnostics.filter(item => item.severity === "warning").length;
      const errors = diagnostics.length - warnings;
      ok &&= files > 0 && errors === 0 && warnings <= maxWarnings;
      summary = files + " 文件，错误 " + errors + "，警告 " + warnings + "/" + maxWarnings;
      output = diagnostics.map(d => [d.filename + ":" + d.labels[0]?.span?.line, d.code, d.message, d.help].join(" ")).join("\n");
    } catch {
      ok = false;
      summary = "oxlint 无有效结果，请先安装依赖";
    }
  } else if (name === "凭据扫描" && ok) {
    summary = "无命中";
  } else if (name === "lint") {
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
  if (!ok || (!Object.hasOwn(scopes, name) && !["lint", "tsc + build", "Node 专项"].includes(name))) {
    console.log("\n[" + name + "]", output || result.message || summary || "无输出");
    if (!ok && (result.code === "ENOENT" || /MODULE_NOT_FOUND|Cannot find (?:module|package)|ModuleNotFoundError|command not found/.test(output))) {
      console.error("请先安装依赖");
    }
    if (!ok && hint) console.error(hint);
    if (result instanceof Error && result.code !== 1 && name !== "本地预检") console.error(program, result.code, result.signal);
  }
  const row = { 检查: name, 结果: ok ? "通过" : "失败", 耗时: elapsed(since), 摘要: summary };
  return name === "本地预检" ? { ...row, code: result.code } : row;
}

// Run independent gates concurrently. Avoid running two unittest suites on the same fixtures.
const { code, ...preflight } = await run(["本地预检", [node, "scripts/check_preflight.mjs", ...baseArgs]]);
if (preflight.结果 !== "通过" && (code !== 1 || process.env.QIHBG_PRE_COMMIT === "1")) {
  console.error("本地预检失败，后续检查未运行。");
  process.exit(1);
}
const rows = [preflight, ...await Promise.all(jobs.map(run))];
if (args.includes("--full")) rows.push(await run(["Python 全量", [...smoke, "--full"]]));
console.table(rows);
const failed = rows.filter(row => row.结果 === "失败");
console.log(`总用时 ${elapsed(start)}，${rows.length - failed.length}/${rows.length} 项通过`);
console.log("质量摘要", failed.length ? "未通过 " + failed.map(row => row.检查).join("、") : "自动检查通过");
for (const row of rows) {
  if (["基线防篡改", "间距/重复/地址", "lint", "文档", "Python 全量"].includes(row.检查)) {
    console.log(row.检查, row.结果, row.摘要);
  }
}
if (!args.includes("--full")) console.log("未运行 Python 全量回归");
console.log("检查范围不含浏览器、独立审查和用户验收");
process.exitCode = failed.length ? 1 : 0;
