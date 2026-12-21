import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { TaskManager } from "../src/task-manager.mjs";
import { computeStats } from "../src/workbench/stats.mjs";
import { TaskStore } from "../src/store.mjs";
import { AccountsService } from "../src/workbench/accounts/service.mjs";
import { CollabService } from "../src/workbench/collab/service.mjs";

test("retired jobs never occupy a runner or receive remote updates", async () => {
  const calls = [];
  const manager = new TaskManager({ concurrency: 1, timeoutMs: 500, runner: async task => {
    calls.push(task.id);
    return { finalResponse: "ok" };
  } });
  manager.restore(["running", "queued", "draft"].map(status => ({
    id: status, status, ownerAccountId: "one", runner: "remote", taskType: "planning_research"
  })));
  assert.equal(manager.claimRemote("one"), null);
  assert.equal(manager.metrics().total, 0);
  assert.equal(manager.list().length, 3);
  assert.equal(manager.remoteProgress("running", "late"), false);
  assert.equal(manager.finishRemote("running", {ok:true}), null);
  assert.throws(() => manager.dispatch("draft"), {status:410});
  const ordinary = manager.create({ prompt:"通用调研", domain:"research", taskType:"research-brief" }, null, {draft:true});
  manager.dispatch(ordinary.task.id);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [ordinary.task.id]);
  assert.equal(manager.get(ordinary.task.id).status, "completed");
  assert.equal(manager.metrics().byStatus.completed, 1);
});

test("retired snapshots add no live workload and keep completed history", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  const rows = ["running", "queued", "waiting_approval"].map(status => ({
    id:status, status, agent:"normal", createdAt:"2026-12-01T10:00:00Z"
  }));
  const completed = { ...rows[0], status:"completed", readonly:true, id:"done" };
  const historical = rows.map(row => ({ ...row, id:"old-"+row.id, readonly:true }));
  const baseline = computeStats([...rows, completed], {now});
  assert.equal(baseline.totals.completed, 1);
  assert.equal(baseline.backlog.count, 2);
  assert.equal(baseline.agents[0].running, 3);
  const mixed = computeStats([...rows, completed, ...historical], {now});
  assert.deepEqual(mixed, baseline);
});

