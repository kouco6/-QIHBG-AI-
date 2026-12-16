#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const tag = "refs/tags/governance-baselines-20261216";
const dir = "scripts/baselines";
const policy = "基线只能收紧，不能放宽。放宽属于规则变更，必须由用户本人批准。";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const errors = [];
let tightened = false;

// Compare unordered lists by identity and multiplicity. Never trade a removal for a new key.
function subset(before, now, field) {
  if (!Array.isArray(now)) throw Error(field);
  const left = new Set(before);
  for (const item of now) if (!left.delete(item)) errors.push(field + " 存在新增或重复条目");
  if (left.size) tightened = true;
}

function compare(before, now, field, required = false) {
  if (Array.isArray(before)) return subset(before, now, field);
  if (typeof before === "number") {
    if (!Number.isSafeInteger(now) || now < 0 || now > before) errors.push(field + " 超限或格式无效");
    else if (now < before) tightened = true;
    return;
  }
  if (!now || typeof now !== "object" || Array.isArray(now)) throw Error(field);
  for (const key of Object.keys(now)) {
    if (!Object.hasOwn(before, key)) errors.push(field + " 新增条目");
    else compare(before[key], now[key], field + "/" + key);
  }
  for (const key of Object.keys(before)) {
    if (Object.hasOwn(now, key)) continue;
    if (required) errors.push(field + " 缺少必要字段 " + key);
    else tightened = true;
  }
}

function tokens(rows) {
  const out = Object.create(null);
  for (const row of rows) {
    const { file, rule, match, count } = row;
    const key = JSON.stringify([file, rule, match]);
    if (Object.hasOwn(out, key) || Object.keys(row).length !== 4) throw Error("令牌键重复或格式无效");
    out[key] = count;
  }
  return out;
}

const sourceCounts = dir + "/source-counts.json";
const ignores = dir + "/ui-ignore-counts.json";

// Independent of the token scanner: weakening its skip accounting must not grant more skips.
function ignoreCounts(source) {
  return source.split(/\r?\n/).reduce((n, line) =>
    n + (line.match(/(?:\/\/|\/\*)\s*audit-token-ignore:\s*[^\s*]/g)?.length ?? 0), 0);
}

function checkIgnores(ref, registered) {
  // The original trusted tag predates this file. Derive its ceilings from THAT tree only.
  const before = registered ? JSON.parse(git("show", ref + ":" + ignores)) : {};
  if (!registered) {
    const paths = git("grep", "-zl", "-F", "audit-token-ignore:", ref, "--", "web/src").split("\0");
    for (const path of paths.filter(Boolean)) {
      const count = ignoreCounts(git("show", path));
      if (count) before[path.slice(ref.length + 1)] = count;
    }
  }
  const now = JSON.parse(readFileSync(resolve(root, ignores), "utf8"));
  // Keep zero entries. No missing files, extra switches, non-integer or negative caps.
  compare(before, now, ignores, true);
  if (errors.length) return;
  const paths = git("ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "web/src");
  for (const file of paths.split("\0").filter(f => /\.(?:[jt]sx?|css)$/i.test(f))) {
    let source;
    try {
      source = readFileSync(resolve(root, file), "utf8");
    } catch (error) {
      if (error.code === "ENOENT") continue; // deleted working file
      throw error;
    }
    const count = ignoreCounts(source);
    if (count > (now[file] ?? 0)) {
      errors.push(file + " 行内忽略 " + count + " 超过 " + (now[file] ?? 0) +
        "，请移除新增忽略。须用户批准后由用户本人更新基线");
    }
  }
}

function checkSourceCounts(ref, registered, text) {
  // Bootstrap from trusted blobs only. After review, the tag's JSON becomes authoritative.
  const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3.12");
  const trusted = registered ? git("show", ref + ":" + sourceCounts)
    : execFileSync(python, ["-B", "scripts/check_source.py", "--trusted-counts"],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const before = JSON.parse(trusted);
  const now = JSON.parse(text);
  const keys = ["spacing", "duplicates", "addresses"];
  if (!now || Object.keys(now).length !== keys.length) throw Error(sourceCounts);
  for (const key of keys) {
    if (!Object.hasOwn(before, key) || !Object.hasOwn(now, key)) throw Error(key);
    // A retired file must retain a zero entry. Never trade one file for another.
    compare(before[key], now[key], sourceCounts + "/" + key, true);
  }
}

function audit() {
  let ref;
  try {
    ref = git("rev-parse", "--verify", tag + "^{commit}").trim();
  } catch {
    throw Error("缺少可信标签 " + tag + "，请恢复经审核的标签。");
  }
  const original = git("ls-tree", "-r", "--name-only", "-z", ref, "--", "scripts", "web/scripts").split("\0");
  const isScript = file => /^(scripts\/(?:check[^/]*\.(?:mjs|py)|audit_ui_tokens\.mjs)|web\/scripts\/lint\.mjs)$/.test(file);
  const changed = new Set(git("diff", "--no-renames", "--name-only", "-z", ref, "--", "scripts", "web/scripts")
    .split("\0").filter(isScript));
  for (const name of readdirSync(resolve(root, "scripts"))) {
    const file = "scripts/" + name;
    if (isScript(file) && !original.includes(file)) changed.add(file);
  }
  if (changed.size) console.warn("⚠️ 检查脚本被修改，需用户审阅\n" + [...changed].sort().join("\n"));

  const expected = original.filter(file => file.startsWith(dir + "/"));
  const folder = resolve(root, dir);
  if (!lstatSync(folder).isDirectory() || !expected.length) throw Error("基线目录异常");
  const sourceRegistered = expected.includes(sourceCounts);
  if (!sourceRegistered) expected.push(sourceCounts);
  const registered = expected.includes(ignores);
  if (!registered) expected.push(ignores);
  for (const name of readdirSync(folder)) {
    if (!expected.includes(dir + "/" + name)) errors.push("未登记基线 " + name);
  }
  for (const file of expected) {
    try {
      const path = resolve(root, file);
      if (!lstatSync(path).isFile()) throw Error();
      if (file === sourceCounts) {
        checkSourceCounts(ref, sourceRegistered, readFileSync(path, "utf8"));
        continue;
      }
      if (file === ignores) {
        checkIgnores(ref, registered);
        continue;
      }
      const oldText = git("show", ref + ":" + file);
      const text = readFileSync(path, "utf8");
      if (text === oldText) continue;
      if (file.endsWith("/python-known-failures.txt")) {
        const names = value => value.split(/\r?\n/).filter(Boolean);
        subset(names(oldText), names(text), file);
      } else if (file.endsWith("/ui-tokens.json")) {
        compare(tokens(JSON.parse(oldText)), tokens(JSON.parse(text)), file);
      } else {
        compare(JSON.parse(oldText), JSON.parse(text), file, /\/(limits|docs-allowlist)\.json$/.test(file));
      }
    } catch {
      errors.push(file + " 无法读取或格式异常");
    }
  }
  if (!errors.length) {
    if (tightened) console.log("基线已收紧，可以把标签移到当前提交");
    console.log("基线文件", expected.length, "放宽 0，检查脚本差异", changed.size);
  }
}
try {
  audit();
} catch (error) {
  errors.push(error.message);
}
if (errors.length) {
  for (const message of new Set(errors)) console.error(message);
  console.error(policy);
  process.exitCode = 1;
}
