#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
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

const require = createRequire(resolve(root, "web/package.json"));
const { parse } = require("@babel/parser");
const { marked } = require("marked");
const read = file => readFileSync(resolve(root, file), "utf8").replace(/\r\n?/g, "\n");
const modules = "docs/MODULES.md";
const special = new Map([
  ["当前状态.md", ["状态", "V2.0 当前状态与未决事项"]],
  [modules, ["索引", "模块索引"]],
]);
const generated = new Set(["docs/COMPONENTS.md", "docs/INDEX.md"]);
const violations = new Set();
let headers = 0;
let scanned = 0;
function error(rule, file, message) {
  violations.add(file);
  console.error("[DOC-" + rule + "]", file, message);
}

function checkHeader(file, category, title, text) {
  headers++;
  const [first, second = ""] = text.split("\n", 2);
  if (first !== "# " + title) error(2, file, "第 1 行应为 # " + title);
  const fields = second.match(/^> (\S+) ｜ (\d{4}-\d{2}-\d{2}) ｜ ([^｜]+)$/);
  const date = fields && new Date(fields[2] + "T00:00:00Z");
  if (!fields || fields[1] !== category || !fields[3].trim() || fields[2].startsWith("0000-") ||
      !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== fields[2]) {
    error(2, file, "第 2 行须为 > " + category + " ｜ YYYY-MM-DD ｜ 适用范围，日期须有效");
  }
}

function checkName(file) {
  if (!/^docs\/[^/]+$/.test(file) || generated.has(file) || file === modules) return;
  const name = posix.basename(file);
  const stem = posix.basename(file, posix.extname(file));
  const match = stem.match(/^(工程|业务|手册|记录)-(.+)$/);
  if (!match) error(1, file, "顶层文件须使用工程、业务、手册、记录前缀或约定英文文件名");
  if (match?.[1] !== "记录" && /-(?:\d{8}|v.*)$/i.test(stem)) {
    error(3, file, "非记录文件禁止日期或版本后缀");
  }
  if (match && match[1] !== "记录" && /\.md$/i.test(name)) return match.slice(1);
}

function checkSpelling(file, text) {
  scanned++;
  for (const [i, line] of text.split("\n").entries()) {
    if (line.includes("模版")) error(4, file, "第 " + (i + 1) + " 行请使用「模板」");
  }
}

function checkDocuments() {
  for (const file of files) {
    if (!existsSync(resolve(root, file))) continue;
    const header = special.get(file) ?? checkName(file);
    if (!/\.md$/i.test(file) || generated.has(file) || /^(baseline|docs\/docmost)\//.test(file) ||
        /(^|\/)(node_modules|dist|build|coverage|vendor|\.venv)\//.test(file)) continue;
    const text = read(file);
    if (header) checkHeader(file, ...header, text);
    checkSpelling(file, text);
  }
  for (const file of policy.files.filter(f => special.has(f) || /^docs\/(工程|业务|手册)-/.test(f))) {
    if (!files.has(file) || !existsSync(resolve(root, file))) error(2, file, "缺少应校验标题的文档");
  }
  const ledger = ".stitch/metadata.json";
  checkSpelling(ledger, read(ledger));
}

const roles = {
  background: "background", "on-background": "foreground",
  "surface-bright": "card", "surface-dim": "muted", "on-surface": "card-foreground",
  "on-surface-variant": "muted-foreground", "outline-variant": "border",
  primary: "primary", "on-primary": "primary-foreground",
  secondary: "secondary", "on-secondary": "secondary-foreground",
  tertiary: "brand-accent", "tertiary-container": "accent", "on-tertiary-container": "accent-foreground",
  "inverse-surface": "sidebar", "inverse-on-surface": "sidebar-foreground",
};
const design = ".stitch/DESIGN.md";
const css = "web/src/index.css";

function hex(value) {
  if (!/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)) return null;
  return value.toLowerCase().replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3");
}