// Run the real server handler in an isolated child without binding a port or starting a model.
async function exercise(serverUrl) {
  const { Server } = await import("node:http");
  const { Readable } = await import("node:stream");
  const { default: check } = await import("node:assert/strict");
  const { WORKBUDDY_RESEARCH_KEY: key, WORKBUDDY_GATEWAY_TOKEN: admin, MEMBER, OTHER, FILE_ID } = process.env;
  let handle;
  Server.prototype.listen = function () { handle = this.listeners("request")[0]; return this; };
  await import(serverUrl);
  check.equal(process.env.WORKBUDDY_RESEARCH_KEY, undefined);
  async function request(method, url, expected, payload = {}, token = admin, owner = "one") {
    const headers = {authorization: "Bearer " + token, "content-type":"application/json",
      "x-research-integration":key, "x-research-account":owner};
    if (token === process.env.SESSION || token === process.env.OWNER_SESSION) {
      delete headers.authorization;
      headers.cookie = "wb_session=" + token;
    }
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(payload))]), {method,url,headers});
    const res = {writeHead(status) {this.status=status;},end(body) {this.body=body;}};
    await handle(req, res);
    check.equal(res.status, expected, method + " " + url + " returned " + res.status);
    return Buffer.isBuffer(res.body) ? res.body.toString() : JSON.parse(res.body);
  }
  for (const path of ["/v1/tasks", "/api/tasks"]) {
    await request("POST", path, 410, {taskType:"planning_research",prompt:"old"});
    await request("POST", path, 410, {research:{dimensionId:"DIM-03"}});
    await request("POST", path, 403, {research:{}}, admin, "other");
  }
  await request("POST", "/api/tasks/past/rerun", 410);
  await request("GET", "/api/research/runtime", 410);
  await request("POST", "/api/research/workbuddy/authorization", 410);
  await request("GET", "/api/collab/research/pending", 410, {}, MEMBER);
  const statusUrl = "/api/collab/research/tasks/past/status";
  check.equal((await request("GET", statusUrl, 200, {}, MEMBER)).readonly, true);
  await request("GET", statusUrl, 404, {}, OTHER);
  await request("GET", statusUrl, 401);
  for (const action of ["claim","heartbeat","status","files/md","files/json","complete"]) {
    await request("POST", "/api/collab/research/tasks/past/" + action, 410, {}, MEMBER);
  }
  await request("POST", "/api/collab/push?task=%20past%20", 410, {text:"late"}, MEMBER);
  await request("DELETE", "/api/collab/pushes/" + FILE_ID, 410);
  await request("GET", "/api/collab/files/" + FILE_ID, 403, {}, OTHER);
  check.equal(await request("GET", "/api/collab/files/" + FILE_ID, 200, {}, MEMBER), "original");
  const { PROJECT, SESSION, OWNER_SESSION, REVOKED, OWNED_FILE, PRIVATE_FILE, OPEN_FILE } = process.env;
  const get = (path, token, expected = 200) => request("GET", path, expected, {}, token);
  for (const token of [admin, MEMBER, OTHER, SESSION]) {
    const targets = await get("/api/collab/tasks", token);
    check.deepEqual(targets.items.map(t => t.id), ["ordinary"], "push candidates");
  }
  for (const token of [OTHER, SESSION]) {
    for (const id of [OWNED_FILE, PRIVATE_FILE]) await get("/api/collab/files/"+id, token, 403);
    for (const id of ["past","waiting","unowned"]) await get("/api/collab/tasks/"+id+"/pushes", token, 403);
    check.equal(await get("/api/collab/files/"+OPEN_FILE, token), "shared");
    const overview = await get("/api/collab/overview?limit=1", token);
    check.deepEqual(overview.items.map(p => p.taskId), ["ordinary"], "visible push");
    check.deepEqual(overview.tasks.map(t => t.taskId), ["ordinary"], "overview totals");
    check.equal(overview.totals.all, 1);
    check.equal(overview.projects.find(p => p.id === PROJECT).pushCount, 1);
  }
  await get("/api/collab/files/"+OWNED_FILE, "", 401);
  await get("/api/collab/files/"+OWNED_FILE, REVOKED, 401);
  check.equal(await get("/api/collab/files/"+OWNED_FILE, OWNER_SESSION), "owned");
  check.equal((await get("/v1/tasks", OWNER_SESSION)).data.find(t=>t.id==="waiting").status, "queued");
  await get("/api/collab/files/"+PRIVATE_FILE, OWNER_SESSION, 403);
  check.equal(await get("/api/collab/files/"+OWNED_FILE, MEMBER), "owned");
  await get("/api/collab/files/"+PRIVATE_FILE, MEMBER, 403);
  check.equal(await get("/api/collab/files/"+PRIVATE_FILE, admin), "private");
  check.equal((await get("/api/collab/tasks/past/pushes", MEMBER)).items.length, 1);
  check.equal((await get("/api/collab/tasks/waiting/pushes", MEMBER)).items[0].body, "owned");
  const project = await get("/api/collab/projects/"+PROJECT, SESSION);
  check.deepEqual(project.pushes.map(p => p.taskId), ["ordinary"], "project body");
  check.equal((await get("/api/collab/projects/"+PROJECT, admin)).pushes.length, 3);
  check.deepEqual((await get("/api/tasks?projectId="+PROJECT, SESSION)).items.map(t=>t.id), ["ordinary"]);
  check.equal((await get("/v1/tasks", SESSION)).data.some(t=>t.readonly), false);
  // 旧网关可能回填了本地账号，不能靠它覆盖原研究归属。
  const ownerTasks = (await get("/v1/tasks", OWNER_SESSION)).data;
  check.deepEqual(ownerTasks.filter(t => t.readonly).map(t => t.id), ["waiting"], "history scope");
  check.deepEqual((await get("/api/tasks", OWNER_SESSION)).items.map(t => t.id), ["waiting"], "task scope");
  check.deepEqual((await get("/api/bootstrap", OWNER_SESSION)).tasks.map(t => t.id), ["waiting"], "bootstrap scope");
  for (const id of ["conflict","memberonly"]) {
    await get("/api/tasks/"+id, OWNER_SESSION, 404);
    await get("/v1/tasks/"+id+"/events.json", OWNER_SESSION, 404);
    await get("/api/tasks/"+id+"/artifacts", OWNER_SESSION, 404);
    await get("/api/collab/tasks/"+id+"/pushes", OWNER_SESSION, 403);
  }
  check.equal((await get("/api/stats", OWNER_SESSION)).totals.completed, 0);
  const preview = "/api/artifacts/conflict/content/doc";
  for (const suffix of ["","?raw=1"]) {
    await get(preview+suffix, OWNER_SESSION, 404);
    await get(preview+suffix, SESSION, 404);
  }
  check.equal((await get(preview, admin)).content, "# 历史原件");
  check.equal(await get(preview+"?raw=1", admin), "# 历史原件");
  const dashboard = await get("/api/stats", admin);
  check.equal(dashboard.running + dashboard.totals.running + dashboard.totals.queued + dashboard.backlog.count, 0);
  await request("POST", "/api/runner/heartbeat", 200, {}, MEMBER);
  await request("POST", "/api/runner/finish", 404, {}, MEMBER);
  for (const action of ["heartbeat","finish"]) {
    await request("POST", "/api/runner/" + action, 410, {taskId:"waiting"}, MEMBER);
    await request("POST", "/api/runner/" + action, 404, {taskId:"waiting"}, OTHER);
  }
  const results = "/api/research/results/past?projectId=p";
  await request("GET", results, 403, {}, admin, "other");
  await request("GET", results+"2", 404);
  const archived = await request("GET", results, 200);
  check.equal(archived.readonly, true);
  check.equal(archived.markdown, "# 历史原件");
  check.equal(archived.jsonText, '{ "rows": [] }');
  check.equal((await request("GET", "/api/research/tasks?projectId=p", 200)).items.length, 1);
  check.equal((await request("GET", "/v1/meta", 200)).queue, 0);
}

