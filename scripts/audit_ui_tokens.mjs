#!/usr/bin/env node
/**
 * V2.0 Frontend UI Token Audit Gate (Gate 1)
 *
 * Scans specified .tsx / .ts / .css files for:
 *  1. Hardcoded hex / rgb() / rgba() / hsl() colors (breaks light/dark theme unification)
 *  2. Hardcoded light-only Tailwind palette utilities (bg-white, bg-slate-*, text-gray-*, border-zinc-*, etc.)
 *  3. Hardcoded external font-family declarations that override V2.0 Noto Sans SC
 *  4. Tailwind arbitrary values and properties (not variants)
 *
 * Usage:
 *   node scripts/audit_ui_tokens.mjs <path1> [path2 ...]
 *   node scripts/audit_ui_tokens.mjs --json <path1>
 *   node scripts/audit_ui_tokens.mjs --all  (web/src/components only)
 *   node scripts/audit_ui_tokens.mjs --changed web/src  (also compare governance/baseline)
 *
 * Existing non-theme exceptions are capped per file. New allowances require owner approval.
 *   Existing syntax: `// audit-token-ignore: <reason>` or `/* audit-token-ignore: <reason> *\/` on the same line.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

// Protected core files / theme SSOT files exempt from this audit.
const EXEMPT_PATH_PATTERNS = [
  /^web\/src\/index\.css$/,
  // Locked sidebar, Recharts SVG defaults and Chronicle adapters only.
  /^底层能力\/交互组件\/src\/ui\/(?:sidebar|chart|faceted-filter|task-board|task-card)\.tsx$/,
  /^底层能力\/交互组件\/src\/ui\/ppt-/,
  /^底层能力\/交互组件\/src\/ui\/research\//,
  /^底层能力\/文字\//,
  /^web\/src\/components\/planning-center-smart-editor\.tsx$/,
  /^web\/src\/components\/planning-center-layouts\.tsx$/,
  /^web\/src\/components\/planning-center-chrome\.tsx$/,
  /^web\/src\/components\/planning-center-wps-table\.tsx$/,
  /^web\/src\/lib\/planning-center/,
];

const SCAN_EXTENSIONS = new Set([".tsx", ".ts", ".jsx", ".js", ".css"]);

// Hardcoded Tailwind light/neutral utility classes that break dark mode or bypass index.css tokens
const FORBIDDEN_TW_CLASS_RE =
  /(?<![a-zA-Z0-9_:-])(?:(?:hover|focus|focus-visible|active|group-hover|sm|md|lg|xl|2xl):)*(?:bg-(?:white|slate|gray|zinc|neutral|stone|blue|indigo|violet|purple|cyan|red|green|amber|yellow)(?:-\d{2,3})?(?:\/\d{1,3})?|text-(?:slate|gray|zinc|neutral|stone|black|blue|indigo|violet|purple|cyan|red|green|amber|yellow)(?:-\d{2,3})?(?:\/\d{1,3})?|border-(?:white|slate|gray|zinc|neutral|stone|blue|indigo|violet|purple|cyan|red|green|amber|yellow)(?:-\d{2,3})?(?:\/\d{1,3})?|bg-\[#|text-\[#|border-\[#|fill-\[#|stroke-\[#|font-\[)/g;

// Hardcoded CSS/inline color literals
const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
const FUNC_COLOR_RE = /\b(?:rgba?|hsla?)\s*\(\s*\d[^)]*\)/gi;
// Match utility values and arbitrary CSS properties, excluding variants like data-[state=open]:.
const ARBITRARY_RE = /(?<![\w-])(?:-?[a-z][\w-]*-\[[^\s\]]+\]|\[-{0,2}[a-z][\w-]*:[^\s\]]+\])(?!(?:\/[\w-]+)?:)/gi;

// Unauthorized font-family overrides in CSS or inline style
const FONT_FAMILY_CSS_RE = /font-family\s*:\s*([^;}{]+)/gi;
const ALLOWED_FONT_VALUES = [
  "var(--font-sans)",
  "var(--font-heading)",
  "var(--font-mono)",
  "inherit",
  "monospace",
  "ui-monospace",
  "noto sans sc",
];

// Suggested replacements for common V2.0 hex literals
const HEX_HINTS = {
  "#edf2ff": "bg-background / var(--background)",
  "#ffffff": "bg-card / text-primary-foreground / var(--card)",
  "#fff": "bg-card / text-primary-foreground / var(--card)",
  "#111d49": "text-foreground / var(--foreground)",
  "#2c76f5": "bg-primary / text-primary / var(--primary)",
  "#8156f5": "bg-secondary / var(--secondary)",
  "#29c6d6": "var(--brand-accent)",
  "#e4ebff": "bg-muted / var(--muted)",
  "#5c6b8a": "text-muted-foreground / var(--muted-foreground)",
  "#e5f8fb": "bg-accent / var(--accent)",
  "#0e7490": "text-accent-foreground / var(--status-progress-fg)",
  "#d5def5": "border-border / border-input / var(--border)",
  "#7c3aed": "var(--review-internal-fg)",
  "#f3edff": "var(--review-internal-bg)",
  "#d5c3fc": "var(--review-internal-border)",
  "#4c1d95": "var(--review-final-fg)",
  "#e9dff8": "var(--review-final-bg)",
  "#b39bd7": "var(--review-final-border)",
  "#15803d": "var(--status-success-fg)",
  "#9a5800": "var(--status-warning-fg)",
  "#b91c1c": "var(--status-danger-fg)",
  "#1d4ed8": "var(--status-info-fg)",
};

function toRelPosix(absPath) {
  return path.relative(REPO_ROOT, absPath).split(path.sep).join("/");
}

function isExempt(relPosix) {
  return EXEMPT_PATH_PATTERNS.some((re) => re.test(relPosix));
}

function collectFiles(inputs) {
  const result = [];
  const walk = (target) => {
    const abs = path.isAbsolute(target) ? target : path.resolve(REPO_ROOT, target);
    if (!fs.existsSync(abs)) {
      console.error(`[audit_ui_tokens] Path not found: ${target}`);
      process.exitCode = 2;
      return;
    }
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) {
          continue;
        }
        walk(path.join(abs, entry.name));
      }
    } else if (SCAN_EXTENSIONS.has(path.extname(abs).toLowerCase())) {
      result.push(abs);
    }
  };
  for (const input of inputs) walk(input);
  return [...new Set(result)].sort();
}

function stripNonCodeForLine(line, ext) {
  // Ignore URL hashes like "#planning/overview" or SVG url(#id)
  let cleaned = line
    .replace(/url\(\s*['"]?#[^'")]+['"]?\s*\)/g, "url()")
    .replace(/['"`]#(?:planning|ai|capabilities|login)[a-zA-Z0-9/_-]*['"`]/g, '""')
    .replace(/location\.hash[^\n;]*/g, "")
    .replace(/href\s*=\s*['"]#[^'"]*['"]/g, 'href=""');

  if (ext !== ".css") {
    // Strip single-line comments except ignore marker
    const commentIdx = cleaned.indexOf("//");
    if (commentIdx >= 0 && !cleaned.slice(commentIdx).includes("http")) {
      cleaned = cleaned.slice(0, commentIdx);
    }
  }
  return cleaned;
}

