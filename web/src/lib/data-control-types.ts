/**
 * Data Control (数据管控) frontend types & proposed backend API contract models.
 *
 * Strictly separates:
 * - businessVersion (e.g. "V1.0", "V2.0") — workflow business version
 * - outputRevision (e.g. 1, 2) — publication revision number
 * - concurrencyRevision (number) — optimistic locking revision
 * - taskRound (number) — workflow round counter
 */

export type DataControlMode = "real" | "demo"

export type DataControlTopMode = "tasks" | "people" | "outputs"

export type DataControlTaskTab = "all" | "research" | "planning" | "reviews"

export type DataControlRouteView =
  | "tasks-all"
  | "tasks-research"
  | "tasks-planning"
  | "reviews"
  | "people"
  | "outputs"
  | "trash"
  | "events"
  | "executions"

export type DataControlBusinessKind = "research" | "planning"

export type DataControlCategory = "single" | "system"

export type DataControlAccountStatus = "active" | "disabled" | "departed" | "deleted" | "unknown"

export type DataControlTaskStage =
  | "researching"
  | "planning"
  | "internal_review"
  | "final_review"
  | "completed"
  | "paused"
  | "archived"

export type DataControlReviewLevel = "internal" | "final"

export type DataControlReviewStatus = "pending" | "passed" | "failed" | "withdrawn" | "superseded"

export type DataControlReviewDisposition =
  | "to_final"
  | "to_planning"
  | "establish"
  | "end"
  | "rework"

export type DataControlOutputPartition = "formal" | "process"

export type DataControlOutputFormat = "platform_research" | "platform_planning" | "pptx" | "pdf" | "docx" | "zip" | "other"

export type DataControlOutputValidity = "latest" | "historical" | "invalidated"

export type DataControlExecutionStatus =
  | "queued"
  | "running"
  | "partial_failed"
  | "failed"
  | "unknown"
  | "completed"

export type DataControlActionType =
  | "create_task"
  | "edit_meta"
  | "open_workbench"
  | "pause"
  | "resume"
  | "archive"
  | "unarchive"
  | "submit_review"
  | "withdraw_review"
  | "review_correction"
  | "revision_edit"
  | "output_replace"
  | "transfer"
  | "change_category"
  | "change_plan_date"
  | "move_to_trash"
  | "restore_from_trash"
  | "purge_now"
  | "clean_process_export"
  | "export_table"
  | "export_package"
  | "legacy_12dim_purge"
  | "reopen"
  | "adopt"
  | "review_decision"

export interface DataControlOwnerRef {
  readonly accountId: string
  readonly name: string
  readonly login: string
  readonly department: string
  readonly accountStatus: DataControlAccountStatus
  readonly qualifiedKinds: readonly DataControlBusinessKind[]
}

export interface DataControlContentOverviewItem {
  readonly title: string
  readonly excerpt: string
}

export interface DataControlContentOverview {
  readonly unit: string
  readonly totalCount: number
  readonly filledCount: number
  readonly items: readonly DataControlContentOverviewItem[]
}

export interface DataControlTaskVersionSnapshot {
  readonly id: string
  readonly businessVersion: string
  readonly taskRound: number
  readonly isCurrent: boolean
  readonly updatedAt: string
  readonly updatedBy: string
  readonly adminRevised: boolean
  readonly adminRevisedBy?: string
  readonly adminRevisedAt?: string
  readonly adminRevisionReason?: string
  readonly contentSummary: string
  readonly contentOverview?: DataControlContentOverview
  readonly beforeLines?: readonly string[]
  readonly afterLines?: readonly string[]
}

export interface DataControlTaskRecord {
  readonly id: string
  readonly title: string
  readonly kind: DataControlBusinessKind
  readonly category: DataControlCategory
  readonly unlinked: boolean
  readonly unlinkedSourceLabel?: string
  readonly owner: DataControlOwnerRef
  readonly creatorName: string
  readonly creatorStatus: DataControlAccountStatus
  readonly originalOwnerName: string
  readonly originalOwnerStatus: DataControlAccountStatus
  readonly lastActorName: string
  readonly stage: DataControlTaskStage
  readonly businessVersion: string
  readonly taskRound: number
  readonly concurrencyRevision: number
  readonly planDate: string | null
  readonly overdueDays: number
  readonly createdAt: string | null
  readonly updatedAt: string | null
  readonly linkedResearchTitle: string | null
  readonly linkedResearchId: string | null
  readonly outputCount: number
  readonly hasFormalOutput: boolean
  readonly hasPostReviewEdit: boolean
  readonly bodyExcerpt: string
  readonly contentOverview?: DataControlContentOverview
  readonly searchableText?: string
  readonly minutesExcerpt: string
  readonly versions: readonly DataControlTaskVersionSnapshot[]
  readonly allowedActions: readonly DataControlActionType[]
  readonly disabledReasons: Readonly<Partial<Record<DataControlActionType, string>>>
}

