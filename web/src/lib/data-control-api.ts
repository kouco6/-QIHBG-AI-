import {
  platformApi,
  PlatformApiError,
  type PlatformAccount,
} from "./platform-api"
import {
  createInitialDemoEvents,
  createInitialDemoExecutions,
  createInitialDemoOutputs,
  createInitialDemoReviews,
  createInitialDemoTasks,
  createInitialDemoTrash,
  DEMO_OWNERS,
} from "./data-control-demo-data"
import type {
  DataControlActionType,
  DataControlAuditEvent,
  DataControlBusinessKind,
  DataControlCapabilityGap,
  DataControlCategory,
  DataControlExecutionRecord,
  DataControlMode,
  DataControlOutputRecord,
  DataControlOwnerRef,
  DataControlPreflightResult,
  DataControlReviewDisposition,
  DataControlReviewRecord,
  DataControlReviewStatus,
  DataControlSnapshot,
  DataControlTaskRecord,
  DataControlTrashRecord,
} from "./data-control-types"

/**
 * Proposed backend API capabilities and honest real-server connection status.
 * Real mode NEVER disguises owner-scoped personal APIs as super-admin APIs.
 */
export const DATA_CONTROL_CAPABILITY_GAPS: readonly DataControlCapabilityGap[] = [
  {
    key: "identity_and_directory",
    title: "管理员身份与人员/部门清单",
    proposedEndpoint: "GET /platform/session · /platform/accounts · /platform/accounts/directory",
    status: "connected",
    note: "已接通实时管理员校验与账号状态/部门读取",
  },
  {
    key: "cross_user_inventory",
    title: "跨用户任务、评审、成果与未关联资料查询",
    proposedEndpoint: "GET /platform/v2/data-control/{tasks,reviews,outputs,people}",
    status: "unsupported",
    note: "现有业务列表接口仅限本人归属，尚未开放跨用户管理员查询与全文搜索",
  },
  {
    key: "admin_workbench_and_files",
    title: "跨用户内容工作台与受权附件/16:9 预览",
    proposedEndpoint: "GET/POST /platform/v2/data-control/workbench/:taskId",
    status: "unsupported",
    note: "当前服务尚未提供受权跨用户内容读写和附件预览接口（禁止伪装登录负责人）",
  },
  {
    key: "preflight_and_operations",
    title: "异步预检、幂等提交与未知结果重查",
    proposedEndpoint: "POST /platform/v2/data-control/operations/{preflight,commit} · GET /:id",
    status: "unsupported",
    note: "当前服务尚未提供数据管控专用预检与持久任务状态接口",
  },
  {
    key: "review_override",
    title: "评审历史更正与重新判定联动",
    proposedEndpoint: "POST /platform/v2/data-control/reviews/:reviewId/correct",
    status: "unsupported",
    note: "当前服务尚未支持管理员修改评审结论与自动联动阶段/版本/成果失效",
  },
  {
    key: "revision_and_output_replace",
    title: "历史版本修改与正式成果直接替换",
    proposedEndpoint: "POST /platform/v2/data-control/{versions,outputs}/:id/revise",
    status: "unsupported",
    note: "当前服务尚未开放冻结版本修订与未重审成果替换",
  },
  {
    key: "cross_db_transfer",
    title: "全阶段跨账号任务转交",
    proposedEndpoint: "POST /platform/v2/data-control/tasks/transfer",
    status: "unsupported",
    note: "当前服务尚未支持跨库原子转交与跨负责人关联引用读取",
  },
  {
    key: "trash_and_verified_purge",
    title: "168 小时整任务回收、恢复与服务器/备份/客户端彻删核验",
    proposedEndpoint: "POST /platform/v2/data-control/trash/{move,restore,purge}",
    status: "unsupported",
    note: "当前服务尚未支持含正式成果任务的 168 小时回收及混合备份净化核验",
  },
  {
    key: "legacy_12dim_purge",
    title: "旧十二维企划历史资料一次性彻删",
    proposedEndpoint: "POST /platform/v2/data-control/legacy-12dim/purge",
    status: "unsupported",
    note: "当前服务尚未接通一次性清理任务（未执行，前端严禁直接删库）",
  },
  {
    key: "package_export_and_audit",
    title: "服务端完整资料打包导出与全局操作记录",
    proposedEndpoint: "POST /platform/v2/data-control/exports · GET /platform/v2/data-control/events",
    status: "unsupported",
    note: "真实完整资料包与数据管控全局审计日志需由服务端统一生成",
  },
]

export const REAL_UNSUPPORTED_MESSAGE = "当前服务尚未支持此操作，请等待数据管控后端接口接通。"

export function nowShanghaiString(): string {
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date())
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00"
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`
}

export function plusHoursShanghaiString(hours: number): string {
  const target = new Date(Date.now() + hours * 3600 * 1000)
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(target)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00"
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`
}


export interface DataControlDemoStore {
  owners: DataControlOwnerRef[]
  tasks: DataControlTaskRecord[]
  reviews: DataControlReviewRecord[]
  outputs: DataControlOutputRecord[]
  trash: DataControlTrashRecord[]
  events: DataControlAuditEvent[]
  executions: DataControlExecutionRecord[]
  committedRequestIds: Map<string, string>
}