function auditFile(absPath, source) {
  const rel = toRelPosix(absPath);
  const exempt = isExempt(rel);
  const ignoreLines = [];
  if (exempt && !rel.startsWith("web/src/")) {
    return { file: rel, exempt: true, errors: [], ignoreLines };
  }

  const ext = path.extname(absPath).toLowerCase();
  const content = source ?? fs.readFileSync(absPath, "utf8");
  const lines = content.split(/\r?\n/);
  const errors = [];
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const lineNo = i + 1;

    const markers = rawLine.match(/(?:\/\/|\/\*)\s*audit-token-ignore:\s*[^\s*]/g);
    if (markers) {
      for (const _ of markers) ignoreLines.push(lineNo);
      continue;
    }

    // Track multi-line block comments /* ... */
    let line = rawLine;
    if (inBlockComment) {
      const endIdx = line.indexOf("*/");
      if (endIdx === -1) continue;
      line = line.slice(endIdx + 2);
      inBlockComment = false;
    }
    line = line.replace(/\/\*[\s\S]*?\*\//g, "");
    const openIdx = line.indexOf("/*");
    if (openIdx >= 0) {
      line = line.slice(0, openIdx);
      inBlockComment = true;
    }

    const code = stripNonCodeForLine(line, ext);
    if (!code.trim()) continue;

    // 1. Check forbidden hardcoded Tailwind utilities (in TSX/JSX/TS/JS)
    if (ext !== ".css") {
      for (const m of code.matchAll(FORBIDDEN_TW_CLASS_RE)) {
        const token = m[0];
        // Allow dark: prefixed overrides if explicitly paired (rare, still prefer CSS vars)
        if (token.startsWith("dark:")) continue;
        errors.push({
          line: lineNo,
          rule: "no-hardcoded-tailwind-color",
          match: token,
          hint: "请替换为 index.css 语义类（bg-background / bg-card / bg-muted / text-foreground / text-muted-foreground / border-border / bg-primary / var(--status-*)）以同时兼容亮/暗主题",
        });
      }
    }

    if (ext !== ".css" || code.includes("@apply")) {
      for (const m of code.matchAll(ARBITRARY_RE)) {
        errors.push({
          line: lineNo, rule: "no-tailwind-arbitrary-value", match: m[0],
          hint: "改用 Tailwind 标准刻度（如 w-32、text-sm）或 web/src/index.css 语义类（如 text-foreground）。",
        });
      }
    }

    // 2. Check hardcoded hex colors
    for (const m of code.matchAll(HEX_COLOR_RE)) {
      const hex = m[0];
      const lower = hex.toLowerCase();
      // Ignore 3-char hex that looks like a route fragment or HTML entity false positive
      if (rawLine.includes(`href="${hex}`) || rawLine.includes(`href='${hex}`)) continue;
      errors.push({
        line: lineNo,
        rule: "no-hardcoded-hex",
        match: hex,
        hint: HEX_HINTS[lower]
          ? `建议替换为 ${HEX_HINTS[lower]}`
          : "请替换为 web/src/index.css 中的语义 CSS 变量或 color-mix(in srgb, var(...) ..., transparent)",
      });
    }

    // 3. Check hardcoded rgb()/rgba()/hsl()/hsla()
    for (const m of code.matchAll(FUNC_COLOR_RE)) {
      errors.push({
        line: lineNo,
        rule: "no-hardcoded-rgb-hsl",
        match: m[0],
        hint: "请使用 color-mix(in srgb, var(--...) X%, transparent) 或 Tailwind 语义透明类（如 bg-primary/10、ring-foreground/10）",
      });
    }

    // 4. Check unauthorized font-family declarations
    for (const m of code.matchAll(FONT_FAMILY_CSS_RE)) {
      const val = m[1].trim().toLowerCase();
      const allowed = ALLOWED_FONT_VALUES.some((ok) => val.includes(ok));
      if (!allowed) {
        errors.push({
          line: lineNo,
          rule: "no-custom-font-family",
          match: `font-family: ${m[1].trim()}`,
          hint: "请统一继承 var(--font-sans)（离线 Noto Sans SC），禁止引入外部字体",
        });
      }
    }
  }

  return { file: rel, exempt, errors, ignoreLines };
}