export interface DataControlReviewRevision {
  readonly id: string
  readonly editedAt: string
  readonly actorName: string
  readonly scope: "history_only" | "live_override"
  readonly beforeSummary: string
  readonly afterSummary: string
  readonly reason: string
}

export interface DataControlReviewRecord {
  readonly attendees?: string
  readonly id: string
  readonly taskId: string
  readonly taskTitle: string
  readonly kind: DataControlBusinessKind
  readonly owner: DataControlOwnerRef
  readonly level: DataControlReviewLevel
  readonly businessVersion: string
  readonly taskRound: number
  readonly concurrencyRevision: number
  readonly status: DataControlReviewStatus
  readonly disposition: DataControlReviewDisposition | null
  readonly reviewDate: string | null
  readonly submittedAt: string | null
  readonly isCurrentEffective: boolean
  readonly supersededByOverride: boolean
  readonly adminCorrected: boolean
  readonly hasPostReviewEdit: boolean
  readonly minutesText: string
  readonly materialLabel: string
  readonly originalBasisNote: string
  readonly revisions: readonly DataControlReviewRevision[]
}

export interface DataControlOutputReference {
  readonly taskId: string
  readonly taskTitle: string
  readonly ownerName: string
  readonly pinnedRevision: number
  readonly hasNewerRevision: boolean
  readonly sourceInvalidated: boolean
  readonly sourceDeleted: boolean
}

export interface DataControlOutputRevisionEntry {
  readonly revisionNumber: number
  readonly createdAt: string
  readonly actorName: string
  readonly adminRevised: boolean
  readonly reviewed: boolean
  readonly linkedReviewId: string | null
  readonly note: string
}

export interface DataControlSlidePreview {
  readonly pageNumber: number
  readonly title: string
  readonly subtitle: string
  readonly highlights: readonly string[]
}

export interface DataControlOutputRecord {
  readonly snapshot?: import("./reviews").Review["snapshot"]
  readonly downloadUrl?: string
  readonly id: string
  readonly name: string
  readonly partition: DataControlOutputPartition
  readonly kind: DataControlBusinessKind
  readonly taskId: string
  readonly taskTitle: string
  readonly owner: DataControlOwnerRef
  readonly format: DataControlOutputFormat
  readonly fileSizeLabel: string
  readonly businessVersion: string
  readonly outputRevision: number
  readonly concurrencyRevision: number
  readonly validity: DataControlOutputValidity
  readonly adminRevisedUnreviewed: boolean
  readonly publishedAt: string | null
  readonly updatedAt: string | null
  readonly linkedReviewId: string | null
  readonly previewSummary: string
  readonly contentOverview?: DataControlContentOverview
  readonly searchableText?: string
  readonly slides?: readonly DataControlSlidePreview[]
  readonly researchSections?: readonly { readonly heading: string; readonly body: string }[]
  readonly revisionHistory: readonly DataControlOutputRevisionEntry[]
  readonly references: readonly DataControlOutputReference[]
}

export interface DataControlTrashRecord {
  readonly id: string
  readonly taskId: string
  readonly originalTitle: string
  readonly kind: DataControlBusinessKind
  readonly hadFormalOutput: boolean
  readonly owner: DataControlOwnerRef
  readonly deletedBy: string
  readonly deletedAt: string
  readonly purgeAt: string
  readonly remainingHours: number
  readonly deleteReason: string
  readonly assetSummary: string
  readonly referenceImpactSummary: string
  readonly cleanupStatus: "scheduled" | "running" | "partial_failed" | "completed"
  readonly executionId: string | null
  readonly concurrencyRevision: number
}