export function createDemoStore(): DataControlDemoStore {
  return {
    owners: [...DEMO_OWNERS],
    tasks: createInitialDemoTasks(),
    reviews: createInitialDemoReviews(),
    outputs: createInitialDemoOutputs(),
    trash: createInitialDemoTrash(),
    events: createInitialDemoEvents(),
    executions: createInitialDemoExecutions(),
    committedRequestIds: new Map(),
  }
}

/**
 * Loads real-mode snapshot using ONLY verified existing admin endpoints.
 * Throws PlatformApiError (401/403) when admin privileges are revoked.
 */
export async function loadRealSnapshot(signal?: AbortSignal): Promise<DataControlSnapshot> {
  const session = await platformApi<PlatformAccount>("/platform/session", { signal })
  if (session.role !== "admin" || session.must_change_password) {
    throw new PlatformApiError("当前账号无管理员权限或访问权限已被撤销。", 403)
  }

  return platformApi<DataControlSnapshot>("/platform/v2/data-control/snapshot", { signal })
}

export function buildDemoSnapshot(store: DataControlDemoStore): DataControlSnapshot {
  return {
    mode: "demo",
    loadedAt: nowShanghaiString(),
    owners: [...store.owners],
    tasks: [...store.tasks],
    reviews: [...store.reviews],
    outputs: [...store.outputs],
    trash: [...store.trash],
    events: [...store.events],
    executions: [...store.executions],
    legacy12DimStatus: {
      supported: false,
      executed: false,
      summary: "旧十二维历史资料一次性清理：当前服务暂未接通（未执行）",
      scopeNote:
        "旧十二维企划历史资料不纳入日常管理，仅保留一次性彻删任务与进度展示适配；当前后端清理接口未接通，隔离演示也不会将其标记为已完成。",
    },
    capabilities: DATA_CONTROL_CAPABILITY_GAPS,
  }
}

function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("已取消", "AbortError"))
      return
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      window.clearTimeout(timer)
      reject(new DOMException("已取消", "AbortError"))
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

