#!/usr/bin/env node
import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const { parse } = createRequire(resolve(root, "web/package.json"))("@babel/parser");
const base = "web/src/components";
const baseline = "scripts/baselines/native-controls.json";
const hints = {
  button: "改用 @capability-ui/button 的 Button",
  input: "改用 @capability-ui/input 的 Input 或 @capability-ui/checkbox 的 Checkbox",
  select: "改用 @capability-ui/select 的 Select",
  textarea: "改用 @capability-ui/textarea 的 Textarea",
  table: "改用 @capability-ui/table 的 Table 或 @capability-table/data-table",
  form: "名称编辑改用 @capability-ui/inline-name-form 的 InlineNameForm，确需原生提交语义请逐处注明原因",
  confirm: "改用 @capability-ui/dialog 的 Dialog 确认操作",
  alert: "改用 @capability-ui/action-toast 的 actionToast 或 @capability-ui/dialog 的 Dialog",
};
const special = new Set(["file", "range", "color", "hidden"]);
const files = readdirSync(resolve(root, base), { recursive: true })
  .map(name => name.replaceAll("\\", "/"))
  .filter(name => /\.[cm]?[jt]sx?$/.test(name) && !/^(ui\/|(?:capability-pages|status-page)\.tsx$)/.test(name))
  .map(name => base + "/" + name);
// Fifth WPS file is a geometry helper outside components. Keep it under the same freeze.
// App.tsx hosts the platform shell's one button from the original audit.
for (const file of ["web/src/App.tsx", "web/src/lib/planning-center-wps-geometry.ts"]) {
  if (existsSync(resolve(root, file))) files.push(file);
}

function walk(node, visit) {
  if (!node?.type) return;
  visit(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const child of value) if (child?.type) walk(child, visit);
    } else if (value?.type) walk(value, visit);
  }
}

function control(node) {
  if (node.type === "JSXOpeningElement" && node.name.type === "JSXIdentifier") {
    const tag = node.name.name;
    if (tag === "input") {
      const attr = node.attributes.findLast(a => a.name?.name === "type" || a.type === "JSXSpreadAttribute");
      const value = attr?.value?.expression ?? attr?.value;
      const type = value?.type === "StringLiteral" ? value.value.toLowerCase() : "";
      if (special.has(type)) return { excluded: type };
    }
    if (Object.hasOwn(hints, tag) && tag !== "confirm" && tag !== "alert") return { tag };
  }
  if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
    const member = node.callee;
    if (member.object?.type !== "Identifier" || member.object.name !== "window") return;
    const tag = member.computed ? member.property.value : member.property.name;
    if (tag === "confirm" || tag === "alert") return { tag };
  }
}

const problems = [];
let allowed = 0;
function scan(file) {
  const source = readFileSync(resolve(root, file), "utf8");
  const ast = parse(source, {
    sourceType: "unambiguous", attachComment: false,
    plugins: [...(/\.([cm]?ts)$/.test(file) ? [] : ["jsx"]), ...(/\.([cm]?tsx?)$/.test(file) ? ["typescript"] : [])],
  });
  const permits = [];
  for (const comment of ast.comments) {
    const text = comment.value.trim();
    if (!text.startsWith("check-allow: native-")) continue;
    const match = /^check-allow: native-([\w.]+)\s+(\S.*)$/u.exec(text);
    const tag = match?.[1].replace(/^window\./, "");
    const line = comment.loc.start.line;
    if (!Object.hasOwn(hints, tag)) {
      problems.push(file + ":" + line + " 例外须写有效类型和原因，例如 // check-allow: native-button 第三方接口要求原生节点");
    } else {
      permits.push({ tag, line, end: comment.loc.end.line, used: false });
    }
  }
  const hits = {};
  const excluded = {};
  walk(ast.program, node => {
    const item = control(node);
    if (!item) return;
    const { tag, excluded: type } = item;
    if (type) {
      excluded[type] = (excluded[type] ?? 0) + 1;
      return;
    }
    const line = node.loc.start.line;
    const permit = permits.find(p => !p.used && p.tag === tag && (p.line === line || p.end === line - 1));
    if (permit) {
      permit.used = true;
      allowed++;
    } else {
      (hits[tag] ??= []).push(line);
    }
  });
  for (const p of permits) if (!p.used) problems.push(file + ":" + p.line + " 未匹配的例外，请移除或放在对应控件同一行或上一行。");
  return { hits, excluded };
}

// Use changed lines for diagnostics only. The budget is per file and control type.
function changedLines(file) {
  const diff = execFileSync("git", ["diff", "--unified=0", "governance/baseline", "--", file],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const ranges = [...diff.matchAll(/^@@ .*? \+(\d+)(?:,(\d+))? @@/gm)];
  return line => ranges.some(([, at, size = 1]) => line >= +at && line < +at + +size);
}

const snapshot = {};
const expected = JSON.parse(readFileSync(resolve(root, baseline), "utf8"));
let total = 0;
let ignored = 0;
for (const file of files.sort()) {
  const { hits, excluded } = scan(file);
  const counts = {};
  let changed;
  for (const [tag, lines] of Object.entries(hits)) {
    counts[tag] = lines.length;
    total += lines.length;
    const limit = expected[file]?.counts[tag] ?? 0;
    if (lines.length <= limit) continue;
    changed ??= changedLines(file);
    const extra = lines.sort((a, b) => Number(changed(b)) - Number(changed(a))).slice(0, lines.length - limit);
    for (const line of extra) {
      problems.push(file + ":" + line + " [native-" + tag + "] " + lines.length + " > " + limit + "，" + hints[tag]);
    }
  }
  ignored += Object.values(excluded).reduce((x, y) => x + y, 0);
  snapshot[file] = { counts, excluded };
}
const { checkAllow } = JSON.parse(readFileSync(resolve(root, "scripts/baselines/limits.json"), "utf8"));
if (!Number.isSafeInteger(checkAllow) || allowed > checkAllow) {
  problems.push("check-allow 放行数量 " + allowed + " 超过上限 " + checkAllow + "，请移除例外并使用共享组件。");
}
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(snapshot, null, 2));
} else {
  for (const [file, { counts }] of Object.entries(expected)) {
    for (const [tag, limit] of Object.entries(counts)) {
      if ((snapshot[file]?.counts[tag] ?? 0) < limit) console.log(file, tag, "已减少，可收紧", baseline);
    }
  }
  for (const problem of problems) console.error(problem);
  console.log("扫描", files.length, "计入", total, "特殊 input 排除", ignored, "注释放行", allowed, "上限", checkAllow, "异常", problems.length);
}
process.exitCode = problems.length ? 1 : 0;