export interface DataControlAuditEvent {
  readonly id: string
  readonly actorName: string
  readonly targetId: string
  readonly targetLabel: string
  readonly targetType: "task" | "review" | "output" | "trash" | "batch" | "legacy"
  readonly action: DataControlActionType
  readonly actionLabel: string
  readonly scopeLabel: string
  readonly reason: string
  readonly occurredAt: string
  readonly result: "success" | "partial" | "failed"
  readonly isMinimalPurgeReceipt: boolean
  readonly beforeSummary?: string
  readonly afterSummary?: string
  readonly cleanedCount?: number
}

export interface DataControlPurgeCarrierItem {
  readonly id: string
  readonly group: "server_backup" | "client_local"
  readonly label: string
  readonly plainStatusNote: string
  readonly status: "completed" | "running" | "failed" | "waiting_online" | "unverifiable"
  readonly technicalDetail: string
}

export interface DataControlExecutionItemResult {
  readonly targetId: string
  readonly targetLabel: string
  readonly status: "success" | "failed" | "skipped" | "unknown"
  readonly message: string
}

export interface DataControlExecutionRecord {
  readonly downloadUrl?: string
  readonly id: string
  readonly kind: "batch" | "export_package" | "purge" | "legacy_12dim"
  readonly title: string
  readonly targetSummary: string
  readonly actorName: string
  readonly startedAt: string
  readonly updatedAt: string
  readonly status: DataControlExecutionStatus
  readonly summaryText: string
  readonly itemResults: readonly DataControlExecutionItemResult[]
  readonly serverCarriers?: readonly DataControlPurgeCarrierItem[]
  readonly clientCarriers?: readonly DataControlPurgeCarrierItem[]
  readonly technicalDiagnostics?: string
  readonly canRetryFailed: boolean
  readonly canRecheckUnknown: boolean
  readonly downloadReady?: boolean
  readonly packageScopeNote?: string
}

export interface DataControlPersonWorkload {
  readonly owner: DataControlOwnerRef
  readonly activeResearchCount: number
  readonly activePlanningCount: number
  readonly pendingReviewCount: number
  readonly overdueCount: number
  readonly tasks: readonly DataControlTaskRecord[]
  readonly reviews: readonly DataControlReviewRecord[]
}

export interface DataControlSavedView {
  readonly id: string
  readonly name: string
  readonly routeView: DataControlRouteView
  readonly query: string
  readonly fullText: boolean
  readonly departments: readonly string[]
  readonly accountStatuses: readonly DataControlAccountStatus[]
  readonly stages: readonly DataControlTaskStage[]
  readonly overdueOnly: boolean
}

export interface DataControlSelectionScope {
  readonly mode: "explicit" | "current_page" | "all_matching"
  readonly selectedIds: readonly string[]
  readonly totalMatching: number
}

export interface DataControlPreflightTarget {
  readonly id: string
  readonly label: string
  readonly ownerName: string
  readonly concurrencyRevision: number
  readonly eligible: boolean
  readonly reason: string
  readonly afterSummary: string
}

export interface DataControlPreflightResult {
  readonly preflightId: string
  readonly expiresAt: string
  readonly action: DataControlActionType
  readonly targets: readonly DataControlPreflightTarget[]
  readonly impacts: readonly string[]
  readonly supported: boolean
  readonly unsupportedReason?: string
}

export interface DataControlCapabilityGap {
  readonly key: string
  readonly title: string
  readonly proposedEndpoint: string
  readonly status: "connected" | "unsupported"
  readonly note: string
}

export interface DataControlSnapshot {
  readonly mode: DataControlMode
  readonly loadedAt: string
  readonly owners: readonly DataControlOwnerRef[]
  readonly tasks: readonly DataControlTaskRecord[]
  readonly reviews: readonly DataControlReviewRecord[]
  readonly outputs: readonly DataControlOutputRecord[]
  readonly trash: readonly DataControlTrashRecord[]
  readonly events: readonly DataControlAuditEvent[]
  readonly executions: readonly DataControlExecutionRecord[]
  readonly legacy12DimStatus: {
    readonly count?: number
    readonly supported: boolean
    readonly executed: boolean
    readonly summary: string
    readonly scopeNote: string
  }
  readonly capabilities: readonly DataControlCapabilityGap[]
  readonly realNotice?: string
}

export interface DataControlUserPreferences {
  readonly hiddenColumns: Readonly<Record<string, readonly string[]>>
  readonly savedViews: readonly DataControlSavedView[]
  readonly pageSize: number
}