export async function runPreflight(params: {
  mode: DataControlMode
  store: DataControlDemoStore
  action: DataControlActionType
  targetIds: readonly string[]
  extra?: {
    title?: string
    recipientId?: string
    reviewScope?: "history_only" | "live_override"
    newReviewStatus?: DataControlReviewStatus
    newDisposition?: DataControlReviewDisposition
    category?: DataControlCategory
    planDate?: string
  }
  signal?: AbortSignal
}): Promise<DataControlPreflightResult> {
  const { mode, store, action, targetIds, extra, signal } = params
  await waitAbortable(mode === "demo" ? 280 : 180, signal)

  if (mode === "real") {
    return platformApi<DataControlPreflightResult>("/platform/v2/data-control/operations/preflight", {
      method: "POST", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, targetIds, params: extra ?? {} }),
    })
  }

  const recipient = extra?.recipientId
    ? store.owners.find((o) => o.accountId === extra.recipientId)
    : undefined

  if (action === "review_correction") {
    const rev = store.reviews.find((r) => r.id === targetIds[0])
    if (!rev) {
      return {
        preflightId: `demo-pre-${Date.now()}`,
        expiresAt: plusHoursShanghaiString(1),
        action,
        targets: [],
        impacts: ["未找到对应评审记录，请刷新后重试。"],
        supported: true,
      }
    }
    const task = store.tasks.find((t) => t.id === rev.taskId)
    const scope = extra?.reviewScope ?? (rev.isCurrentEffective ? "live_override" : "history_only")
    const nextStatus = extra?.newReviewStatus ?? "failed"
    const nextMajor = Number(rev.businessVersion.replace(/^V/i, "").split(".")[0] || "1") + 1
    const impacts =
      scope === "history_only"
        ? [
            "只纠正这次历史评审的结论或文字，并保留原始记录可供追溯",
            "任务当前进度、业务版本和已发布成果均保持不变",
          ]
        : nextStatus === "failed"
          ? [
              `任务进度：退回「${rev.kind === "research" ? "调研中" : "企划中"}（V${nextMajor}.0）」，需重新走内部评审`,
              "原正式成果：标记为「已失效」（不再对外展示，可在历史中查看）",
              "引用过它的其他任务：原内容不动，只提示「来源已失效」",
            ]
          : rev.level === "internal"
            ? [
                "任务进度：进入「最终评审」，并生成对应的最终待评审记录",
                "已有后续记录会保留并标注为原记录，不复用旧版本号",
              ]
            : [
                `任务进度：进入「已完成」（${extra?.newDisposition === "to_planning" ? "通过，转企划" : extra?.newDisposition === "establish" ? "通过，正式立项" : "通过，任务结束"}）`,
                "正式成果：固化发布为最新有效版本",
              ]
    return {
      preflightId: `demo-pre-rev-${Date.now()}`,
      expiresAt: plusHoursShanghaiString(1),
      action,
      supported: true,
      targets: [
        {
          id: rev.id,
          label: `${rev.taskTitle}（${rev.level === "internal" ? "内部评审" : "最终评审"} · ${rev.businessVersion}）`,
          ownerName: rev.owner.name,
          concurrencyRevision: task?.concurrencyRevision ?? rev.concurrencyRevision,
          eligible: true,
          reason: "",
          afterSummary: scope === "history_only" ? "仅更新历史评审记录" : "同步更新任务进度与成果状态",
        },
      ],
      impacts,
    }
  }

  if (action === "restore_from_trash" || action === "purge_now") {
    const targets = targetIds.map((tid) => {
      const item = store.trash.find((t) => t.id === tid || t.taskId === tid)
      if (!item) {
        return {
          id: tid,
          label: tid,
          ownerName: "—",
          concurrencyRevision: 0,
          eligible: false,
          reason: "该记录不在回收站中，可能已被处理",
          afterSummary: "无变化",
        }
      }
      return {
        id: item.id,
        label: item.originalTitle,
        ownerName: item.owner.name,
        concurrencyRevision: item.concurrencyRevision,
        eligible: true,
        reason: "",
        afterSummary:
          action === "restore_from_trash"
            ? "整条任务及版本、评审、成果整体恢复，原删除原因保留记录"
            : "立即开始彻底删除在线资料、版本附件与登记备份，并生成分项进度",
      }
    })
    return {
      preflightId: `demo-pre-trash-${Date.now()}`,
      expiresAt: plusHoursShanghaiString(1),
      action,
      supported: true,
      targets,
      impacts:
        action === "restore_from_trash"
          ? [
              "恢复整条任务及全部历史版本、评审与成果，重新回到业务列表",
              "如之后再次移入回收站，将重新计算 168 小时到期时间",
            ]
          : [
              "将彻底清理正文、版本、评审、正式成果及平台登记备份，无法恢复",
              "独立下游任务的自有内容继续保留，引用状态保持「来源已删除」",
              "清理完成后仅留一条不含正文和标题的操作记录；员工离线电脑待上线清理",
            ],
    }
  }

  const targets = targetIds.map((id) => {
    const task = store.tasks.find((t) => t.id === id)
    if (!task) {
      return {
        id,
        label: id,
        ownerName: "—",
        concurrencyRevision: 0,
        eligible: false,
        reason: "未找到该任务，可能已被移入回收站",
        afterSummary: "无变化",
      }
    }
    if (action === "transfer") {
      if (!recipient) {
        return {
          id: task.id,
          label: task.title,
          ownerName: task.owner.name,
          concurrencyRevision: task.concurrencyRevision,
          eligible: false,
          reason: "请先选择接收人",
          afterSummary: "未变更",
        }
      }
      if (recipient.accountStatus !== "active") {
        return {
          id: task.id,
          label: task.title,
          ownerName: task.owner.name,
          concurrencyRevision: task.concurrencyRevision,
          eligible: false,
          reason: `接收人「${recipient.name}」不是正常在职账号，不能接收转交（也不会自动启用账号）`,
          afterSummary: "不可转交",
        }
      }
      if (!recipient.qualifiedKinds.includes(task.kind)) {
        return {
          id: task.id,
          label: task.title,
          ownerName: task.owner.name,
          concurrencyRevision: task.concurrencyRevision,
          eligible: false,
          reason: `接收人「${recipient.name}」暂不具备${task.kind === "research" ? "调研" : "企划"}办理资格`,
          afterSummary: "不可转交",
        }
      }
      if (recipient.accountId === task.owner.accountId) {
        return {
          id: task.id,
          label: task.title,
          ownerName: task.owner.name,
          concurrencyRevision: task.concurrencyRevision,
          eligible: false,
          reason: "接收人与当前负责人相同，无需转交",
          afterSummary: "跳过",
        }
      }
      return {
        id: task.id,
        label: task.title,
        ownerName: task.owner.name,
        concurrencyRevision: task.concurrencyRevision,
        eligible: true,
        reason: "",
        afterSummary: `转交给 ${recipient.name}（保留原创建人 ${task.creatorName} 与全部历史署名）`,
      }
    }
    if (action === "pause" && task.stage === "paused") {
      return {
        id: task.id,
        label: task.title,
        ownerName: task.owner.name,
        concurrencyRevision: task.concurrencyRevision,
        eligible: false,
        reason: "任务当前已处于暂停状态",
        afterSummary: "跳过",
      }
    }
    if (action === "resume" && task.stage !== "paused") {
      return {
        id: task.id,
        label: task.title,
        ownerName: task.owner.name,
        concurrencyRevision: task.concurrencyRevision,
        eligible: false,
        reason: "只有已暂停的任务才能恢复",
        afterSummary: "跳过",
      }
    }
    if (action === "change_plan_date" && task.unlinked) {
      return {
        id: task.id,
        label: task.title,
        ownerName: task.owner.name,
        concurrencyRevision: task.concurrencyRevision,
        eligible: false,
        reason: "未关联统一任务，不支持设置完成预期",
        afterSummary: "跳过",
      }
    }
    return {
      id: task.id,
      label: task.title,
      ownerName: task.owner.name,
      concurrencyRevision: task.concurrencyRevision,
      eligible: true,
      reason: "",
      afterSummary:
        action === "move_to_trash"
          ? "整条任务及版本、评审、成果冻结移入回收站（168 小时后自动彻删）"
          : action === "pause"
            ? "进入已暂停（只读保留当前阶段与版本）"
            : action === "resume"
              ? "恢复至原阶段继续办理（不升版本）"
              : action === "archive"
                ? "归档收纳，不改变历史成果"
                : action === "unarchive"
                  ? "取消归档，回到活跃列表"
                  : action === "change_plan_date"
                    ? `完成预期调整为 ${extra?.planDate || "未设置"}`
                    : action === "change_category"
                      ? `业务分类调整为 ${extra?.category === "system" ? "系统" : "单品"}`
                      : "可执行",
    }
  })

  const impacts: string[] =
    action === "transfer"
      ? [
          "转交后，接收人获得该任务正文、历史版本、评审与成果的后续办理权限",
          "原创建人、原负责人及历次操作记录署名保持不变",
          "已引用的其他项目资料以固定快照继续可用，不会开放原负责人的其他任务",
        ]
      : action === "move_to_trash"
        ? [
            "按整条任务冻结：正文、全部版本、评审与成果（含正式成果）一并移入回收站",
            "移入后普通入口不可读写，168 小时内可整体恢复，也可随时立即彻底删除",
            "其他独立任务自有内容保留，已引用处会提示「来源已删除」",
          ]
        : ["将按逐条资格校验执行，不可处理的项会自动跳过并在结果中说明。"]

  return {
    preflightId: `demo-pre-${action}-${Date.now()}`,
    expiresAt: plusHoursShanghaiString(1),
    action,
    supported: true,
    targets,
    impacts,
  }
}