const BASE = "governance/baseline";
const baselinePath = path.join(import.meta.dirname, "baselines/ui-tokens.json");
const key = ({ rule, match }) => JSON.stringify([rule, match]);

function counts(errors) {
  const map = new Map();
  for (const error of errors) map.set(key(error), (map.get(key(error)) ?? 0) + 1);
  return map;
}

function changedFiles() {
  const git = (...args) => execFileSync("git", args, {
    cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
  }).split("\0").filter(Boolean);
  const tracked = git("diff", "--no-renames", "--name-only", "-z", BASE, "--");
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z");
  const added = git("diff", "--no-renames", "--diff-filter=A", "--name-only", "-z", BASE, "--");
  return { changed: new Set([...tracked, ...untracked]), fresh: new Set([...added, ...untracked]) };
}

function compare(results, targets, strict) {
  const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  const byFile = new Map();
  for (const entry of baseline) {
    if (!byFile.has(entry.file)) byFile.set(entry.file, new Map());
    byFile.get(entry.file).set(key(entry), entry.count);
  }
  const changes = strict && changedFiles();
  let checked = 0;
  const regressions = [];
  const reduced = [];
  const budgets = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "baselines/ui-exempt-counts.json"), "utf8"));
  const limits = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "baselines/ui-ignore-counts.json"), "utf8"));
  let ignored = 0;
  let allowance = 0;
  for (const { file, errors, exempt, ignoreLines } of results) {
    // Per-file ceilings imply the sum ceiling, even for scans of a single directory.
    const cap = limits[file] ?? 0;
    if (!Number.isSafeInteger(cap) || cap < 0) throw Error(file + " 行内忽略上限无效");
    ignored += ignoreLines.length;
    allowance += cap;
    if (ignoreLines.length < cap) reduced.push({ file, rule: "inline-ignore", match: "", count: cap - ignoreLines.length });
    for (const line of ignoreLines.slice(cap)) regressions.push({
      file, line, rule: "inline-ignore", match: "audit-token-ignore",
      hint: "行内忽略 " + ignoreLines.length + " > " + cap + "，请移除新增忽略。须用户批准后由用户本人更新基线",
    });
    if (exempt) {
      // The protected files have a total budget, not a per-value budget.
      const limit = budgets[file] ?? 0;
      if (errors.length < limit) reduced.push({ file, rule: "exempt-total", match: "", count: limit - errors.length });
      for (const error of errors.slice(limit)) regressions.push({
        file, ...error, hint: "豁免文件总数 " + errors.length + " > " + limit + "。" + error.hint,
      });
      continue;
    }
    const remaining = byFile.get(file) ?? new Map();
    let original;
    if (changes && changes.changed.has(file)) {
      checked++;
      // Even an edited JSON allowance cannot raise a changed file's original budget.
      if (remaining.size && errors.length) {
        const source = changes.fresh.has(file) ? "" : execFileSync("git", ["show", BASE + ":" + file],
          { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
        original = counts(auditFile(path.join(REPO_ROOT, file), source).errors);
      }
    }
    for (const error of errors) {
      const id = key(error);
      const left = remaining.get(id) ?? 0;
      if (left) remaining.set(id, left - 1);
      const limit = original?.get(id) ?? 0;
      if (original && limit) original.set(id, limit - 1);
      if (!left || (original && !limit)) regressions.push({ file, ...error });
    }
  }
  for (const [file, entries] of byFile) {
    if (!targets.some(input => {
      const rel = path.relative(path.resolve(REPO_ROOT, input), path.resolve(REPO_ROOT, file));
      return !rel.startsWith("..") && !path.isAbsolute(rel);
    })) continue;
    for (const [id, count] of entries) {
      if (count > 0) reduced.push({ file, rule: JSON.parse(id)[0], match: JSON.parse(id)[1], count });
    }
  }
  return { regressions, reduced, checked, ignored, allowance };
}

function main() {
  const args = process.argv.slice(2);
  let jsonOutput = false;
  let scanAll = false;
  let strict = false;
  const targets = [];

  for (const arg of args) {
    if (arg === "--json") jsonOutput = true;
    else if (arg === "--changed") strict = true;
    else if (arg === "--all") scanAll = true;
    else if (arg === "-h" || arg === "--help") {
      console.log("Usage: node scripts/audit_ui_tokens.mjs [--json] [--changed] [--all | <file-or-dir> ...]");
      process.exit(0);
    } else {
      targets.push(arg);
    }
  }

  if (scanAll && targets.length === 0) {
    targets.push("web/src/components");
  }

  if (targets.length === 0) {
    console.error("Error: please specify at least one file/directory or pass --all.");
    process.exit(2);
  }

  const files = collectFiles(targets);
  if (process.exitCode === 2) process.exit(2);

  const results = files.map(file => auditFile(file));
  const totalErrors = results.reduce((sum, r) => sum + r.errors.length, 0);
  const exemptCount = results.filter((r) => r.exempt).length;
  const exemptTotal = results.reduce((n, r) => n + (r.exempt ? r.errors.length : 0), 0);

  const { regressions, reduced, checked, ignored, allowance } = compare(results, targets, strict);
  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          scannedFiles: results.length,
          exemptFiles: exemptCount,
          totalErrors, exemptTotal, regressions, reduced, checked, ignored, allowance,
          results: results.filter((r) => r.errors.length > 0),
        },
        null,
        2
      )
    );
  } else {
    for (const err of regressions) {
      console.error(err.file + ":" + err.line, "[" + err.rule + "]", err.match, err.hint);
    }
    for (const r of reduced) {
      console.log(r.file, r.rule, r.match, "减少", r.count, "项，可收紧", r.rule === "inline-ignore" ? "ui-ignore-counts.json" : r.rule === "exempt-total" ? "ui-exempt-counts.json" : "ui-tokens.json");
    }
    console.log("扫描", results.length, "按总数豁免", exemptCount, "计", exemptTotal, "严格核对", checked,
      "行内忽略", ignored + "/" + allowance, "存量及新增", totalErrors, "新增违规", regressions.length);
  }
  process.exitCode = regressions.length ? 1 : 0;
}

main();