// DESIGN uses one flat colors mapping in its front matter. Never scan prose examples.
function palette() {
  const yaml = read(design).match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1] ?? "";
  const sections = [...yaml.matchAll(/^colors:[ \t]*\n((?:[ \t].*\n|\n)*)/gm)];
  if (sections.length !== 1) throw Error("YAML 须有唯一 colors 段");
  const colors = new Map();
  const others = new Set();
  for (const line of sections[0][1].split("\n")) {
    const pair = line.match(/^  (?:"([\w-]+)"|'([\w-]+)'|([\w-]+)):[ \t]*(.*)$/);
    if (!pair) continue;
    const key = pair[1] ?? pair[2] ?? pair[3];
    const raw = pair[4];
    if (!Object.hasOwn(roles, key)) { others.add(key); continue; }
    if (colors.has(key)) error(6, design, "重复颜色 " + key);
    const value = hex(raw.match(/^(['"])(#[\da-f]+)\1(?:\s+#.*)?\s*$/i)?.[2]);
    if (!value) error(6, design, "颜色格式损坏 " + key);
    colors.set(key, value);
  }
  if (others.size) console.log("Stitch 非核心色仅提示", others.size, [...others].join("、"));
  return colors;
}

function variables(source, selector) {
  const values = new Map();
  const blocks = [...source.matchAll(/^\s*(:root|\.dark)\s*\{([^{}]*)\}/gm)].filter(m => m[1] === selector);
  if (!blocks.length) throw Error("缺少 CSS 区块 " + selector);
  for (const [, , body] of blocks) {
    for (const declaration of body.split(";")) {
      const match = declaration.trim().match(/^--([\w-]+)\s*:\s*([\s\S]*)$/);
      if (!match) {
        if (declaration.trim()) error(6, css, selector + " 声明格式损坏 " + declaration.trim().slice(0, 40));
        continue;
      }
      const [, key, value] = match;
      if (/\s--[\w-]+\s*:/.test(value)) error(6, css, selector + " 声明缺少分号 --" + key);
      if (values.has(key) && Object.values(roles).includes(key)) error(6, css, selector + " 重复 --" + key);
      values.set(key, value);
    }
  }
  return values;
}

function validDark(key, values, seen = new Set()) {
  if (seen.has(key)) return false;
  seen.add(key);
  const value = values.get(key) ?? "";
  if (hex(value) || /^#(?:[\da-f]{4}|[\da-f]{8})$/i.test(value) || value === "transparent") return true;
  const ref = value.match(/^var\(\s*--([\w-]+)\s*\)$/);
  if (ref) return validDark(ref[1], values, seen);
  const match = value.match(/^oklch\(\s*(\d*\.?\d+%?)\s+(\d*\.?\d+%?)\s+([+-]?\d*\.?\d+)(?:deg)?(?:\s*\/\s*(\d*\.?\d+%?))?\s*\)$/i);
  if (!match) return false;
  const fraction = s => s.endsWith("%") ? parseFloat(s) / 100 : Number(s);
  return fraction(match[1]) <= 1 && fraction(match[4] ?? "1") <= 1;
}

function checkColors() {
  const colors = palette();
  const source = read(css).replace(/\/\*[\s\S]*?\*\//g, "");
  const light = variables(source, ":root");
  const dark = new Map([...light, ...variables(source, ".dark")]);
  for (const [key, variable] of Object.entries(roles)) {
    if (!colors.has(key)) error(6, design, "缺少颜色 " + key);
    const value = hex(light.get(variable));
    if (!value || value !== colors.get(key)) error(6, css, key + " 与 :root --" + variable + " 缺失、格式错误或色值不一致");
    if (!validDark(variable, dark)) error(6, css, ".dark --" + variable + " 颜色或引用无效");
  }
}


// Parse the dispatcher and literal imports in isolation, without importing any business module.
function apiRoutes() {
  const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3.12");
  const script = `
import ast, json, pathlib, sys
def tree(name):
    path = pathlib.Path("backend") / (name + ".py")
    return ast.parse(path.read_bytes(), filename=str(path))
server = tree("http_server")
constants = {}
for node in server.body:
    if isinstance(node, ast.ImportFrom):
        for alias in node.names:
            if alias.name != "PREFIX": continue
            assignments = [x for x in tree(node.module).body if isinstance(x, (ast.Assign, ast.AnnAssign))]
            value, = [x.value for x in assignments if any(isinstance(t, ast.Name) and t.id == "PREFIX"
                      for t in (x.targets if isinstance(x, ast.Assign) else [x.target]))]
            constants[alias.asname or alias.name] = ast.literal_eval(value)
dispatch, = [n for n in ast.walk(server) if isinstance(n, ast.FunctionDef) and n.name == "_dispatch"]
paths = set()
def literal(n):
    if isinstance(n, ast.Constant) and isinstance(n.value, str): return n.value
    if isinstance(n, ast.Name): return constants.get(n.id)
    if isinstance(n, ast.BinOp) and isinstance(n.op, ast.Add):
        a, b = literal(n.left), literal(n.right)
        if a is not None and b is not None: return a + b
def add(n):
    if isinstance(n, (ast.Set, ast.List, ast.Tuple)):
        for item in n.elts: add(item)
        return
    value = literal(n)
    if value is None:
        print("人工复核 backend/http_server.py:%d 动态路径" % n.lineno, file=sys.stderr)
    elif value not in ("/", "//", "/v2", "/v2/"):
        if not value.startswith("/"): raise ValueError(value)
        paths.add(value.rstrip("/"))
for n in ast.walk(dispatch):
    if isinstance(n, ast.Compare) and len(n.ops) == 1:
        if isinstance(n.ops[0], (ast.Eq, ast.In)) and ast.unparse(n.left) == "path": add(n.comparators[0])
        elif isinstance(n.ops[0], ast.Eq) and ast.unparse(n.comparators[0]) == "path": add(n.left)
    if isinstance(n, ast.Call) and ast.unparse(n.func) == "path.startswith": add(n.args[0])
print(json.dumps(sorted(paths)))
`;
  const result = execFileSync(python, ["-I", "-B", "-X", "utf8", "-c", script],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  return new Set(JSON.parse(result));
}

function visit(node, fn) {
  if (!node?.type) return;
  fn(node);
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) child.forEach(n => visit(n, fn));
    else if (child?.type) visit(child, fn);
  }
}
function syntax(file) {
  return parse(read(file), { sourceType: "module", plugins: ["typescript", "jsx"] });
}
const app = "web/src/App.tsx";
const hook = "web/src/hooks/use-data-control.ts";
function review(file, node) {
  console.warn("人工复核", file + ":" + node.loc.start.line, "动态路由表达式");
}
function dataRoutes() {
  const routes = new Set();
  let prefix;
  visit(syntax(hook), node => {
    if (node.type !== "VariableDeclarator") return;
    if (node.id.name === "HASH_PREFIX") prefix = node.init?.value;
    if (node.id.name !== "pathMap") return;
    if (node.init?.type !== "ObjectExpression") throw Error("pathMap 结构失效");
    for (const item of node.init.properties) {
      const value = item.value;
      if (value?.type !== "TemplateLiteral" || value.expressions.length !== 1 ||
          value.expressions[0].name !== "HASH_PREFIX" || value.quasis[0].value.cooked !== "") {
        review(hook, item);
        continue;
      }
      const path = value.quasis[1].value.cooked;
      if (!/^\/[\w-]+(?:\/[\w-]+)*$/.test(path) || routes.has(path.slice(1))) throw Error("pathMap 路径无效或重复 " + path);
      routes.add(path.slice(1));
    }
  });
  if (!prefix?.startsWith("#") || !routes.size) throw Error("数据管控路径提取失效");
  return { prefix, routes };
}

function pageRoutes(prefix, routes) {
  const pages = new Set();
  const groups = new Set();
  const add = path => {
    if (path.startsWith(prefix + "/")) {
      if (!routes.has(path.slice(prefix.length + 1))) error(7, app, "数据管控入口未在 pathMap 登记 " + path);
      return;
    }
    if (/^#[\w-]+(?:\/[\w-]+)*$/.test(path)) pages.add(path);
  };
  visit(syntax(app), node => {
    if (node.type === "StringLiteral" && node.value.startsWith("#")) add(node.value);
    if (node.type === "TemplateLiteral" && node.expressions.length === 0) add(node.quasis[0].value.cooked ?? "");
    if (node.type === "IfStatement") {
      // openPage writes "#planning/" + id, except that progress writes tasks.
      const branch = node.consequent.expression?.arguments?.[2];
      if (branch?.type === "BinaryExpression" && branch.left.value === "#planning/") {
        visit(node.test, n => {
          if (n.type === "BinaryExpression" && n.left.name === "id" && n.right.type === "StringLiteral") {
            add("#planning/" + (n.right.value === "progress" ? "tasks" : n.right.value));
          }
        });
      }
    }
    if (node.type === "FunctionDeclaration" && node.id?.name === "hubPageFromHash") {
      visit(node.body, n => {
        if (n.type === "BinaryExpression" && n.left.name === "part" && n.right.type === "StringLiteral") {
          add("#hub/" + n.right.value);
          groups.add("hub");
        }
      });
    }
    if (node.type === "CallExpression" && node.callee.property?.name === "includes") {
      const [arg] = node.arguments;
      const array = node.callee.object;
      if (array.type !== "ArrayExpression") return;
      // Both the hash readers and the capability menu enumerate page names.
      const names = array.elements.map(e => e?.value);
      const offset = arg?.callee?.object?.property?.name === "hash" && arg.callee.property?.name === "slice"
        ? arg.arguments[0]?.value : null;
      const group = offset === "#ai/".length ? "ai" :
        offset === "#capabilities/".length || (arg?.name === "id" && names.includes("table")) ? "capabilities" : null;
      if (!group) return;
      for (const name of names) {
        if (typeof name === "string") { add("#" + group + "/" + name); groups.add(group); }
        else review(app, node);
      }
    }
    if (node.type === "CallExpression" && ["replaceState", "pushState"].includes(node.callee.property?.name)) {
      const target = node.arguments[2];
      if (!target) return;
      if (target.type === "BinaryExpression" && target.left.value === "#hub/") {
        visit(target.right, n => {
          if (n.type === "ConditionalExpression" && n.consequent.type === "StringLiteral") add("#hub/" + n.consequent.value);
        });
      }
      visit(target, part => {
        if (part.type === "BinaryExpression" && part.operator === "+" ||
            part.type === "TemplateLiteral" && part.expressions.length) review(app, part);
      });
      if (!["StringLiteral", "ConditionalExpression", "BinaryExpression", "TemplateLiteral"].includes(target.type)) review(app, target);
    }
    if (node.type === "CallExpression" && node.callee.object?.property?.name === "hash" &&
        node.callee.property?.name === "startsWith" && node.arguments[0]?.type !== "StringLiteral") review(app, node);
  });
  if (groups.size !== 3 || !pages.has(prefix) || ![...pages].some(p => p.startsWith("#planning/"))) {
    throw Error("App 页面分组或数据管控入口提取失效");
  }
  return pages;
}

function column(tables, header) {
  const matches = tables.filter(t => t.header.some(cell => cell.text === header));
  if (matches.length !== 1) throw Error("缺少或重复表头 " + header);
  const table = matches[0];
  const index = table.header.findIndex(c => c.text === header);
  return table.rows.flatMap(row => row[index].tokens.filter(t => t.type === "codespan").map(t => t.text));
}
function compareRoutes(kind, actual, documented) {
  if (!actual.size || !documented.size) throw Error(kind + " 提取为空");
  for (const value of actual) if (!documented.has(value)) error(7, modules, kind + " 漏登 " + value);
  for (const value of documented) if (!actual.has(value)) error(7, modules, kind + " 遗留 " + value);
}
function checkModules() {
  const tables = marked.lexer(read(modules)).filter(t => t.type === "table");
  const api = apiRoutes();
  const { prefix, routes } = dataRoutes();
  const pages = pageRoutes(prefix, routes);
  const registered = new Set();
  for (const value of column(tables, "API → 后端")) {
    // Subresources, runner verbs and ID suffixes do not dispatch independently.
    if ((/^(?:\/platform\/accounts\/|reviews\/)/.test(value) && !api.has(value) && !api.has("/platform/v2/" + value)) ||
        ["/preflight", "/<id>", "bootstrap", "claim", "heartbeat", "finish"].includes(value)) continue;
    const path = value.startsWith("/") ? value : "/platform/v2/" + value;
    registered.add(path.replace(/\/<accountId>\/api\/runner\/$/, "").replace(/\/$/, ""));
  }
  const hashes = new Set();
  for (const value of column(tables, "页面或入口")) {
    if (!value.startsWith("#")) continue;
    // The planning tab is parsed by templates-page.tsx, outside the App dispatcher.
    if (value === "#planning/templates/planning") continue;
    hashes.add(value.replace(/\/$/, "").replace(/^#planning\/projects\*$/, "#planning/projects"));
  }
  compareRoutes("API", api, registered);
  compareRoutes("Hash", pages, hashes);
  compareRoutes("数据管控", routes, new Set(column(tables, "子路径")));
  return [api.size, pages.size, routes.size].join("/");
}

let docs = 0;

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
    violations.add(file);
    console.error(file, "[" + reasons.join("，") + "]", instruction);
  }
}
let counts;
for (const [rule, file, check] of [[4, "文档", checkDocuments], [6, design, checkColors], [7, modules, checkModules]]) {
  try {
    const result = check();
    if (result) counts = result;
  } catch (cause) {
    error(rule, file, "校验失败 " + cause.message);
  }
}
console.log("Markdown", docs, "份，标题与元信息", headers, "份，用词", scanned, "份，核心色", Object.keys(roles).length,
  "对，API/Hash/数据管控", counts ?? "提取失败", "违规文件", violations.size);
process.exitCode = violations.size ? 1 : 0;
