#!/usr/bin/env node
// 从受跟踪源码静态生成组件与文件索引，默认只校验。
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { posix as path, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const { parse } = createRequire(resolve(root, "web/package.json"))("@babel/parser");
const read = file => readFileSync(resolve(root, file), "utf8");
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--write")) {
  console.error("用法 node scripts/check_generated_docs.mjs [--write]");
  process.exit(2);
}
const web = "web/src/";
const ui = "底层能力/交互组件/src/ui/";
const table = "底层能力/表格组件/src/";
const legacy = web + "components/ui/";
const gateway = "services/ai-gateway/";
const catalog = ui + "catalog.ts";
const statuses = ui + "status-catalog.ts";
const badge = ui + "status-badge.tsx";
const excluded = /\/(?:node_modules|dist|build|release|third-party|vendor|docmost|editor-ext|bits|fonts|tests?|__tests__|__fixtures__|fixtures?|coverage|research-skills)\//;
const options = { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 };
// In a hook, git enumerates the supplied index and root is its checkout.
const files = execFileSync("git", ["ls-files", "-z", "--", web, "底层能力", "backend", gateway, "scripts"], options)
  .split("\0").filter(f => /\.(?:[cm]?[jt]sx?|css|html|py|sh)$/.test(f) && !excluded.test(f)
    && !/(?:\.(?:min|test|spec|bundle|generated)\.|\/(?:fixtures?|test_[^/]+)\.[^/]+$)/.test(f)).sort();
