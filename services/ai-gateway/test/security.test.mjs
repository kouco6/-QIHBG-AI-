import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { AccountsService } from "../src/workbench/accounts/service.mjs";
import { createAccountsApi } from "../src/workbench/accounts/api.mjs";

const random = () => randomBytes(32).toString("base64url");
function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), "gateway-security-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// Exercise the real entrypoint without opening a socket, starting a CLI or contacting a service.
function boot(root, overrides = {}) {
  const code = `
    import { Server } from "node:http";
    Server.prototype.listen = function(port, host, ready) {
      ready();
      console.log("bind=" + host + ":" + port);
      if (process.env.WORKBUDDY_INITIAL_ADMIN_PASSWORD !== undefined) process.exitCode = 2;
      return this;
    };
    await import("${new URL("../src/server.mjs", import.meta.url).href}");
    process.exit(process.exitCode ?? 0);
  `;
  const env = {
    HOME: root, USERPROFILE: root, PATH: root, TMPDIR: root,
    WORKBUDDY_GATEWAY_TOKEN: random(), WORKBUDDY_CONFIG_FILE: join(root, "gateway.config.json"),
    WORKBUDDY_ALLOWED_ROOTS: root, WORKBUDDY_RUNNER_MODE: "exec", ...overrides,
  };
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", code],
    { cwd: root, env, encoding: "utf8", timeout: 12000 });
  assert.equal(child.status, 0, "isolated gateway bootstrap failed");
  const output = child.stdout + child.stderr;
  const delivery = join(root, "state", "secrets.bootstrap");
  const password = overrides.WORKBUDDY_INITIAL_ADMIN_PASSWORD ??
    (existsSync(delivery) ? readFileSync(delivery, "utf8") : null);
  const logs = readdirSync(root, { recursive: true }).filter(name => /\.log($|\.)/.test(name))
    .map(name => readFileSync(join(root, name), "utf8"));
  for (const value of [password, env.WORKBUDDY_GATEWAY_TOKEN].filter(Boolean)) {
    assert.ok([output, ...logs].every(log => !log.includes(value)), "credential leaked");
  }
  return { password, delivery, output };
}

function accounts(t, root) {
  const service = new AccountsService({ stateDir: join(root, "state") });
  service.boot();
  t.after(() => service.shutdown());
  return service;
}

async function post(service, path, body, platformManaged = false) {
  const api = createAccountsApi({ service, platformManaged, authorized: () => false });
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: "POST", headers: {} });
  const res = {
    writeHead(status, headers) { this.status = status; this.cookie = !!headers["set-cookie"]; },
    end(raw) { this.code = JSON.parse(raw).code; },
  };
  await api.handle(req, res, "/api/auth/" + path);
  return res;
}

test("fresh standalone stores use different private credentials and loopback, without logging secrets", t => {
  const a = boot(sandbox(t)), b = boot(sandbox(t));
  assert.ok(a.password?.length >= 40 && b.password?.length >= 40 && a.password !== b.password);
  assert.ok(a.output.includes("bind=127.0.0.1:4317"));
  if (process.platform !== "win32") assert.equal(statSync(a.delivery).mode & 0o777, 0o600);
});

test("first login cannot issue a session until a one-time password change, even after restart", async t => {
  const root = sandbox(t);
  const { password, delivery } = boot(root);
  boot(root, { WORKBUDDY_INITIAL_ADMIN_PASSWORD: random() });
  const service = accounts(t, root);
  const body = { username: "admin", password };
  const pending = await post(service, "login", body);
  assert.equal(pending.status, 403);
  assert.equal(pending.code, "PASSWORD_CHANGE_REQUIRED");
  assert.equal(pending.cookie, false);
  assert.throws(() => service.createSession(service.listAccounts()[0].id));
  assert.equal(service.db.prepare("SELECT count(*) AS n FROM sessions").get().n, 0);
  const newPassword = random();
  for (const invalid of [password, newPassword.slice(0, 6)]) {
    assert.equal((await post(service, "change-password", { ...body, newPassword: invalid })).status, 400);
  }
  assert.equal((await post(service, "change-password", { ...body, password: random(), newPassword })).status, 401);
  assert.equal((await post(service, "change-password", { ...body, newPassword })).status, 200);
  assert.ok(!existsSync(delivery));
  assert.equal((await post(service, "login", body)).status, 401);
  assert.equal((await post(service, "change-password", { ...body, newPassword })).status, 401);
  const ready = await post(service, "login", { ...body, password: newPassword });
  assert.ok(ready.status === 200 && ready.cookie);
  assert.equal(service.ensureAdmin(random()), null);
  assert.equal(service.verifyLogin("admin", newPassword).mustChangePassword, false);
});

test("explicit startup secret is honored once without writing a secret file or log", async t => {
  const root = sandbox(t);
  const password = random();
  const result = boot(root, { WORKBUDDY_INITIAL_ADMIN_PASSWORD: password, WORKBUDDY_HOST: "0.0.0.0" });
  assert.ok(result.output.includes("bind=0.0.0.0:4317"));
  assert.ok(!existsSync(result.delivery));
  const service = accounts(t, root);
  assert.equal((await post(service, "login", { username: "admin", password })).status, 403);
});

test("invalid bootstrap inputs fail closed and never overwrite a stale delivery file", t => {
  const root = sandbox(t);
  const service = accounts(t, root);
  for (const input of ["", random().slice(0, 8), " ".repeat(24)]) {
    assert.throws(() => service.ensureAdmin(input));
  }
  const file = join(root, "state", "secrets.bootstrap");
  const marker = random();
  writeFileSync(file, marker, { mode: 0o600 });
  assert.throws(() => service.ensureAdmin());
  assert.ok(readFileSync(file, "utf8") === marker);
  assert.equal(service.listAccounts().length, 0);
});

test("legacy stores migrate without resetting an existing password", t => {
  const root = sandbox(t);
  const service = accounts(t, root);
  const password = random();
  service.createAccount({ username: "admin", name: "管理员", role: "admin", password });
  service.db.exec("ALTER TABLE accounts DROP COLUMN must_change_password");
  service.shutdown();
  service.boot();
  assert.equal(service.ensureAdmin(random()), null);
  assert.equal(service.verifyLogin("admin", password).mustChangePassword, false);
});

test("managed mode skips bootstrap and rejects standalone credential endpoints", async t => {
  const root = sandbox(t);
  const result = boot(root, { WORKBUDDY_PLATFORM_MANAGED: "1", WORKBUDDY_INITIAL_ADMIN_PASSWORD: random() });
  assert.ok(!existsSync(result.delivery));
  const service = accounts(t, root);
  assert.equal(service.listAccounts().length, 0);
  for (const path of ["login", "change-password"]) assert.equal((await post(service, path, {}, true)).status, 409);
});

test("runner status never prints a token prefix", t => {
  const root = sandbox(t);
  const token = random();
  writeFileSync(join(root, ".workbuddy-runner.json"), JSON.stringify({ server: "http://localhost", token }));
  const child = spawnSync(process.execPath, ["runner-agent.mjs", "status"], {
    cwd: new URL("../", import.meta.url), env: { HOME: root, USERPROFILE: root }, encoding: "utf8",
  });
  assert.equal(child.status, 0);
  assert.ok(child.stdout.includes("已配置"));
  assert.ok(!(child.stdout + child.stderr).includes(token.slice(0, 8)));
});
