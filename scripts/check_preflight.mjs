#!/usr/bin/env node
// 从仓库根目录检查环境和本次受保护文件的变动。只读，不安装依赖或修复引用。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const errors = [];
const windows = process.platform === "win32";
const python = process.env.PYTHON || (windows ? "python" : "python3.12");
const run = (cmd, ...args) => execFileSync(cmd, args, {
  encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15000,
});
const git = (...args) => run("git", ...args);
function expect(label, check) {
  try {
    if (check()) return;
  } catch { /* Only print actionable diagnostics, never subprocess output. */ }
  errors.push(label);
}

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) errors.push("需要 Node.js 22.18+");
expect("需要 Python 3.12+，请核对 PYTHON", () =>
  run(python, "-B", "-c", "import sys; print(sys.version_info >= (3, 12))").trim() === "True");
expect("请安装 npm", () => (windows ? run("cmd.exe", "/d", "/c", "npm --version") : run("npm", "--version")).trim());
expect("请在工作树根目录运行 node scripts/install-hooks.mjs，并核对 pre-commit 可执行权限", () => {
  accessSync(".githooks/pre-commit", constants.X_OK);
  return git("config", "--get", "core.hooksPath").trim() === ".githooks";
});
for (const ref of ["refs/tags/governance-baselines-20261216", "refs/heads/governance/baseline"]) {
  expect("缺失或无法解析 " + ref + "，请按 README 由负责人核对并恢复", () =>
    git("rev-parse", "--verify", ref + "^{commit}").trim());
}
expect("前端依赖缺失，请运行 npm --prefix web ci --ignore-scripts", () => {
  for (const tool of ["tsc", "vite", "oxlint"]) {
    accessSync("web/node_modules/.bin/" + tool + (windows ? ".cmd" : ""), constants.X_OK);
  }
  const require = createRequire(resolve("web/package.json"));
  for (const name of ["@babel/parser", "marked"]) require.resolve(name);
  return true;
});

// Compare against HEAD, independently of the historical tag used by check_baselines.
// Never accept a stale scope after re-staging, changing the parent or editing another protected file.
const locked = "services/ai-gateway/research-skills/dim03-cert-completeness/SKILL.md";
const protectedPaths = [
  locked, "web/src/components/planning-center-wps-table.tsx", ".githooks/pre-commit",
  "scripts/check*.mjs", "scripts/check*.py", "scripts/audit_ui_tokens.mjs",
  "scripts/install-hooks.mjs", "web/scripts/lint.mjs",
];
const paths = output => output.split("\0").filter(Boolean);
function checkChanges() {
  const diff = ["diff", "--no-ext-diff", "--no-renames", "-z"];
  const pending = [
    ...paths(git(...diff, "--name-only", "--", ...protectedPaths)),
    ...paths(git("ls-files", "--others", "--exclude-standard", "-z", "--", ...protectedPaths)),
  ];
  const staged = paths(git(...diff, "--cached", "--name-only", "HEAD", "--", ...protectedPaths));
  if (pending.includes(locked) || staged.includes(locked)) errors.push("禁止修改 DIM-03 " + locked);
  if (pending.length) errors.push("受保护文件存在未暂存改动，请核对权限和范围 " + pending.join("、"));
  if (pending.length || !staged.length || staged.includes(locked)) return;
  const raw = git(...diff, "--cached", "--raw", "--no-abbrev", "HEAD", "--", ...protectedPaths);
  const scope = createHash("sha256").update(git("rev-parse", "HEAD")).update(raw).digest("hex");
  const details = staged.join("、") + "\n本次范围 " + scope;
  if (process.env.QIHBG_REVIEW_SCOPE !== scope) {
    errors.push("受保护改动须用户专项授权，核对暂存差异后按 README 处理\n" + details);
  } else {
    console.log("受保护改动范围匹配，仍须用户审阅 " + details);
  }
}
try {
  if (git("rev-parse", "--show-prefix").trim()) throw Error();
  checkChanges();
} catch {
  errors.push("无法检查受保护文件，请在有 HEAD 的 Git 工作树根目录运行");
}
if (errors.length) {
  for (const error of errors) console.error(error);
  process.exitCode = 1;
} else {
  console.log("环境、钩子、Git 引用和受保护文件检查通过");
}