test("gateway retires both entrypoints, preserves scoped history and original attachments", t => {
  const root = mkdtempSync(join(tmpdir(),"gateway-retired-"));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const stateDir = join(root,"state");
  const dir = join(stateDir,"research","past","v1");
  mkdirSync(dir,{recursive:true});
  const accounts = new AccountsService({stateDir});
  accounts.boot();
  const collab = new CollabService({stateDir,accounts});
  collab.boot();
  const account = username => accounts.issuePushToken(accounts.createAccount({
    username, name:username, password:randomUUID(), role:username==="owner"?"admin":"other"
  }).id);
  account("owner");
  const previous = account("member"), other = account("other");
  const member = accounts.issuePushToken(previous.id);
  const ownerSession = accounts.createSession(member.id);
  const push = collab.ingest({token:member.token,taskId:"past",
    file:{data:Buffer.from("original"),name:"item.txt",mime:"text/plain"}});
  const session = accounts.createSession(other.id);
  const projectId = collab.createProject({name:"shared",creator:other}).id;
  const attach = (taskId, body) => collab.ingest({token:member.token,taskId,projectId,body,
    file:{data:Buffer.from(body),name:body+".txt",mime:"text/plain"}}).id;
  const openFile = attach("ordinary","shared");
  const ownedFile = attach("waiting","owned");
  const privateFile = attach("unowned","private");
  collab.shutdown();
  accounts.shutdown();
  function original(name, text) {
    writeFileSync(join(dir,"research."+name),text);
    return {sha256:createHash("sha256").update(text).digest("hex")};
  }
  const file = join(stateDir,"tasks.jsonl");
  const store = new TaskStore({file});
  store.append({id:"past",status:"completed",research:{ownerId:"one",projectId:"p",version:1,
    transport:"local-pull",memberId:member.id,localPull:{nativeVerified:true},
    delivery:{markdown:original("md","# 历史原件"),json:original("json",'{ "rows": [] }')}}});
  const createdAt = new Date().toISOString();
  store.append({id:"ordinary",status:"completed",projectId,createdAt,taskType:"research-brief"});
  store.append({id:"unowned",status:"running",projectId,createdAt,research:{ownerId:"one",executor:"codex-local"}});
  store.append({id:"waiting",status:"queued",projectId,createdAt,runner:"remote",ownerAccountId:member.id,taskType:"planning_research"});
  const assigned = {createdAt, status:"completed", ownerAccountId:member.id};
  store.append({...assigned, id:"conflict", research:{ownerId:"another",executor:"codex-local"},
    artifacts:[{id:"doc",name:"doc.md",path:join(dir,"research.md")}]});
  store.append({...assigned, id:"memberonly",
    research:{ownerId:"one",transport:"local-pull",memberId:member.id}});
  const before = readFileSync(file);
  const server = new URL("../src/server.mjs",import.meta.url).href;
  const code = '('+exercise.toString()+')('+JSON.stringify(server)+').then(()=>process.exit(0),e=>{console.error(e.message);process.exit(1)})';
  const child = spawnSync(process.execPath,["--input-type=module","-e",code],{
    cwd:root, encoding:"utf8",timeout:12000,env:{HOME:root,USERPROFILE:root,PATH:root,TMPDIR:root,
      WORKBUDDY_GATEWAY_TOKEN:randomUUID(),WORKBUDDY_CONFIG_FILE:join(root,"gateway.config.json"),
      WORKBUDDY_ALLOWED_ROOTS:root,WORKBUDDY_RUNNER_MODE:"exec",WORKBUDDY_RESEARCH_KEY:randomUUID(),
      OWNER_SESSION:ownerSession,REVOKED:previous.token,
      PROJECT:projectId,SESSION:session,OWNED_FILE:ownedFile,PRIVATE_FILE:privateFile,OPEN_FILE:openFile,
      WORKBUDDY_RESEARCH_OWNER:"one",MEMBER:member.token,OTHER:other.token,FILE_ID:push.id}
  });
  assert.equal(child.status,0,child.stderr.match(/(?:GET|POST|DELETE) [^\n]+ returned \d+|push candidates|visible push|overview totals|project body|history scope|task scope|bootstrap scope/)?.[0] ?? "isolated handler failed");
  assert.deepEqual(readFileSync(file),before);
});
