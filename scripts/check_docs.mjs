#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { posix, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const policy = JSON.parse(readFileSync(resolve(root, "scripts/baselines/docs-allowlist.json"), "utf8"));
const instruction = "请把内容写进对话或 PR 描述；确需新增文档，须经用户同意并登记到白名单。";
function list(...args) {
  return execFileSync("git", ["ls-files", "-z", ...args], {
    cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
  }).split("\0").filter(Boolean);
}

const files = new Set([
  ...list("--cached", "--others", "--exclude-standard", "--", ":(icase,glob)**/*.md", "docs/"),
  // Even ignored scratch files (e.g. docs/验收.tmp) need review. Only inspect names.
  ...list("--others", "--ignored", "--exclude-standard", "--", "docs/"),
]);
let docs = 0;
let failed = 0;
for (const file of [...files].sort()) {
  if (!existsSync(resolve(root, file))) continue;
  const reasons = [];
  if (/\.md$/i.test(file)) {
    docs++;
    if (!policy.directories.some(dir => file.startsWith(dir)) &&
        !policy.basenames.includes(posix.basename(file)) && !policy.files.includes(file)) {
      reasons.push("未登记的 Markdown");
    }
  }
  if (file.startsWith("docs/") && /tmp|草稿|方案|验收|核对|整改/i.test(file) &&
      !policy.existingReviewNames.includes(file)) {
    reasons.push("docs 下新增临时或过程文件，请移出仓库");
  }
  if (reasons.length) {
    failed++;
    console.error(file, "[" + reasons.join("，") + "]", instruction);
  }
}
console.log("Markdown", docs, "份，违规文件", failed);
process.exitCode = failed ? 1 : 0;
