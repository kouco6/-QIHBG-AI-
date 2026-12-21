// 统一比较受保护路径及 package.json 中实际执行的检查命令。
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const manifest = "web/package.json";
const protectedPaths = [
  "web/src/components/planning-center-wps-table.tsx", ".githooks/pre-commit",
  "scripts/check*.mjs", "scripts/check*.py", "scripts/audit_ui_tokens.mjs",
  "scripts/install-hooks.mjs", "web/scripts/lint.mjs", "web/.oxlintrc.json", "scripts/baselines/",
];
const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const paths = output => output.split("\0").filter(Boolean);

// null = worktree, "" = index, otherwise a resolved commit or HEAD.
function commands(ref) {
  const text = ref === null ? readFileSync(manifest, "utf8") : git("show", ref + ":" + manifest);
  const { scripts } = JSON.parse(text);
  if (typeof scripts?.lint !== "string" || typeof scripts?.build !== "string") throw Error("检查命令缺失");
  return JSON.stringify([scripts.lint, scripts.build]);
}

export function changes(from, to) {
  const range = to === "" ? ["--cached", from] : [from, to].filter(Boolean);
  const files = paths(git("diff", "--no-ext-diff", "--no-renames", "--name-only", "-z",
    ...range, "--", ...protectedPaths));
  if (to === null) files.push(...paths(git("ls-files", "--others", "--exclude-standard", "-z", "--", ...protectedPaths)));
  try {
    if (commands(from) !== commands(to)) files.push(manifest);
  } catch {
    files.push(manifest);
  }
  return [...new Set(files)].sort();
}