const tracked = new Set(files);
const aliases = JSON.parse(read("web/tsconfig.app.json")).compilerOptions.paths;
const frozen = new Set([...read("AGENTS.md").split(/^## 冻结区\s*$/m)[1].split(/^## /m)[0]
  .matchAll(/\x60(web\/src\/[^`\n]+)\x60/g)].map(m => m[1]));
if (!frozen.has("web/src/components/planning-center-wps-table.tsx") || [...frozen].some(f => !tracked.has(f))) {
  throw Error("AGENTS.md 冻结区必须保留企划 WPS 表格，且所有冻结路径均须受跟踪");
}

function target(file, spec) {
  if (!spec) return;
  const key = spec.split("/")[0] + "/*";
  const mapped = aliases[key]?.[0];
  const base = spec.startsWith(".") ? path.join(path.dirname(file), spec)
    : mapped && path.join("web", mapped.replace("*", spec.slice(key.length - 1)));
  if (!base) return;
  return ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", "/index.ts", "/index.tsx", "/index.js"]
    .map(s => base + s).find(f => tracked.has(f));
}
const users = new Map();
function reference(file, spec) {
  if (!file.startsWith(web)) return;
  const dest = target(file, spec);
  if (!dest || dest === file) return;
  if (!users.has(dest)) users.set(dest, new Set());
  users.get(dest).add(file);
}

const metadata = new Map();
const domains = new Map();
function literal(node) {
  if (node?.type !== "StringLiteral") throw Error("目录字段需要静态字符串，请同步更新提取规则");
  return node.value;
}
function array(node) {
  if (node?.type === "TSAsExpression" || node?.type === "TSSatisfiesExpression") return array(node.expression);
  if (node?.type !== "ArrayExpression") throw Error("目录结构已变，请核对静态数组");
  return node.elements;
}
function collectCatalog(file, { id, init }) {
  if (file === catalog && id.name === "foundationComponents") {
    for (const item of array(init)) {
      const [slug, , name, role] = array(item).map(literal);
      metadata.set(slug, name + " · " + role);
    }
  }
  if (file === statuses && id.name === "statusCatalog") {
    for (const spread of array(init)) {
      const call = spread.argument;
      if (call?.callee?.name !== "group") throw Error("请核对状态目录 group 分组结构");
      const [domain, name, , entries] = call.arguments;
      const key = literal(domain);
      if (!domains.has(key)) domains.set(key, { name: literal(name), values: [] });
      for (const item of array(entries)) {
        const [value, label] = array(item);
        domains.get(key).values.push(literal(value) + "（" + literal(label) + "）");
      }
    }
  }
}

function bindings(id) {
  if (!id) return [];
  if (id.type === "ObjectPattern") return id.properties.flatMap(p => bindings(p.value ?? p.argument));
  if (id.type === "ArrayPattern") return id.elements.flatMap(bindings);
  if (id.type === "AssignmentPattern") return bindings(id.left);
  if (id.type === "RestElement") return bindings(id.argument);
  return [id.name];
}
function dynamicImports(file, node) {
  if (!node?.type) return;
  if (node.type === "CallExpression" && (node.callee.type === "Import" || node.callee.name === "require"))
    reference(file, node.arguments[0]?.value);
  if (node.type === "TSImportType") reference(file, node.argument.value);
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) child.forEach(n => dynamicImports(file, n));
    else if (child?.type) dynamicImports(file, child);
  }
}
const modules = new Map();
function inspectJS(file, text) {
  const ast = parse(text, { sourceType: "unambiguous", plugins: file.endsWith(".ts") ? ["typescript"] : ["typescript", "jsx"],
    createImportExpressions: false, attachComment: false });
  const symbols = [], stars = [], local = [];
  for (const node of ast.program.body) {
    if (node.source) reference(file, node.source.value);
    if (node.type === "ExportAllDeclaration") {
      const next = target(file, node.source.value);
      if (next) stars.push(next);
      else symbols.push("* from " + node.source.value);
    } else if (node.type === "ExportDefaultDeclaration") {
      const name = node.declaration.id?.name ?? node.declaration.name;
      symbols.push(name ? "default " + name : "default");
    } else if (node.type === "ExportNamedDeclaration") {
      for (const spec of node.specifiers) symbols.push(spec.exported.name ?? spec.exported.value);
      const decl = node.declaration;
      if (decl?.type === "VariableDeclaration") {
        for (const entry of decl.declarations) {
          symbols.push(...bindings(entry.id));
          collectCatalog(file, entry);
        }
      } else if (decl?.id) symbols.push(decl.id.name);
    } else if (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") {
      local.push(node.id.name);
    }
  }
  if (file.startsWith(web) && /\b(?:import|require)\s*\(/.test(text)) dynamicImports(file, ast.program);
  const header = ast.comments.find(c => c.start < ast.program.body[0]?.start)?.value
    .split("\n").map(line => line.replace(/^[\s*]+/, "")).find(line => /[\p{L}]/u.test(line));
  modules.set(file, { symbols, stars, summary: header || (local.length ? "内部入口 · " + local.sort().join("、") : "") });
}
function exportsOf(file, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const { symbols, stars } = modules.get(file);
  const inherited = stars.flatMap(next => exportsOf(next, seen)).filter(s => !/^default\b/.test(s));
  return [...new Set([...symbols, ...inherited])].sort();
}
for (const file of files) {
  if (/\.[cm]?[jt]sx?$/.test(file)) {
    try { inspectJS(file, read(file)); }
    catch (error) { throw Error(file + " " + error.message); }
  } else if (file.startsWith(web) && file.endsWith(".css")) {
    for (const match of read(file).replace(/\/\*[^]*?\*\//g, "").matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']/g))
      reference(file, match[1]);
  }
}
if (!metadata.size || !domains.size || !modules.has(badge)) throw Error("组件登记、状态目录或展示入口缺失");

// One isolated Python process, no project imports.
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3.12");
const py = JSON.parse(execFileSync(python, ["-I", "-B", "-X", "utf8", "-c", `
import ast, json, sys
result = {}
for file in json.load(sys.stdin):
    with open(file, "rb") as source:
        tree = ast.parse(source.read(), filename=file)
    names = [n.name for n in tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
             and not n.name.startswith("_")]
    doc = (ast.get_docstring(tree) or "").splitlines()
    summary = doc[0] if doc else ""
    result[file] = [names, summary]
json.dump(result, sys.stdout)
`], { ...options, input: JSON.stringify(files.filter(f => f.endsWith(".py"))) }));

const notice = "> 本文件由 `node scripts/check_generated_docs.mjs --write` 自动生成，请勿手改。";
const link = f => "[" + f + "](../" + f.replaceAll(" ", "%20").replaceAll("(", "%28").replaceAll(")", "%29") + ")";
function section(out, title, columns, rows) {
  if (!rows.length) return;
  out.push("", title, "", "| " + columns.join(" | ") + " |", "|" + " --- |".repeat(columns.length));
  for (const row of rows)
    out.push("| " + row.map(v => String(v).trim().replaceAll("|", "\\|").replace(/\s+/g, " ")).join(" | ") + " |");
}
const descriptions = {
  "scripts/check_docs.mjs": "校验文档白名单与过程文件",
  "scripts/check_native.mjs": "检查原生控件与放行次数",
  "scripts/check_baselines.mjs": "核对可信标签与基线上限",
  "scripts/install-hooks.mjs": "为当前工作树启用提交钩子",
  "scripts/research_font_metadata.cjs": "读取调研字体元数据",
  "services/ai-gateway/src/server.mjs": "调度服务与工作台请求入口",
  "web/src/main.tsx": "挂载前端应用",
};
function summary(file) {
  if (py[file]) {
    const [names, doc] = py[file];
    return [file.startsWith("scripts/") && doc, names.sort().join("、")].filter(Boolean).join(" · ") || doc || "模块入口";
  }
  if (modules.has(file)) return exportsOf(file).join("、") || descriptions[file] || modules.get(file).summary || "脚本入口";
  if (file.endsWith(".html")) return read(file).match(/<title>([^<]+)<\/title>/i)?.[1] || "页面入口";
  return file.endsWith(".css") ? path.basename(file, ".css") + " 样式" : "脚本入口";
}

const components = [notice, "", "# 共享组件与状态", "",
  "引用数按 `web/src/` 直接导入或转出的文件去重，含类型与静态字符串动态导入，不累计间接引用。", "",
  "## 共享交互组件", "", "通过 `@capability-ui/*` 引用。中文定位取自 " + link(catalog) + "。"];
const uiFiles = files.filter(f => f.startsWith(ui));
const tables = files.filter(f => f.startsWith(table));
const compatibility = files.filter(f => f.startsWith(legacy));
function category(f) {
  const name = f.slice(ui.length);
  if (name.endsWith(".css")) return "样式文件";
  if (name.startsWith("native-")) return "原生控制器桥接组件";
  if (name.startsWith("ppt-")) return "企划画布专用组件";
  if (name.startsWith("research/")) return "调研专用组件";
  return "通用基础与交互组件";
}
for (const title of ["通用基础与交互组件", "原生控制器桥接组件", "企划画布专用组件", "调研专用组件", "样式文件"]) {
  section(components, "### " + title, ["文件", "登记名称与定位", "导出或样式", "引用文件数"],
    uiFiles.filter(f => category(f) === title).map(f => [link(f),
      metadata.get(f.slice(ui.length).replace(/\.tsx?$/, "")) ?? "—", summary(f), users.get(f)?.size ?? 0]));
}
const entries = list => list.map(f => [link(f), summary(f), users.get(f)?.size ?? 0]);
const columns = ["入口", "导出或职责", "引用文件数"];
components.push("", "## 共享表格组件", "", "通过 `@capability-table/*` 引用。");
section(components, "### 表格入口", columns, entries(tables));
if (compatibility.length) {
  components.push("", "## 前端历史兼容层", "",
    "**历史兼容层：新增共享组件禁止放入此处，统一放入 `底层能力/交互组件/src/ui/`**");
  section(components, "### 兼容入口", columns, entries(compatibility));
}
components.push("", "## 统一状态目录", "", "状态语义以 " + link(statuses) + " 为唯一来源。所有业务域共用 " +
  link(badge) + " 的 " + summary(badge) + "，按业务域与状态值展示。");
section(components, "### 按业务域查询", ["业务域", "名称", "状态值（展示名）"],
  [...domains.keys()].sort().map(key => [key, domains.get(key).name, domains.get(key).values.sort().join("、")]));

const index = [notice, "", "# 核心源码速查", "",
  "按业务页查[模块索引表](工程边界.md#模块索引表)，共享交互组件见[组件与状态](COMPONENTS.md)。",
  "按目录列出直接导出、Python 顶层公开函数与类，或入口职责。标有企划冻结的文件未经用户同意不得修改或迁移。"];
function group(file) {
  if (file.endsWith("_http.py") && file.startsWith("backend/")) return "backend/ · 路由";
  if (file.startsWith(web) && file.endsWith(".css")) return "web/src/ · 样式";
  return path.dirname(file) + "/";
}
const sources = files.filter(f => !f.startsWith(ui));
const groups = Map.groupBy(sources, group);
for (const name of [...groups.keys()].sort()) {
  section(index, "## " + name, ["文件", "主要导出或职责"], groups.get(name).map(f =>
    [(frozen.has(f) ? "**【企划冻结】** " : "") + link(f), summary(f)]));
}

const outputs = new Map([["docs/COMPONENTS.md", components], ["docs/INDEX.md", index]]);
for (const [file, lines] of outputs) {
  const expected = Buffer.from(lines.join("\n") + "\n", "utf8");
  const dest = resolve(root, file);
  const stat = lstatSync(dest, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw Error(file + " 必须是普通文件");
  const actual = stat && readFileSync(dest);
  if (actual?.equals(expected)) continue;
  if (args[0] === "--write") writeFileSync(dest, expected);
  else {
    let offset = 0;
    while (actual && offset < actual.length && actual[offset] === expected[offset]) offset++;
    const line = expected.subarray(0, offset).toString().split("\n").length;
    console.error(file + (actual ? ":" + line + " 内容不一致，首次差异在第 " + (offset + 1) + " 字节" : " 缺失") +
      "，请运行 node scripts/check_generated_docs.mjs --write 并暂存更新。");
    process.exitCode = 1;
  }
}
if (!process.exitCode) console.log(args.length ? "生成完成" : "同步通过", "交互", uiFiles.length,
  "表格", tables.length, "兼容", compatibility.length, "业务域", domains.size,
  "状态", [...domains.values()].reduce((n, d) => n + d.values.length, 0), "源码", sources.length, "冻结", frozen.size);
