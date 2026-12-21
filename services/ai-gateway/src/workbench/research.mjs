/** Retired planning research. Only authenticated history and original files remain. */
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const digest = value => createHash("sha256").update(value).digest("hex");
export const isLegacyResearch = task => task?.research != null || task?.taskType === "planning_research";
export const retired = { code: "PLANNING_RESEARCH_RETIRED", error: "十二维自动研究已停用，历史记录只读" };

export function requireWritable(task) {
  if (isLegacyResearch(task)) throw new ResearchFailure(retired.code, retired.error, 410);
}

export function rejectResearchRequest(req, body, config) {
  if (Object.hasOwn(body, "research") || isLegacyResearch(body)) {
    trustedResearch(req, config);
    throw new ResearchFailure(retired.code, retired.error, 410);
  }
}

export class ResearchFailure extends Error {
  constructor(code, message, status = 503) { super(message); this.code = code; this.status = status; }
}
// The service proof stays in gateway memory, outside model subprocess environments
// and serialized configuration. It is unrelated to a WorkBuddy OAuth credential.
const services = new WeakMap();
export function bindResearchService(config, env = process.env) {
  const owner = env.WORKBUDDY_RESEARCH_OWNER ?? "";
  services.set(config, { key: env.WORKBUDDY_RESEARCH_KEY ?? "", owner });
  delete env.WORKBUDDY_RESEARCH_KEY; delete env.WORKBUDDY_RESEARCH_OWNER;
  delete env.WORKBUDDY_RESEARCH_AUTH_DIR;
}
export const researchOwner = config => services.get(config)?.owner;
export function trustedResearch(req, config) {
  const { key: expected = "", owner } = services.get(config) ?? {};
  const given = String(req.headers["x-research-integration"] ?? "");
  if (!expected || !owner || !timingSafeEqual(Buffer.from(digest(expected)), Buffer.from(digest(given))) ||
      req.headers["x-research-account"] !== owner)
    throw new ResearchFailure("RESEARCH_SERVICE_FORBIDDEN", "研究通道仅供已鉴权的平台服务调用", 403);
}

const resultDir = (config, task) => join(dirname(config.stateFile), "research", task.id, `v${task.research.version}`);

export function researchResult(config, task) {
  if (task.status !== "completed" || !task.research?.delivery || !nativeVerified(task))
    throw new ResearchFailure("RESEARCH_RESULT_NOT_READY", "研究尚未形成可交付的同版本 MD+JSON", 409);
  try {
    const dir = resultDir(config, task), md = readFileSync(join(dir, "research.md"), "utf8"), raw = readFileSync(join(dir, "research.json"), "utf8");
    if (digest(md) !== task.research.delivery.markdown.sha256 || digest(raw) !== task.research.delivery.json.sha256)
      throw new Error("integrity");
    return { ...researchView(task), markdown: md, jsonText: raw, json: JSON.parse(raw), snapshot: JSON.parse(raw),
      integrity: task.research.delivery };
  } catch { throw new ResearchFailure("RESEARCH_RESULT_INTEGRITY_FAILED", "原始成果缺失或完整性校验失败", 409); }
}

export function researchView(task) {
  const r = task.research;
  return { taskId: task.id, projectId: r.projectId, dimensionId: r.dimensionId, cycleId: r.cycleId,
    resultVersion: r.version, skillName: r.skillName, skillVersion: r.skillVersion,
    skillSha256: r.skillSha256, schemaVersion: r.schemaVersion,
    status: task.status === "completed" ? (r.delivery ? "succeeded" : "delivery_failed") : task.status,
    executor: { deviceId: r.deviceId, name: r.executor ?? "unverified", runtimeMode: task.runtimeMode ?? null },
    createdAt: task.createdAt, updatedAt: task.updatedAt, startedAt: task.startedAt, finishedAt: task.finishedAt,
    readonly: true, phase: r.localPull?.phase ?? null,
    nativeInvocationVerified: nativeVerified(task),
    failure: task.error ? { code: r.deliveryError || "RESEARCH_FAILED", message: String(task.error) } : null,
    resultAvailable: task.status === "completed" && Boolean(r.delivery) && nativeVerified(task) };
}

const nativeVerified = task => task.research?.localPull?.nativeVerified === true ||
  (task.research?.executor === "codex-local" && task.research?.nativeEvidence?.verified === true);
