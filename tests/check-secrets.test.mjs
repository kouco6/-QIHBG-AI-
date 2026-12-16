import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const scanner = fileURLToPath(new URL("../scripts/check_secrets.py", import.meta.url));
function scan(path) {
  const result = spawnSync(process.platform === "win32" ? "python" : "python3.12", ["-B", path], { encoding: "utf8" });
  assert.ok(!result.error && !result.stderr);
  return result;
}

test("source tree has no fixed credential findings", () => {
  const result = scan(scanner);
  assert.equal(result.status, 0, result.stdout);
});

test("scanner emits only locations and fails on synthetic secrets", t => {
  const root = mkdtempSync(join(tmpdir(), "scan-security-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["scripts", "data", "web/src/data"]) mkdirSync(join(root, dir), { recursive: true });
  const copy = join(root, "scripts/check_secrets.py");
  copyFileSync(scanner, copy);
  const value = randomBytes(32).toString("hex");
  writeFileSync(join(root, "entry.py"), [
    `DEFAULT_PASSWORD = "${value.slice(0, 3)}"`,
    `key = os.getenv("APP_SECRET_KEY", "${value}")`,
  ].join("\n"));
  writeFileSync(join(root, "web/src/data/sample.mjs"), `const user = {password: "${value}"};\n// sk-${value}\n`);
  writeFileSync(join(root, ".env.example"), "CLIENT_SECRET=" + value);
  writeFileSync(join(root, "data/private.py"), "API_KEY=" + JSON.stringify(value));
  const result = scan(copy);
  assert.equal(result.status, 1);
  const expected = [".env.example:1", "entry.py:1", "entry.py:2", "web/src/data/sample.mjs:1", "web/src/data/sample.mjs:2"];
  assert.ok(result.stdout.trim().split(/\r?\n/).join(",") === expected.join(","), "unexpected scanner output");
});
