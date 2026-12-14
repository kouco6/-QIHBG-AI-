#!/usr/bin/env node
/**
 * V2.0 Frontend UI Token Audit Gate (Gate 1)
 *
 * Scans specified .tsx / .ts / .css files for:
 *  1. Hardcoded hex / rgb() / rgba() / hsl() colors (breaks light/dark theme unification)
 *  2. Hardcoded light-only Tailwind palette utilities (bg-white, bg-slate-*, text-gray-*, border-zinc-*, etc.)
 *  3. Hardcoded external font-family declarations that override V2.0 Noto Sans SC
 *
 * Usage:
 *   node scripts/audit_ui_tokens.mjs <path1> [path2 ...]
 *   node scripts/audit_ui_tokens.mjs --json <path1>
 *   node scripts/audit_ui_tokens.mjs --all
 *
 * Escape hatch (only for verified non-theme assets):
 *   Add `// audit-token-ignore: <reason>` or `/* audit-token-ignore: <reason> *\/` on the same line.
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

// Protected core files / theme SSOT files exempt from this audit.
const EXEMPT_PATH_PATTERNS = [
  /^web\/src\/index\.css$/,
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
const FUNC_COLOR_RE = /\b(?:rgba?|hsla?)\s*\(\s*\d/gi;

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

function auditFile(absPath) {
  const rel = toRelPosix(absPath);
  if (isExempt(rel)) {
    return { file: rel, exempt: true, errors: [] };
  }

  const ext = path.extname(absPath).toLowerCase();
  const content = fs.readFileSync(absPath, "utf8");
  const lines = content.split(/\r?\n/);
  const errors = [];
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const lineNo = i + 1;

    if (rawLine.includes("audit-token-ignore")) {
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

  return { file: rel, exempt: false, errors };
}

function main() {
  const args = process.argv.slice(2);
  let jsonOutput = false;
  let scanAll = false;
  const targets = [];

  for (const arg of args) {
    if (arg === "--json") jsonOutput = true;
    else if (arg === "--all") scanAll = true;
    else if (arg === "-h" || arg === "--help") {
      console.log("Usage: node scripts/audit_ui_tokens.mjs [--json] [--all | <file-or-dir> ...]");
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

  const results = files.map(auditFile);
  const totalErrors = results.reduce((sum, r) => sum + r.errors.length, 0);
  const exemptCount = results.filter((r) => r.exempt).length;

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          scannedFiles: results.length,
          exemptFiles: exemptCount,
          totalErrors,
          results: results.filter((r) => r.errors.length > 0),
        },
        null,
        2
      )
    );
  } else {
    for (const r of results) {
      if (r.errors.length === 0) continue;
      console.log(`\n✖ ${r.file} (${r.errors.length} 项违规)`);
      for (const err of r.errors) {
        console.log(`  L${err.line} [${err.rule}] ${err.match}`);
        console.log(`       ↳ ${err.hint}`);
      }
    }
    console.log(
      `\n[audit_ui_tokens] 已扫描 ${results.length} 个文件（豁免内核 ${exemptCount} 个），违规总计: ${totalErrors}`
    );
  }

  process.exit(totalErrors > 0 ? 1 : 0);
}

main();