export interface DemoCommitResult {
  readonly ok: boolean
  readonly message: string
  readonly execution?: DataControlExecutionRecord
  readonly duplicate?: boolean
}

export function commitDemoTaskCreate(
  store: DataControlDemoStore,
  actorName: string,
  payload: {
    title: string
    kind: DataControlBusinessKind
    category: DataControlCategory
    ownerId: string
    planDate: string
  }
): DemoCommitResult {
  const owner = store.owners.find((o) => o.accountId === payload.ownerId)
  if (!owner || owner.accountStatus !== "active") {
    return { ok: false, message: "接收负责人必须为正常在职账号（不会自动启用异常账号）。" }
  }
  if (!owner.qualifiedKinds.includes(payload.kind)) {
    return { ok: false, message: `负责人「${owner.name}」暂不具备该业务类型的办理资格。` }
  }
  const now = nowShanghaiString()
  const id = `DEMO-TSK-${String(store.tasks.length + 101).padStart(3, "0")}`
  const task: DataControlTaskRecord = {
    id,
    title: payload.title.trim(),
    kind: payload.kind,
    category: payload.category,
    unlinked: false,
    owner,
    creatorName: `${actorName}（代建）`,
    creatorStatus: "active",
    originalOwnerName: owner.name,
    originalOwnerStatus: owner.accountStatus,
    lastActorName: actorName,
    stage: payload.kind === "research" ? "researching" : "planning",
    businessVersion: "V1.0",
    taskRound: 1,
    concurrencyRevision: 1,
    planDate: payload.planDate || null,
    overdueDays: 0,
    createdAt: now,
    updatedAt: now,
    linkedResearchTitle: null,
    linkedResearchId: null,
    outputCount: 0,
    hasFormalOutput: false,
    hasPostReviewEdit: false,
    bodyExcerpt: "管理员代建的新任务（初始 V1.0）。",
    minutesExcerpt: "尚未提交评审。",
    versions: [
      {
        id: `v-${id}-1`,
        businessVersion: "V1.0",
        taskRound: 1,
        isCurrent: true,
        updatedAt: now,
        updatedBy: actorName,
        adminRevised: false,
        contentSummary: "初始版本（由管理员代新建）。",
      },
    ],
    allowedActions: [
      "edit_meta",
      "open_workbench",
      "pause",
      "submit_review",
      "transfer",
      "change_category",
      "change_plan_date",
      "move_to_trash",
      "export_package",
    ],
    disabledReasons: {},
  }
  store.tasks = [task, ...store.tasks]
  store.events = [
    {
      id: `DEMO-EVT-${Date.now()}`,
      actorName,
      targetId: id,
      targetLabel: task.title,
      targetType: "task",
      action: "create_task",
      actionLabel: "代新建任务",
      scopeLabel: `负责人：${owner.name} · ${payload.kind === "research" ? "调研" : "企划"}`,
      reason: "管理员在数据管控台代新建任务",
      occurredAt: now,
      result: "success",
      isMinimalPurgeReceipt: false,
      afterSummary: `${task.title}（V1.0）`,
    },
    ...store.events,
  ]
  return { ok: true, message: `已为 ${owner.name} 新建${payload.kind === "research" ? "调研" : "企划"}任务「${task.title}」。` }
}

