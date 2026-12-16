#!/usr/bin/env node
// Check repository paths and command entry points without executing document content.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { posix as path, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const require = createRequire(resolve(root, "web/package.json"));
const { marked } = require("marked");
const read = file => readFileSync(resolve(root, file), "utf8");
const stat = file => statSync(resolve(root, file), { throwIfNoEntry: false });
const git = { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 };
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], git)
  .split("\0").filter(Boolean);
const docs = new Set(["AGENTS.md", "README.md", "进度&规则.md", "web/README.md",
  ".agents/skills/v2-stitch-ui/SKILL.md", ".stitch/DESIGN.md", ".stitch/SITE.md",
  ".stitch/UPGRADE-PATTERNS.md", "底层能力/交互组件/README.md", "底层能力/表格组件/README.md",
  ...files.filter(file => /^docs\/[^/]+\.md$/i.test(file))]);
const roots = new Set(files.filter(f => f.includes("/")).map(f => f.split("/")[0]));
const aliases = JSON.parse(read("web/tsconfig.app.json")).compilerOptions.paths;
const placeholder = /<[^<>]+>|\{[^{}]+\}|…|\.{3}/;
const refs = [];
const errors = new Set();
const inside = file => file !== ".." && !file.startsWith("../") && !path.isAbsolute(file);
const strip = s => s.replace(/[?#].*$/, "").replace(/:\d+(?:[-–—]\d+)?$/, "");
const source = /[^/]\.(?:[cm]?[jt]sx?|py|md|css|html?|sh|command|bat|ya?ml|toml|sql|txt)$/i;

function add(at, file, kind = "路径") {
  if (!file || placeholder.test(file)) return;
  file = path.normalize(file);
  if (!inside(file)) errors.add(at + " 路径超出仓库 " + file);
  else refs.push({ at, file, kind });
}

function command(at, text, cwd = ".", depth = 0) {
  let found = false;
  for (const part of text.split(/\s*(?:&&|\|\||[;|])\s*/)) {
    const match = part.match(/(?:^|\s)(node|python(?:\d+(?:\.\d+)?)?|npm)\s+(.+)$/);
    if (!match) continue;
    found = true;
    const args = (match[2].match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(a => a.replace(/^["']|["']$/g, ""));
    if (match[1] !== "npm") {
      for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (/^(?:-m|-c|-e|--eval|-p|--print)$/.test(arg)) break;
        if (/^(?:-r|--require|--import|--loader|--env-file|--test-reporter)$/.test(arg)) { i++; continue; }
        if (arg.startsWith("-")) continue;
        add(at, path.join(cwd, strip(arg)), "入口脚本");
        if (!args.includes("--test")) break;
      }
      continue;
    }
    let dir = cwd;
    const words = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "--prefix" || arg.startsWith("--prefix=")) dir = path.join(cwd, arg.split("=")[1] || args[++i] || ".");
      else if (!arg.startsWith("-")) words.push(arg);
    }
    if (placeholder.test(dir)) continue;
    const pkg = path.join(dir, "package.json");
    add(at, pkg, "npm 配置");
    const task = /^(run|run-script)$/.test(words[0]) ? words[1] : /^(test|start|stop|restart)$/.test(words[0]) && words[0];
    if (!task || placeholder.test(task) || !inside(pkg) || !files.includes(pkg) || !stat(pkg)?.isFile()) continue;
    const scripts = JSON.parse(read(pkg)).scripts ?? {};
    if (!Object.hasOwn(scripts, task)) errors.add(at + " " + pkg + " 中没有 npm 任务 " + task);
    else if (!depth) command(at, scripts[task], dir, 1);
  }
  return found;
}

function inline(at, value, doc, outputs) {
  const file = strip(value.trim());
  if (!file || placeholder.test(file) || /^(?:[a-z]+:|#)/i.test(file)) return;
  if (file.startsWith("/")) {
    if (roots.has(file.split("/")[1])) add(at, file.slice(1));
    return;
  }
  if (file.startsWith("@")) {
    const key = file.split("/")[0] + "/*";
    const target = aliases[key]?.[0];
    if (target) {
      const mapped = path.join("web", target.replace("*", file.slice(key.length - 1)));
      add(at, mapped, "模块");
    }
    return;
  }
  if (/^\.\.?\//.test(file)) return add(at, path.join(path.dirname(doc), file));
  if (outputs.has(file)) return add(at, outputs.get(file));
  if (file.includes("/")) {
    // Extensionless HTTP routes, utility classes and cloud IDs are not repository paths.
    if (roots.has(file.split("/")[0]) || /\/[^/]+\.[\w-]+$|\*/.test(file) || file.endsWith("/")) add(at, file);
    return;
  }
  // A bare source filename can be shorthand for a component. ZIP members and
  // data-field names without a directory are not source paths.
  if (source.test(file) || /[^/]\.json$/i.test(file) || /^[\w.-]*\*[\w.*-]*\.[\w-]+$/.test(file)
      || file.startsWith(".env") || files.includes(file)) {
    const names = files.filter(f => path.basename(f) === file);
    add(at, names.length === 1 ? names[0] : file);
  }
}

for (const doc of docs) {
  if (!stat(doc)?.isFile()) { errors.add(doc + ":1 缺少范围内文档"); continue; }
  const text = read(doc).replace(/\r\n?/g, "\n");
  const outputs = new Map();
  // A ZIP field is a member name only when the linked writer declares it.
  const members = new Set();
  if (/\bZIP\b/i.test(text)) {
    for (const [, link] of text.matchAll(/\]\(([^)]+\.py)\)/g)) {
      const script = path.join(path.dirname(doc), link);
      if (!inside(script) || !files.includes(script) || !stat(script)?.isFile()) continue;
      for (const [, name] of read(script).matchAll(/\.writestr\(['"]([^'"/]+\.json)['"]/g)) members.add(name);
    }
  }
  // Resolve bare generated report names only when the documented generator
  // actually writes them under its --out directory. Git decides if ignored.
  for (const [, script, args] of text.matchAll(/\bpython[\d.]*\s+(scripts\/[\w-]+\.py)\s+([^\n\x60]+)/g)) {
    if (!files.includes(script) || !stat(script)?.isFile()) continue;
    const body = read(script);
    const dir = args.match(/--out\s+(\S+)/)?.[1];
    if (dir) {
      for (const [, name] of body.matchAll(/out_dir\s*\/\s*['"]([^'"/]+)['"]\)\.write_/g))
        outputs.set(name, path.join(dir, name));
    }
    const input = args.match(/^verify\s+(\S+)/)?.[1];
    if (!input || !dir) continue;
    for (const [, name] of body.matchAll(/qa_dir\s*\/\s*['"]([^'"/]+)['"]\)\.write_/g))
      outputs.set(name, path.join(dir, name));
    // The layout validator reads one directory per layout in its input tree.
    if (!body.includes("fdir = layouts_dir / folder")) continue;
    for (const [, name] of body.matchAll(/fdir\s*\/\s*['"]([^'"/]+)['"]/g)) {
      const member = name.includes(".") ? name : name + "/";
      outputs.set(member, path.join(input, "*", member));
    }
  }
  let cursor = 0;
  marked.walkTokens(marked.lexer(text), token => {
    if (!["link", "image", "codespan", "code", "text"].includes(token.type) || token.tokens && token.type === "text") return;
    const start = text.indexOf(token.raw, cursor);
    const offset = start < 0 ? Math.max(0, text.indexOf(token.raw.trim())) : start;
    if (start >= 0) cursor = start + token.raw.length;
    const line = text.slice(0, offset).split("\n").length;
    const at = doc + ":" + line;
    if (token.type === "link" || token.type === "image") {
      if (/^(?:[a-z][\w+.-]*:(?!\d)|\/\/|#)/i.test(token.href)) return;
      const file = strip(decodeURIComponent(token.href));
      if (file) add(at, file.startsWith("/") ? file.slice(1) : path.join(path.dirname(doc), file), "链接");
    } else if (token.type === "codespan") {
      if (!members.has(token.text) && !command(at, token.text)) inline(at, token.text, doc, outputs);
    } else {
      const header = token.type === "code" && /^\s*(?:\x60{3}|~~~)/.test(token.raw) ? 1 : 0;
      for (const [i, row] of token.text.split("\n").entries()) {
        const place = doc + ":" + (line + header + i);
        if (command(place, row)) continue;
        for (const m of row.matchAll(/(?:^|[\s（(，、])((?:\.{1,2}\/|[\w.\p{L}-]+\/)[\w.*\p{L}/&-]+\.[a-z]\w*)/giu))
          if (source.test(m[1]) || /\.json$/i.test(m[1]) || roots.has(m[1].split("/")[0])) inline(place, m[1], doc, outputs);
      }
    }
  });
}

const paths = [...new Set(refs.map(r => r.file))];
const result = spawnSync("git", ["check-ignore", "--stdin", "-z"], { ...git, input: paths.join("\0") + "\0" });
if (![0, 1].includes(result.status)) throw Error(result.stderr || "git check-ignore 失败");
const ignored = new Set(result.stdout.split("\0").filter(Boolean));
for (const { at, file, kind } of refs) {
  if (ignored.has(file)) continue;
  let valid;
  if (file.includes("*")) valid = files.some(f => path.matchesGlob(f, file) && stat(f)?.isFile());
  else if (kind === "模块") valid = ["", ".ts", ".tsx", ".js", "/index.ts", "/index.tsx"].some(ext => stat(file + ext)?.isFile());
  else if (kind === "入口脚本" || kind === "npm 配置") valid = stat(file)?.isFile();
  else valid = stat(file)?.isFile() || stat(file)?.isDirectory();
  if (!valid) errors.add(at + " " + kind + "不存在 " + file);
}
for (const msg of errors) console.error(msg + "，请修正文档，指向现有文件或命令。");
console.log("文档", docs.size, "份，引用", refs.length, "处，Git 忽略", ignored.size, "条路径，失效", errors.size);
process.exitCode = errors.size ? 1 : 0;
