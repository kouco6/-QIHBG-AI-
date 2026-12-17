#!/usr/bin/env node
// Run only the affected gates on a disposable local checkout. Never edit the caller's files.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const root = resolve(import.meta.dirname, "..");
const temp = mkdtempSync(join(tmpdir(), "qihbg-selftest-"));
const cwd = join(temp, "work");
const node = process.execPath;
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3.12");
const synthetic = ["fake", "test", "value"].join("-");
const gates = {
  source: [python, "-B", "scripts/check_source.py"],
  guard: [node, "scripts/check_baselines.mjs"],
  secrets: [python, "-B", "scripts/check_secrets.py"],
  tokens: [node, "scripts/audit_ui_tokens.mjs", "--changed", "web/src"],
  native: [node, "scripts/check_native.mjs"],
  docs: [node, "scripts/check_docs.mjs"],
  refs: [node, "scripts/check_doc_refs.mjs"],
  python: [python, "-B", "scripts/check_python.py"],
};
const rows = [];
const sourceEnv = { ...process.env, GIT_INDEX_FILE: join(temp, "source-index") };
function verify(label, gate, expected, ...markers) {
  const [program, ...args] = gates[gate];
  const env = gate === "source" ? sourceEnv : process.env;
  const result = spawnSync(program, args, { cwd, env, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  const output = result.stdout + "\n" + result.stderr;
  const ok = result.status === expected && markers.every(text => output.includes(text)) &&
    !output.includes(synthetic) && (gate !== "secrets" || expected === 0 || output.trim() === markers[0]);
  rows.push({ 场景: label, 预期: expected, 实际: result.status, 结果: ok ? "通过" : "失败" });
  if (!ok) {
    console.error(label, gate === "secrets" ? "凭据检查状态或脱敏不符合要求" : result.error?.message ?? output);
    process.exitCode = 1;
  }
}

function fixture(label, gate, file, content, marker, expected = 1) {
  const target = join(cwd, file);
  writeFileSync(target, content, { flag: "wx" });
  try {
    verify(label, gate, expected, marker, ...(gate === "python" || !expected ? [] : [file]));
  } finally {
    rmSync(target);
  }
}

try {
  // Use the trusted merged tree, so no old hardcoded credentials appear in the fixture.
  const tag = "governance-baselines-20261216";
  execFileSync("git", ["clone", "--quiet", "--local", "--shared", "--no-checkout", root, cwd]);
  execFileSync("git", ["checkout", "--quiet", "--detach", "refs/tags/" + tag], { cwd });
  if (spawnSync("git", ["rev-parse", "--verify", "refs/heads/governance/baseline"], { cwd }).status !== 0) {
    execFileSync("git", ["branch", "governance/baseline", "origin/governance/baseline"], { cwd });
  }
  for (const entry of ["check.mjs", "check.selftest.mjs", "check_baselines.mjs", "check_secrets.py",
      "check_source.py", "check_source_tokens.mjs", "check_addresses.py", "check_duplicates.py", "check_spacing.py",
      "audit_ui_tokens.mjs", "check_native.mjs", "check_docs.mjs", "check_doc_refs.mjs", "check_generated_docs.mjs", "check_python.py"]) {
    cpSync(join(root, "scripts", entry), join(cwd, "scripts", entry));
  }
  const generated = "scripts/check_generated_docs.mjs";
  const components = "docs/COMPONENTS.md";
  const index = "docs/INDEX.md";
  // Keep the tag's indexes with its sources until the generation tests below.
  for (const doc of [components, index]) {
    if (!existsSync(join(cwd, doc))) cpSync(join(root, doc), join(cwd, doc));
  }
  // The trusted tag may predate the generator. Only stage files inside this disposable clone.
  execFileSync("git", ["add", "--", generated, components, index], { cwd });
  const sourceFile = "scripts/baselines/source-counts.json";
  const ignoreFile = "scripts/baselines/ui-ignore-counts.json";
  for (const baseline of [sourceFile, ignoreFile]) {
    if (!existsSync(join(cwd, baseline))) cpSync(join(root, baseline), join(cwd, baseline));
  }
  // Only the source gate needs the tag's historical freeze scope. Keep every file for the index docs.
  const freezeSection = readFileSync(join(cwd, "AGENTS.md"), "utf8").split(/^## 冻结区\s*$/m)[1].split(/^## /m)[0];
  const frozen = [...freezeSection.matchAll(/^\s*- `(web\/src\/[^\n`]+)`$/gm)].map(m => m[1]);
  execFileSync("git", ["read-tree", "HEAD"], { cwd, env: sourceEnv });
  const retired = frozen.filter(path => !existsSync(join(root, path)));
  if (retired.length) execFileSync("git", ["update-index", "--force-remove", "--", ...retired], { cwd, env: sourceEnv });
  // Parsers only. No npm install, no link to the working node_modules or runtime data.
  const require = createRequire(join(root, "web/package.json"));
  const parser = resolve(require.resolve("@babel/parser"), "../..");
  const modules = join(cwd, "web/node_modules/@babel");
  mkdirSync(modules, { recursive: true });
  cpSync(parser, join(modules, "parser"), { recursive: true });

  cpSync(join(root, "web/node_modules/marked"), join(cwd, "web/node_modules/marked"), { recursive: true });

  const clean = phase => {
    for (const gate of Object.keys(gates)) verify(phase + " " + gate, gate, 0);
  };
  clean("干净");
  const file = "web/src/components/check-selftest.tsx";
  const sample = "scripts/probe-secret.py";
  fixture("凭据拦截且仅报位置", "secrets", sample, ["password", JSON.stringify(synthetic)].join(" = "), sample + ":1");

  function temporarily(path, change, run) {
    const target = join(cwd, path);
    const previous = readFileSync(target, "utf8");
    try {
      writeFileSync(target, change(previous));
      run();
    } finally {
      writeFileSync(target, previous);
    }
  }
  // Build fixtures against the tag's business sources, which may lag the working tree.
  // The default gate independently compares the real working files without writing.
  gates.generated = [node, generated];
  gates.regenerate = [node, generated, "--write"];
  verify("在可信源码副本生成索引", "regenerate", 0, "生成完成");
  verify("干净索引", "generated", 0, "同步通过", "冻结 " + frozen.length);
  for (const doc of [components, index]) {
    temporarily(doc, s => s + "额外内容\n",
      () => verify("手改 " + doc, "generated", 1, doc + ":", "内容不一致", "--write"));
    temporarily(doc, s => s + "\n[无效入口](../scripts/missing-generated-ref.mjs)\n",
      () => verify("引用检查覆盖 " + doc, "refs", 1, doc + ":", "missing-generated-ref.mjs"));
  }
  temporarily(index, s => s.replaceAll("\n", "\r\n"),
    () => verify("换行变化也须拦截", "generated", 1, index + ":1", "--write"));
  temporarily(index, s => s, () => {
    rmSync(join(cwd, index));
    verify("缺少索引", "generated", 1, index, "缺失", "--write");
  });
  const probe = "\nexport function GeneratedDocsProbe() {}\n";
  const mobile = "底层能力/交互组件/src/hooks/use-mobile.ts";
  temporarily(mobile, s => s + probe, () =>
    verify("前端导出变化", "generated", 1, index, "--write"));
  temporarily("底层能力/交互组件/src/ui/button.tsx", s => s + probe, () => {
    verify("共享组件导出变化及兼容层转出", "generated", 1, components, index, "--write");
    verify("重新生成两个索引", "regenerate", 0, "生成完成");
    verify("重新生成后同步", "generated", 0, "同步通过");
    verify("重新生成后引用有效", "refs", 0, "失效 0");
  });
  verify("还原源码后恢复索引", "regenerate", 0, "生成完成");
  delete gates.regenerate;

  // Only mutate the existing README in the disposable checkout.
  function docCase(label, content, expected, ...markers) {
    temporarily("README.md", s => content + "\n\n" + s,
      () => verify(label, "refs", expected, ...markers));
  }
  docCase("拟议路径也须存在", "将来使用 `scripts/missing-ref.mjs:12–20`", 1, "README.md:1", "scripts/missing-ref.mjs");
  docCase("链接行号不能掩盖缺件", "[入口](scripts/missing-link.py#L12-L20)", 1, "README.md:1", "scripts/missing-link.py");
  docCase("通配符必须命中文件", "`scripts/nothing-here-*.mjs`", 1, "scripts/nothing-here-*.mjs");
  docCase("目录不算文件", "`web/src/comp*nents`", 1, "web/src/comp*nents");
  docCase("通配符命中", "`scripts/check*.mjs` 和 [测试](tests/test_*.py)", 0);
  docCase("占位符", "`scripts/<名称>.py`、`scripts/{name}.mjs`、`docs/…/x.md`、`scripts/.../run.py`", 0);
  docCase("忽略的运行产物", "`web/dist/not-built.js` 和 [报告](artifacts/unbuilt/report.json)", 0);
  docCase("占位符不掩盖其他路径", "`scripts/<名称>.py` 和 `scripts/absent.py`", 1, "scripts/absent.py");
  docCase("现有行号引用", "`scripts/check.mjs:12–20` 和 [入口](scripts/run.py#L12-L20)", 0);
  docCase("Node 命令入口", "`node --test scripts/no-entry.mjs`", 1, "入口脚本", "scripts/no-entry.mjs");
  docCase("Python 命令入口", "```sh\npython3.12 -B scripts/no-entry.py\n```", 1, "README.md:2", "scripts/no-entry.py");
  docCase("npm 任务不存在", "`npm --prefix web run no-task`", 1, "web/package.json", "no-task");
  docCase("npm 项目不存在", "`npm --prefix absent-project run lint`", 1, "absent-project/package.json");
  temporarily("web/package.json", s => {
    const pkg = JSON.parse(s);
    pkg.scripts.probe = "node scripts/no-implementation.mjs";
    return JSON.stringify(pkg);
  }, () => docCase("npm 入口不存在", "`npm --prefix web run probe`", 1, "web/scripts/no-implementation.mjs"));

  const rejection = "基线只能收紧，不能放宽。放宽属于规则变更，必须由用户本人批准。";
  const limits = "scripts/baselines/limits.json";
  function changeBudget(label, name, mutate, tighten = false) {
    temporarily("scripts/baselines/" + name + ".json", text => {
      const data = JSON.parse(text);
      mutate(data);
      return JSON.stringify(data);
    }, () => verify(label, "guard", tighten ? 0 : 1, tighten ? "可以把标签移到当前提交" : rejection));
  }
  // Mutate tracked files only in the disposable checkout. An untracked probe is out of scope.
  const css = "web/src/components/work-overview.css";
  const appPath = "web/src/App.tsx";
  const config = "services/ai-gateway/src/config.mjs";
  temporarily(css, s => ".probe { padding: 137px; }\n" + s,
    () => verify("新增固定间距", "source", 1, css + ":1", "padding: 137px",
      "请使用共享间距规范；确有必要须用户批准后由用户本人更新基线"));
  temporarily(css, s => s.replace("gap: 18px", "gap: 0"),
    () => verify("减少固定间距", "source", 0, "spacing 减少 1"));
  temporarily(appPath, s => s + '\nconst probe = <div className="gap-[3rem]" style={{marginLeft:"137px"}}/>;\n',
    () => verify("未登记文件间距为零", "source", 1, appPath, "gap-[3rem]", "marginLeft: 137px"));
  temporarily("services/ai-gateway/public/layout.css", s => s + "\n.probe { padding: 137px; }\n",
    () => verify("网关样式不计间距", "source", 0));

  const duplicateBlock = Array.from({ length: 8 }, (_, n) =>
    "probe" + n + " = Math.max(probe" + n + ", 99) + 1;").join("\n");
  temporarily(appPath, s => s + "\n" + duplicateBlock, () =>
    temporarily(mobile, s => s + "\n" + duplicateBlock.replaceAll(" = ", "  = /* probe */ "),
      () => verify("新增跨文件重复", "source", 1, appPath + ":", mobile + ":", "↔", "[重复代码]")));
  temporarily("底层能力/交互组件/src/ui/native-retained-dialog.tsx", s => s.replaceAll("previous", "probePrevious"),
    () => verify("减少重复片段", "source", 0, "duplicates 减少 2"));
  temporarily(appPath, s => s + "\n" + duplicateBlock + "\n" + duplicateBlock,
    () => verify("同文件重复计一次", "source", 1, appPath + ":", "↔", "[重复代码]"));

  temporarily(appPath, s => 'const probe = "https://example.invalid/path";\n' + s,
    () => verify("新增固定网址", "source", 1, appPath + ":1", "[写死地址] 网址"));
  temporarily(config, s => s.replace(/https:\/\/ark\.cn-beijing\.volces\.com\/api\/v3/, "/api/relative"),
    () => verify("减少固定网址", "source", 0, "addresses 减少 1"));
  temporarily(appPath, s => s + '\nconst probe = { host: "probe.example.invalid", port: 54321 };',
    () => verify("主机和端口", "source", 1, "[写死地址] 主机", "[写死地址] 端口"));
  temporarily(appPath, s => s + '\nconst probe = ["/api/probe", "/platform/probe"]; // https://example.invalid\n',
    () => verify("相对路径与注释放行", "source", 0));

  for (const [key, label, path] of [["spacing", "间距", css], ["duplicates", "重复", mobile], ["addresses", "地址", config]]) {
    changeBudget("调高" + label + "基线", "source-counts", data => data[key][path]++);
    changeBudget("删除" + label + "条目", "source-counts", data => { delete data[key][path]; });
    changeBudget("删除" + label + "基线", "source-counts", data => { delete data[key]; });
  }
  changeBudget("增加关闭字段", "source-counts", data => { data.enabled = false; });
  changeBudget("负数上限", "source-counts", data => { data.addresses[config] = -1; });
  changeBudget("小数上限", "source-counts", data => { data.duplicates[mobile] = 0.5; });
  changeBudget("收紧间距上限", "source-counts", data => data.spacing[css]--, true);
  const sourcePath = join(cwd, sourceFile);
  const savedCounts = readFileSync(sourcePath);
  try {
    rmSync(sourcePath);
    verify("删除三类共用基线", "guard", 1, sourceFile, rejection);
  } finally {
    writeFileSync(sourcePath, savedCounts);
  }
  const login = "web/src/components/login-page.tsx";
  const notice = "须用户批准后由用户本人更新基线";
  const marker = "audit-token-ignore:";
  const skip = "// " + marker + " probe";
  const block = "/* " + marker + " probe */";
  fixture("新文件行内忽略", "tokens", file, 'const c = "#c0ffee"; ' + skip, notice);
  temporarily(login, s => s + "\n" + block, () => {
    verify("存量文件新增忽略", "tokens", 1, login, notice);
    temporarily("scripts/audit_ui_tokens.mjs", () => "process.exit(0);\n",
      () => verify("令牌扫描失效仍拦截超额", "guard", 1, login, notice));
  });
  temporarily(login, s => s.replace(/^.*audit-token-ignore:.*$/m, ""), () => {
    verify("减少一条忽略", "tokens", 0, login, "inline-ignore", "减少 1");
    verify("减少后基线检查", "guard", 0);
    fixture("总数相等禁止跨文件挪用", "tokens", file, skip, notice);
    temporarily(login, s => s + "\n" + block + block,
      () => verify("同行两条分别计数", "tokens", 1, login, notice));
  });
  temporarily("web/src/index.css", s => s + "\n" + block,
    () => verify("豁免文件不得新增忽略", "tokens", 1, "web/src/index.css", notice));
  changeBudget("调高忽略上限", "ui-ignore-counts", data => data[login]++);
  changeBudget("删除忽略条目", "ui-ignore-counts", data => { delete data[login]; });
  changeBudget("关闭忽略校验", "ui-ignore-counts", data => { data.enabled = false; });
  changeBudget("忽略条目非整数", "ui-ignore-counts", data => { data[login] = "2"; });
  const ignorePath = join(cwd, ignoreFile);
  const saved = readFileSync(ignorePath);
  try {
    rmSync(ignorePath);
    verify("删除忽略基线", "guard", 1, ignoreFile, rejection);
  } finally {
    writeFileSync(ignorePath, saved);
  }

  const incButton = data => data["web/src/App.tsx"].counts.button++;
  changeBudget("调高原生控件", "native-controls", incButton);
  changeBudget("新增文档白名单", "docs-allowlist", data => data.files.push("new.md"));
  changeBudget("等量替换白名单", "docs-allowlist", data => { data.files[0] = "new.md"; });
  changeBudget("提高放行上限", "limits", data => data.checkAllow++);
  changeBudget("提高 lint 上限", "limits", data => data.bits++);
  changeBudget("提高豁免上限", "ui-exempt-counts", data => data["web/src/index.css"]++);
  changeBudget("提高令牌配额", "ui-tokens", data => data[0].count++);
  changeBudget("基线收紧", "limits", data => data.gatewayPublic--, true);
  temporarily("scripts/baselines/python-known-failures.txt", s => s + "test_probe.Example.test_new\n",
    () => verify("增加失败名单", "guard", 1, rejection));
  temporarily("scripts/check_docs.mjs", s => s + "\n// probe\n",
    () => verify("检查脚本修改仅警告", "guard", 0, "检查脚本被修改，需用户审阅", "scripts/check_docs.mjs"));
  temporarily("web/src/index.css", s => s + "\n.probe { color: #c0ffee; }\n",
    () => verify("豁免文件超额", "tokens", 1, "web/src/index.css", "豁免文件总数"));

  fixture("硬编码颜色", "tokens", file, 'const c = "#c0ffee";', "no-hardcoded-hex");
  fixture("任意值", "tokens", file, 'const el = <div className="w-[137px]" />;', "no-tailwind-arbitrary-value");
  fixture("原生按钮", "native", file, 'const el = <button />;', "native-button");
  fixture("确认框", "native", file, 'window.confirm("test");', "native-confirm");
  fixture("额外文档", "docs", "check-selftest.md", "test", "须经用户同意并登记到白名单");
  fixture("过程文件", "docs", "docs/核对数据.tmp", "test", "新增临时或过程文件");
  // Use a name in the smoke selection so the test exercises real discovery without running HTTP tests.
  fixture("新增 Python 断言失败", "python", "tests/test_governance_probe.py",
    "import unittest\nclass SourcePublicationTests(unittest.TestCase):\n    def test_new(self): self.fail('probe')\n",
    "test_governance_probe.SourcePublicationTests.test_new [Python 新失败]");
  const allowed = "// check-allow: native-button 测试兼容\nconst el = <button />;";
  temporarily("web/src/components/JellyRadio.tsx", s => s + "\n" + allowed,
    () => verify("零放行上限", "native", 1, "超过上限 0"));
  temporarily(limits, s => JSON.stringify({ ...JSON.parse(s), checkAllow: 1 }),
    () => fixture("单次放行计数", "native", file, allowed, "注释放行 1", 0));
  fixture("无原因例外", "native", file, "// check-allow: native-button\nconst el = <button />;", "有效类型和原因");
  fixture("不能批量放行", "native", file, "// check-allow: native-button 测试兼容\nconst el = <><button /><button /></>;", "native-button");

  const knownFile = join(cwd, "scripts/baselines/python-known-failures.txt");
  const known = readFileSync(knownFile, "utf8");
  try {
    writeFileSync(knownFile, known + "\ntest_probe.SourcePublicationTests.test_recovered\n");
    fixture("已知失败转通过", "python", "tests/test_probe.py",
      "import unittest\nclass SourcePublicationTests(unittest.TestCase):\n    def test_recovered(self): pass\n",
      "test_probe.SourcePublicationTests.test_recovered 已通过", 0);
  } finally {
    writeFileSync(knownFile, known);
  }

  const shell = join(cwd, "web/src/App.tsx");
  const app = readFileSync(shell, "utf8");
  try {
    writeFileSync(shell, "const probe = <button />;\n" + app);
    verify("存量文件新增按钮", "native", 1, "web/src/App.tsx:1", "native-button");
  } finally {
    writeFileSync(shell, app);
  }

  const originalFile = "web/src/components/JellyRadio.tsx";
  const target = join(cwd, originalFile);
  const original = readFileSync(target, "utf8");
  const tokens = join(cwd, "scripts/baselines/ui-tokens.json");
  const budget = readFileSync(tokens, "utf8");
  try {
    writeFileSync(target, "\n" + original);
    verify("只移动行号", "tokens", 0);
    writeFileSync(target, original + '\nconst duplicate = "#f5f5f5";');
    verify("同值超额", "tokens", 1, originalFile, "no-hardcoded-hex");
    const expanded = JSON.parse(budget);
    expanded.find(row => row.file === originalFile && row.match === "#f5f5f5").count++;
    writeFileSync(tokens, JSON.stringify(expanded));
    verify("改动文件抬高配额", "tokens", 1, originalFile, "no-hardcoded-hex");
  } finally {
    writeFileSync(tokens, budget);
    writeFileSync(target, original);
  }
  clean("恢复后");
  // The old trusted tree predates shared UI cleanup. Run the expanded gate only
  // after all tag-based checks, against the current shared sources in the clone.
  const shared = "底层能力/交互组件/src/ui";
  rmSync(join(cwd, shared), { recursive: true });
  cpSync(join(root, shared), join(cwd, shared), { recursive: true });
  gates.tokens.push(shared);
  verify("共享组件干净", "tokens", 0, "新增违规 0");
  const sharedProbe = shared + "/check-selftest.tsx";
  fixture("共享组件硬编码颜色", "tokens", sharedProbe, 'const color = "#c0ffee";', "no-hardcoded-hex");
  fixture("共享组件任意值", "tokens", sharedProbe, 'const el = <div className="w-[137px]" />;', "no-tailwind-arbitrary-value");
  console.table(rows);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