export function commitDemoBatchOrTaskOperation(
  store: DataControlDemoStore,
  actorName: string,
  payload: {
    requestId: string
    action: DataControlActionType
    preflight: DataControlPreflightResult
    reason: string
    recipientId?: string
    category?: DataControlCategory
    planDate?: string
  }
): DemoCommitResult {
  const existingExecId = store.committedRequestIds.get(payload.requestId)
  if (existingExecId) {
    const existing = store.executions.find((e) => e.id === existingExecId)
    return {
      ok: true,
      duplicate: true,
      message: "已定位同一请求的结果，未重复执行。",
      execution: existing,
    }
  }

  const now = nowShanghaiString()
  const results: DataControlExecutionRecord["itemResults"][number][] = []
  const recipient = payload.recipientId
    ? store.owners.find((o) => o.accountId === payload.recipientId)
    : undefined

  for (const target of payload.preflight.targets) {
    if (!target.eligible) {
      results.push({
        targetId: target.id,
        targetLabel: target.label,
        status: "skipped",
        message: target.reason || "不符合执行条件",
      })
      continue
    }

    if (payload.action === "restore_from_trash") {
      const trashItem = store.trash.find((t) => t.id === target.id)
      if (!trashItem) {
        results.push({ targetId: target.id, targetLabel: target.label, status: "failed", message: "回收站记录不存在或已变更" })
        continue
      }
      store.trash = store.trash.filter((t) => t.id !== trashItem.id)
      const restored: DataControlTaskRecord = {
        id: trashItem.taskId,
        title: trashItem.originalTitle,
        kind: trashItem.kind,
        category: "single",
        unlinked: false,
        owner: trashItem.owner,
        creatorName: trashItem.owner.name,
        creatorStatus: trashItem.owner.accountStatus,
        originalOwnerName: trashItem.owner.name,
        originalOwnerStatus: trashItem.owner.accountStatus,
        lastActorName: actorName,
        stage: trashItem.kind === "research" ? "researching" : "planning",
        businessVersion: "V1.0",
        taskRound: 1,
        concurrencyRevision: trashItem.concurrencyRevision + 1,
        planDate: null,
        overdueDays: 0,
        createdAt: trashItem.deletedAt,
        updatedAt: now,
        linkedResearchTitle: null,
        linkedResearchId: null,
        outputCount: trashItem.hadFormalOutput ? 1 : 0,
        hasFormalOutput: trashItem.hadFormalOutput,
        hasPostReviewEdit: false,
        bodyExcerpt: "已从回收站整体恢复（保留原版本、评审与成果）。",
        minutesExcerpt: "已恢复访问。",
        versions: [
          {
            id: `v-${trashItem.taskId}-r`,
            businessVersion: "V1.0",
            taskRound: 1,
            isCurrent: true,
            updatedAt: now,
            updatedBy: actorName,
            adminRevised: false,
            contentSummary: "从回收站整体恢复。",
          },
        ],
        allowedActions: ["edit_meta", "open_workbench", "transfer", "move_to_trash", "export_package"],
        disabledReasons: {},
      }
      store.tasks = [restored, ...store.tasks]
      results.push({ targetId: target.id, targetLabel: trashItem.originalTitle, status: "success", message: "已整体恢复至任务列表" })
      continue
    }

    if (payload.action === "purge_now") {
      const trashItem = store.trash.find((t) => t.id === target.id)
      if (!trashItem) {
        results.push({ targetId: target.id, targetLabel: target.label, status: "failed", message: "记录已不存在" })
        continue
      }
      store.trash = store.trash.filter((t) => t.id !== trashItem.id)
      results.push({
        targetId: trashItem.taskId,
        targetLabel: trashItem.originalTitle,
        status: "success",
        message: "服务器与登记备份已清净，离线客户端待上线自动清理",
      })
      continue
    }

    const idx = store.tasks.findIndex((t) => t.id === target.id)
    if (idx < 0) {
      results.push({ targetId: target.id, targetLabel: target.label, status: "failed", message: "任务已变更或不存在" })
      continue
    }
    const task = store.tasks[idx]
    if (task.concurrencyRevision !== target.concurrencyRevision) {
      results.push({ targetId: target.id, targetLabel: task.title, status: "failed", message: "数据已被他人修改，请重新核对后再提交" })
      continue
    }

    if (payload.action === "move_to_trash") {
      store.tasks = store.tasks.filter((t) => t.id !== task.id)
      store.trash = [
        {
          id: `DEMO-TRASH-${Date.now()}-${idx}`,
          taskId: task.id,
          originalTitle: task.title,
          kind: task.kind,
          hadFormalOutput: task.hasFormalOutput,
          owner: task.owner,
          deletedBy: actorName,
          deletedAt: now,
          purgeAt: plusHoursShanghaiString(168),
          remainingHours: 168,
          deleteReason: payload.reason,
          assetSummary: `${task.versions.length} 个版本 · ${task.outputCount} 份成果`,
          referenceImpactSummary: "其他独立任务内容保留，有效引用已解除",
          cleanupStatus: "scheduled",
          executionId: null,
          concurrencyRevision: task.concurrencyRevision + 1,
        },
        ...store.trash,
      ]
      results.push({ targetId: task.id, targetLabel: task.title, status: "success", message: "已整条移入回收站（168 小时后自动彻删）" })
      continue
    }

    const updated: DataControlTaskRecord = {
      ...task,
      owner: payload.action === "transfer" && recipient ? recipient : task.owner,
      stage:
        payload.action === "pause"
          ? "paused"
          : payload.action === "resume"
            ? task.kind === "research"
              ? "researching"
              : "planning"
            : payload.action === "archive"
              ? "archived"
              : payload.action === "unarchive"
                ? "completed"
                : task.stage,
      category: payload.action === "change_category" && payload.category ? payload.category : task.category,
      planDate: payload.action === "change_plan_date" ? payload.planDate || null : task.planDate,
      overdueDays: payload.action === "change_plan_date" ? 0 : task.overdueDays,
      lastActorName: actorName,
      updatedAt: now,
      concurrencyRevision: task.concurrencyRevision + 1,
    }
    store.tasks = store.tasks.map((t) => (t.id === task.id ? updated : t))
    if (payload.action === "transfer" && recipient) {
      store.reviews = store.reviews.map((r) => (r.taskId === task.id ? { ...r, owner: recipient } : r))
      store.outputs = store.outputs.map((o) => (o.taskId === task.id ? { ...o, owner: recipient } : o))
    }
    results.push({ targetId: task.id, targetLabel: task.title, status: "success", message: target.afterSummary })
  }

  const successCount = results.filter((r) => r.status === "success").length
  const failedCount = results.filter((r) => r.status === "failed").length
  const status = failedCount > 0 ? (successCount > 0 ? "partial_failed" : "failed") : "completed"
  const execId = `DEMO-EXE-${Date.now()}`
  const actionTitleMap: Partial<Record<DataControlActionType, string>> = {
    transfer: "转交任务",
    move_to_trash: "移入回收站",
    restore_from_trash: "回收站整体恢复",
    purge_now: "彻底删除任务",
    pause: "暂停任务",
    resume: "恢复任务",
    archive: "归档任务",
    unarchive: "取消归档",
    change_category: "批量修改分类",
    change_plan_date: "批量修改完成预期",
  }
  const label = actionTitleMap[payload.action] || "管理操作"

  const execution: DataControlExecutionRecord = {
    id: execId,
    kind: payload.action === "purge_now" ? "purge" : "batch",
    title: `${label}（共 ${results.length} 项）`,
    targetSummary: results.map((r) => r.targetLabel).slice(0, 2).join("、") + (results.length > 2 ? ` 等 ${results.length} 项` : ""),
    actorName,
    startedAt: now,
    updatedAt: now,
    status,
    summaryText:
      failedCount > 0
        ? `成功 ${successCount} 项，失败 ${failedCount} 项，请查看明细`
        : `已处理完成（成功 ${successCount} 项，跳过 ${results.length - successCount} 项）`,
    itemResults: results,
    serverCarriers:
      payload.action === "purge_now"
        ? [
            {
              id: `srv-a-${execId}`,
              group: "server_backup",
              label: "正文、版本与附件",
              plainStatusNote: "已删净（只留一条操作记录，不含原内容）",
              status: "completed",
              technicalDetail: "demo online records & blobs purged",
            },
            {
              id: `srv-b-${execId}`,
              group: "server_backup",
              label: "常规备份与混合历史备份",
              plainStatusNote: "已删净，其他业务数据保持完整",
              status: "completed",
              technicalDetail: "demo backups sanitized & verified",
            },
          ]
        : undefined,
    clientCarriers:
      payload.action === "purge_now"
        ? [
            {
              id: `cli-a-${execId}`,
              group: "client_local",
              label: "当前管理员浏览器",
              plainStatusNote: "已清空本地缓存",
              status: "completed",
              technicalDetail: "current session cache cleared",
            },
            {
              id: `cli-b-${execId}`,
              group: "client_local",
              label: "员工离线电脑",
              plainStatusNote: "目前离线，下次上线后自动清理",
              status: "waiting_online",
              technicalDetail: "offline device pending reconnect sync",
            },
            {
              id: `cli-c-${execId}`,
              group: "client_local",
              label: "员工手动下载到本机的文件",
              plainStatusNote: "平台外文件无法远程收回",
              status: "unverifiable",
              technicalDetail: "personal downloads cannot be recalled remotely",
            },
          ]
        : undefined,
    canRetryFailed: failedCount > 0,
    canRecheckUnknown: false,
  }

  store.executions = [execution, ...store.executions]
  store.committedRequestIds.set(payload.requestId, execId)

  store.events = [
    {
      id: `DEMO-EVT-${Date.now()}`,
      actorName,
      targetId: payload.action === "purge_now" ? `PURGED-${String(Date.now()).slice(-6)}` : results[0]?.targetId || execId,
      targetLabel: payload.action === "purge_now" ? "已彻底删除对象（仅留最小凭证）" : execution.targetSummary,
      targetType: payload.action === "purge_now" ? "trash" : "task",
      action: payload.action,
      actionLabel: label,
      scopeLabel: `成功 ${successCount} / 共 ${results.length}`,
      reason: payload.reason || "—",
      occurredAt: now,
      result: failedCount > 0 ? "partial" : "success",
      isMinimalPurgeReceipt: payload.action === "purge_now",
      cleanedCount: payload.action === "purge_now" ? successCount : undefined,
      afterSummary: payload.action === "purge_now" ? undefined : execution.summaryText,
    },
    ...store.events,
  ]

  return { ok: true, message: execution.summaryText, execution }
}

export function commitDemoReviewCorrection(
  store: DataControlDemoStore,
  actorName: string,
  payload: {
    reviewId: string
    scope: "history_only" | "live_override"
    newStatus: DataControlReviewStatus
    newDisposition: DataControlReviewDisposition | null
    contentChoice: "latest_edit" | "reviewed_material"
    minutesText: string
    reason: string
  }
): DemoCommitResult {
  const rev = store.reviews.find((r) => r.id === payload.reviewId)
  if (!rev) return { ok: false, message: "未找到对应评审记录。" }
  const now = nowShanghaiString()

  const updatedRev: DataControlReviewRecord = {
    ...rev,
    status: payload.newStatus,
    disposition: payload.newDisposition,
    minutesText: payload.minutesText,
    reviewDate: rev.reviewDate || now.slice(0, 10),
    adminCorrected: true,
    concurrencyRevision: rev.concurrencyRevision + 1,
    revisions: [
      {
        id: `rev-ed-${Date.now()}`,
        editedAt: now,
        actorName,
        scope: payload.scope,
        beforeSummary: `原状态：${rev.status} · ${rev.minutesText.slice(0, 32) || "无纪要"}`,
        afterSummary: `新状态：${payload.newStatus} · ${payload.minutesText.slice(0, 32) || "无纪要"}`,
        reason: payload.reason,
      },
      ...rev.revisions,
    ],
  }
  store.reviews = store.reviews.map((r) => (r.id === rev.id ? updatedRev : r))

  if (payload.scope === "live_override") {
    const task = store.tasks.find((t) => t.id === rev.taskId)
    if (task) {
      const nextMajor = Number(task.businessVersion.replace(/^V/i, "").split(".")[0] || "1") + 1
      let nextStage = task.stage
      let nextVersion = task.businessVersion
      if (payload.newStatus === "failed") {
        nextStage = task.kind === "research" ? "researching" : "planning"
        nextVersion = `V${nextMajor}.0`
        // Mark formal outputs of this task invalidated rather than deleting
        store.outputs = store.outputs.map((o) =>
          o.taskId === task.id && o.partition === "formal" && o.validity === "latest"
            ? {
                ...o,
                validity: "invalidated",
                updatedAt: now,
                references: o.references.map((ref) => ({ ...ref, sourceInvalidated: true })),
              }
            : o
        )
      } else if (payload.newStatus === "passed") {
        nextStage = rev.level === "internal" ? "final_review" : "completed"
      }
      store.tasks = store.tasks.map((t) =>
        t.id === task.id
          ? {
              ...t,
              stage: nextStage,
              businessVersion: nextVersion,
              taskRound: payload.newStatus === "failed" ? t.taskRound + 1 : t.taskRound,
              lastActorName: actorName,
              updatedAt: now,
              concurrencyRevision: t.concurrencyRevision + 1,
            }
          : t
      )
    }
  }

  store.events = [
    {
      id: `DEMO-EVT-${Date.now()}`,
      actorName,
      targetId: rev.id,
      targetLabel: rev.taskTitle,
      targetType: "review",
      action: "review_correction",
      actionLabel: payload.scope === "history_only" ? "修改历史评审记录" : "重新判定评审结论",
      scopeLabel: payload.scope === "history_only" ? "只改记录，不影响现在" : "重新判定，同步改进度",
      reason: payload.reason,
      occurredAt: now,
      result: "success",
      isMinimalPurgeReceipt: false,
      beforeSummary: `原状态：${rev.status}`,
      afterSummary: `新状态：${payload.newStatus}（保留内容：${payload.contentChoice === "latest_edit" ? "当前最新修改" : "原送审内容"}）`,
    },
    ...store.events,
  ]

  return {
    ok: true,
    message:
      payload.scope === "history_only"
        ? "已更新历史评审记录，当前任务进度和正式成果保持不变。"
        : "已按新结论重新判定，任务进度与成果状态已同步更新。",
  }
}

export function commitDemoHistoryRevision(
  store: DataControlDemoStore,
  actorName: string,
  payload: {
    taskId: string
    versionId: string
    newText: string
    reason: string
    syncFormalOutput: boolean
  }
): DemoCommitResult {
  const task = store.tasks.find((t) => t.id === payload.taskId)
  if (!task) return { ok: false, message: "未找到对应任务。" }
  const now = nowShanghaiString()
  const newLines = payload.newText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  store.tasks = store.tasks.map((t) =>
    t.id !== task.id
      ? t
      : {
          ...t,
          lastActorName: actorName,
          updatedAt: now,
          concurrencyRevision: t.concurrencyRevision + 1,
          versions: t.versions.map((v) =>
            v.id !== payload.versionId
              ? v
              : {
                  ...v,
                  adminRevised: true,
                  adminRevisedBy: actorName,
                  adminRevisedAt: now,
                  adminRevisionReason: payload.reason,
                  beforeLines: v.afterLines ?? [v.contentSummary],
                  afterLines: newLines.length ? newLines : [v.contentSummary],
                }
          ),
        }
  )

  store.events = [
    {
      id: `DEMO-EVT-${Date.now()}`,
      actorName,
      targetId: task.id,
      targetLabel: task.title,
      targetType: "task",
      action: "revision_edit",
      actionLabel: "修改历史版本内容",
      scopeLabel: payload.syncFormalOutput ? "修改旧版本并同步正式成果" : "仅修改所选旧版本",
      reason: payload.reason,
      occurredAt: now,
      result: "success",
      isMinimalPurgeReceipt: false,
      afterSummary: newLines[0] || "已保存修订内容",
    },
    ...store.events,
  ]

  return {
    ok: true,
    message: payload.syncFormalOutput
      ? "已保存历史版本修改，并已标记同步更新正式成果。"
      : "已保存历史版本修改（未改动其他版本或正式成果）。",
  }
}

export function commitDemoOutputReplace(
  store: DataControlDemoStore,
  actorName: string,
  payload: {
    outputId: string
    fileName: string
    note: string
    resubmitReview: boolean
  }
): DemoCommitResult {
  const output = store.outputs.find((o) => o.id === payload.outputId)
  if (!output) return { ok: false, message: "未找到对应成果。" }
  const now = nowShanghaiString()
  const nextRev = output.outputRevision + 1

  store.outputs = store.outputs.map((o) =>
    o.id !== output.id
      ? o
      : {
          ...o,
          outputRevision: nextRev,
          adminRevisedUnreviewed: !payload.resubmitReview,
          updatedAt: now,
          concurrencyRevision: o.concurrencyRevision + 1,
          previewSummary: `${o.previewSummary}（最新替换文件：${payload.fileName}）`,
          revisionHistory: [
            {
              revisionNumber: nextRev,
              createdAt: now,
              actorName,
              adminRevised: true,
              reviewed: false,
              linkedReviewId: null,
              note: `${payload.note}（${payload.resubmitReview ? "已发起重新评审" : "管理员直接修改，未重审"}）`,
            },
            ...o.revisionHistory,
          ],
          references: o.references.map((ref) => ({ ...ref, hasNewerRevision: true })),
        }
  )

  store.events = [
    {
      id: `DEMO-EVT-${Date.now()}`,
      actorName,
      targetId: output.id,
      targetLabel: output.name,
      targetType: "output",
      action: "output_replace",
      actionLabel: "替换正式成果",
      scopeLabel: `生成第 ${nextRev} 版（原有引用保持原版不动）`,
      reason: payload.note,
      occurredAt: now,
      result: "success",
      isMinimalPurgeReceipt: false,
      afterSummary: `替换为 ${payload.fileName}`,
    },
    ...store.events,
  ]

  return {
    ok: true,
    message: `已生成正式成果第 ${nextRev} 版（管理员修改，未重审）；既有引用仍固定原版。`,
  }
}

export function retryDemoExecutionFailed(
  store: DataControlDemoStore,
  actorName: string,
  executionId: string
): DemoCommitResult {
  const exe = store.executions.find((e) => e.id === executionId)
  if (!exe) return { ok: false, message: "未找到执行记录。" }
  const now = nowShanghaiString()
  const updated: DataControlExecutionRecord = {
    ...exe,
    status: "completed",
    updatedAt: now,
    summaryText: "平台服务器与备份已全部清理完成（员工离线电脑仍待上线自动清理）",
    canRetryFailed: false,
    canRecheckUnknown: false,
    itemResults: exe.itemResults.map((r) =>
      r.status === "failed" || r.status === "unknown"
        ? { ...r, status: "success", message: "重试成功，已核验完成" }
        : r
    ),
    serverCarriers: exe.serverCarriers?.map((c) =>
      c.status === "failed"
        ? { ...c, status: "completed", plainStatusNote: "重试后已删净并核验通过（他人数据完整保留）" }
        : c
    ),
  }
  store.executions = store.executions.map((e) => (e.id === executionId ? updated : e))
  store.trash = store.trash.map((t) =>
    t.executionId === executionId ? { ...t, cleanupStatus: "completed" } : t
  )
  store.events = [
    {
      id: `DEMO-EVT-${Date.now()}`,
      actorName,
      targetId: executionId,
      targetLabel: exe.title,
      targetType: "batch",
      action: "purge_now",
      actionLabel: "重试失败项",
      scopeLabel: "仅重试此前失败的清理项",
      reason: "管理员手动重试失败项",
      occurredAt: now,
      result: "success",
      isMinimalPurgeReceipt: false,
      afterSummary: updated.summaryText,
    },
    ...store.events,
  ]
  return { ok: true, message: "已重试失败项，服务器与登记备份清理均已核验完成。" }
}
