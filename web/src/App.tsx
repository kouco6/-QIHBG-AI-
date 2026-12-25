import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@capability-ui/button"
import { ActionToastHost } from "@capability-ui/action-toast"
import { bindManagementAccount, clearManagementWorkbench, managementRoute, managementWorkbench, syncManagementOutput } from "@/lib/data-control-workbench"
import { syncBusinessDraftCleanup } from "@/lib/data-control-client"

import { StatusPage } from "@/components/status-page"
import { AppSidebar } from "@/components/app-sidebar"
import { InteractionPage, TablePage, TypePage } from "@/components/capability-pages"
import { LoginPage } from "@/components/login-page"
import { Overview } from "@/components/overview"
import { SearchCommand } from "@/components/search-command"
import { UserMenu } from "@/components/user-menu"
import { PlatformOpenSource } from "@/components/platform-open-source"
import { Separator } from "@/components/ui/separator"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import JellyRadio from "@/components/JellyRadio"
import { ThemeToggle } from "@/components/theme-toggle"
import { TemplatesPage, type LeaveGuard } from "@/components/templates-page"
import { platformApi, PlatformApiError, type PlatformAccount } from "@/lib/platform-api"
import { ExhibitionsPage } from "@/components/exhibitions-page"
import { TaskOutputs } from "@/components/task-artifacts"
import { TaskProgressPage } from "@/components/task-progress-page"
import { ReviewsPage } from "@/components/reviews-page"
import { TaskApprovalWorkspace } from "@/components/task-requests"
import { PersonnelPage } from "@/components/personnel-page"
import { HubPage } from "@/components/hub-page"
import { KnowledgePage } from "@/components/knowledge-page"
import { CompetitivenessLedgerPage } from "@/components/competitiveness-ledger-page"

const ScorecardPage = lazy(() => import("@/components/scorecards/scorecard-page"))
const scorecardHash = () => /^#planning\/scorecards(?:\/([a-f0-9]{32}))?$/.exec(location.hash)
const DossierPage = lazy(() => import("@/components/dossier/dossier-page"))
const betaBookmark = () => location.hash.split("?")[0] === "#planning/dossier" || location.hash.startsWith("#planning/dossier/")
const researchHash = () => /^#planning\/research(?:[/?]|$)/.test(location.hash) || betaBookmark()
const canonicalResearch = () => betaBookmark() ? "#planning/research" : location.hash
const normalizeResearch = () => {
  // Beta IDs belong to a different database and must never resolve as formal IDs.
  if (canonicalResearch() !== location.hash) history.replaceState(null, "", canonicalResearch())
}
const ResearchPage = lazy(() => import("@/components/research-page").then(module => ({default:module.ResearchPage})))
const PlanningCenterPage = lazy(() => import("@/components/planning-center-page").then(module => ({default:module.PlanningCenterPage})))
const DataControlPage = lazy(() => import("@/components/data-control/data-control-page").then(module => ({default:module.DataControlPage})))

import type { ManagementDataset } from "@/components/management-center-page"
const ManagementCenterPage = lazy(() => import("@/components/management-center-page").then(module => ({default:module.ManagementCenterPage})))
type ModuleId = "planning" | "knowledge" | "ledger" | "capabilities" | "management" | "hub"
type PageId = `mgmt-${ManagementDataset}` | "scorecards" | "knowledge" | "ledger" | "hub" | "hub-workspace" | "hub-admin" | "outputs" | "approval-center" | "data-control" | "progress" | "reviews" | "research" | "planning-center" | "overview" | "table" | "interaction" | "type" | "status" | "templates" | "people" | "exhibitions" | "dashboard" | "retired"

const managementRoutes: Record<string, `mgmt-${ManagementDataset}`> = {
  "#management": "mgmt-annual",
  "#management/annual": "mgmt-annual",
  "#management/tasks": "mgmt-tasks",
  "#management/weekly": "mgmt-weekly",
  "#management/monthly": "mgmt-monthly",
  "#management/others": "mgmt-others",
}
function managementPageFromHash() {
  return managementRoutes[location.hash] ?? null
}

const knowledgeHash = (hash = location.hash) => hash === "#knowledge" || hash.startsWith("#knowledge/")
const ledgerHash = (hash = location.hash) => hash === "#ledger" || hash.startsWith("#ledger/")

function hubPageFromHash(hash: string): PageId | null {
  if (!hash.startsWith("#hub/")) return null
  const part = hash.slice(5)
  return part === "workspace" ? "hub-workspace" : part === "admin" ? "hub-admin" : "hub"
}

const modules: { id: ModuleId; label: string }[] = [
  { id: "planning", label: "产品企划中心" },
  { id: "knowledge", label: "知识库" },
  { id: "ledger", label: "竞争力台账" },
  { id: "hub", label: "AI能力广场" },
  { id: "management", label: "管理中心" },
  { id: "capabilities", label: "底层能力" },
]

// Keep the seven named redirects discoverable by the route index. Older
// controllers also emitted arbitrary fragments under the same namespace.
function retiredBookmark() {
  if (location.hash.startsWith("#ai/") &&
      ["worksite","collab","artifacts","templates","runner","stats","settings"].includes(location.hash.slice(4))) return true
  return /^#ai(?:$|[/?])/.test(location.hash)
}

export default function App() {
  const [account, setAccount] = useState<PlatformAccount | null>(null)
  const [signedIn, setSignedIn] = useState(false)
  const [moduleId, setModuleId] = useState<ModuleId>(managementPageFromHash() ? "management" : hubPageFromHash(location.hash) ? "hub" : ledgerHash() ? "ledger" : knowledgeHash() ? "knowledge" : location.hash.startsWith("#capabilities") ? "capabilities" : "planning")
  const [scorecardId, setScorecardId] = useState(() => scorecardHash()?.[1])
  const [researchRoute, setResearchRoute] = useState(canonicalResearch)
  const [pageId, setPageId] = useState<PageId>(ledgerHash() ? "ledger" : knowledgeHash() ? "knowledge" : managementPageFromHash() || hubPageFromHash(location.hash) || (location.hash.startsWith("#management/data-control") ? "data-control" : location.hash.startsWith("#capabilities/") && ["table","interaction","type","status"].includes(location.hash.slice(14)) ? location.hash.slice(14) as PageId : location.hash === "#capabilities" ? "table" : retiredBookmark() ? "retired" : (location.hash.startsWith("#planning/tasks") || location.hash.startsWith("#planning/progress")) ? "progress" : location.hash.startsWith("#planning/outputs") ? "outputs" : location.hash.startsWith("#planning/reviews") ? "reviews" : scorecardHash() ? "scorecards" : researchHash() ? "research" : (location.hash.startsWith("#planning/center") || location.hash.startsWith("#planning/projects")) ? "planning-center" : location.hash.startsWith("#planning/templates") ? "templates" : location.hash === "#planning/exhibitions" ? "exhibitions" : (location.hash === "#planning/dashboard" || location.hash === "#planning/overview" || location.hash === "#planning") ? "overview" : "overview"))
  const [reviewerId, setReviewerId] = useState<string | null>(null)
  const canReviewHub = !!account && (account.role === "admin" || reviewerId === account.id)
  useEffect(() => {
    if (!signedIn || !account || account.role === "admin") return
    let alive = true
    platformApi<{ can_review?: boolean }>("/platform/hub/session")
      .then(value => { if (alive) setReviewerId(value.can_review ? account.id : null) })
      .catch(() => { if (alive) setReviewerId(null) })
    return () => { alive = false }
  }, [signedIn, account])
  const [sessionError, setSessionError] = useState("")
  const sessionRequest = useRef(0)
  const leaveGuard = useRef<LeaveGuard | null>(null)
  const managingExit = useRef(false)
  const [syncingOutput, setSyncingOutput] = useState(false)
  const [workbench, setWorkbench] = useState(managementWorkbench)
  const bindAccount = useCallback((next: PlatformAccount | null) => {
    bindManagementAccount(next?.role === "admin" && !next.must_change_password ? next.id : undefined)
    setWorkbench(managementWorkbench())
    setReviewerId(null)
    setAccount(next)
    if (next && next.role !== "admin") {
      setModuleId(current => current === "management" ? "planning" : current)
      setPageId(current => current.startsWith("mgmt-") ? "overview" : current)
      if (managementPageFromHash()) history.replaceState(null, "", "#planning/overview")
    }
  }, [])
  const allowLeave = useCallback(async (destination?: string, returning = false) => {
    const scope = managementWorkbench()
    if (!scope) return !leaveGuard.current || await leaveGuard.current()
    if (managingExit.current) return false
    managingExit.current = true
    const from = location.hash
    try {
      if (leaveGuard.current && !await leaveGuard.current()) return false
      if (scope !== managementWorkbench() || from !== location.hash) return false
      if (returning && scope.versionId && scope.syncFormalOutput) {
        // Keep the saved revision stable while the optional output update is submitted.
        setSyncingOutput(true)
        await syncManagementOutput(scope)
        if (scope !== managementWorkbench() || from !== location.hash) return false
      }
      if (!destination || !managementRoute(scope, destination)) clearManagementWorkbench()
      setWorkbench(managementWorkbench())
      setSessionError("")
      return true
    } catch (error) {
      setSessionError((error as Error).message)
      return false
    } finally {
      managingExit.current = false
      setSyncingOutput(false)
    }
  }, [])
  useEffect(() => {
    if (!signedIn) return
    const sync = () => { void syncBusinessDraftCleanup().catch(() => {}) }
    sync()
    const timer = window.setInterval(sync, 20000)
    window.addEventListener('online', sync)
    return () => { window.clearInterval(timer); window.removeEventListener('online', sync) }
  }, [signedIn, account?.id])
  const registerGuard = useCallback((guard: LeaveGuard | null) => { leaveGuard.current = guard }, [])
  const refreshAccount = useCallback(async (reportFailure = false) => {
    const request = ++sessionRequest.current
    try {
      const next = await platformApi<PlatformAccount>('/platform/session')
      if (request !== sessionRequest.current) return
      bindAccount(next)
      setSignedIn(!next.must_change_password)
      if (next.role !== 'admin') setPageId(page => (page === 'people' || page === 'approval-center' || page === 'data-control' || page === 'hub-admin') ? 'overview' : page)
      setSessionError('')
    } catch (reason) {
      if (request !== sessionRequest.current) return
      if (reason instanceof PlatformApiError && reason.status === 401) { bindAccount(null); setSignedIn(false); setSessionError('') }
      else setSessionError('无法更新账号状态，请检查连接后重试。')
      if (reportFailure) throw reason
    }
  }, [bindAccount])
  useEffect(() => {
    let mounted = true
    queueMicrotask(() => { if (mounted) void refreshAccount() })
    return () => { mounted = false }
  }, [refreshAccount])
  useEffect(() => {
    const logout = async () => {
      if (managingExit.current || (leaveGuard.current && !await leaveGuard.current())) return
      try { await platformApi('/platform/logout', { method: 'POST' }); sessionRequest.current++; setSignedIn(false); bindAccount(null) }
      catch { setSessionError('退出失败，请重试') }
    }
    window.addEventListener('platform-logout-request', logout)
    return () => window.removeEventListener('platform-logout-request', logout)
  }, [bindAccount])

  useEffect(() => {
    if (location.hash.startsWith("#planning/projects")) {
      history.replaceState(null, "", "#planning/center")
    }
    if (pageId === "research") normalizeResearch()
    const followHash = async (event?: HashChangeEvent) => {
      const scope = managementWorkbench()
      const exiting = scope && !managementRoute(scope, location.hash)
      // A same-module hash listener must not unload the managed editor ahead of its guard.
      if (exiting) event?.stopImmediatePropagation()
      if (retiredBookmark() || (!event && pageId === "retired")) {
        if (!signedIn || !account) {
          setPageId("retired")
          return
        }
        if (!await allowLeave()) {
          if (event) history.replaceState(null, "", event.oldURL)
          return
        }
        if (account.modules.includes("bg")) {
          setModuleId("planning")
          setPageId("overview")
          history.replaceState(null, "", "#planning/overview")
        } else if (account.modules.includes("capabilities")) {
          setModuleId("capabilities")
          setPageId("table")
          history.replaceState(null, "", "#capabilities/table")
        }
        return
      }
      if (location.hash.startsWith("#planning/projects")) {
        history.replaceState(null, "", "#planning/center")
      }
      const capabilityPage = location.hash.startsWith("#capabilities/") && ["table","interaction","type","status"].includes(location.hash.slice(14)) ? location.hash.slice(14) as PageId : null
      const managementPage = managementPageFromHash()
      const knowledgePage = knowledgeHash() ? "knowledge" : null
      const ledgerPage = ledgerHash() ? "ledger" : null
      const next = (managementPage && account?.role === "admin" ? managementPage : null) || (hubPageFromHash(location.hash) === "hub-admin" && account?.role !== "admin" ? "overview" : hubPageFromHash(location.hash)) || ledgerPage || knowledgePage || (location.hash.startsWith("#management/data-control") ? (account?.role === "admin" ? "data-control" : "overview") : (capabilityPage || ((location.hash.startsWith("#planning/tasks") || location.hash.startsWith("#planning/progress")) ? "progress" : location.hash.startsWith("#planning/outputs") ? "outputs" : location.hash.startsWith("#planning/reviews") ? "reviews" : scorecardHash() ? "scorecards" : researchHash() ? "research" : (location.hash.startsWith("#planning/center") || location.hash.startsWith("#planning/projects")) ? "planning-center" : location.hash.startsWith("#planning/templates") ? "templates" : location.hash === "#planning/exhibitions" ? "exhibitions" : (location.hash === "#planning/dashboard" || location.hash === "#planning/overview" || location.hash === "#planning") ? "overview" : null)))
      if (!next) {
        if (exiting && event) history.replaceState(null, "", event.oldURL)
        return
      }
      if (!exiting && next === pageId && (next !== "scorecards" || scorecardId === scorecardHash()?.[1]) && (next !== "research" || researchRoute === location.hash)) return
      const requested = location.hash
      if (!await allowLeave(requested)) {
        if (event && requested === location.hash) history.replaceState(null, "", !scope && pageId === "research" ? researchRoute : event.oldURL)
        return
      }
      if (requested !== location.hash) return
      if (next === "research" || pageId === "research" || next === "scorecards" || pageId === "scorecards") {
        normalizeResearch()
        if (next === "research") setResearchRoute(location.hash)
        setScorecardId(scorecardHash()?.[1])
      }
      setModuleId(next.startsWith("mgmt-") ? "management" : next.startsWith("hub") ? "hub" : ledgerPage ? "ledger" : knowledgePage ? "knowledge" : capabilityPage ? "capabilities" : "planning")
      setPageId(next)
    }
    if (pageId === "retired" && signedIn) void followHash()
    window.addEventListener("hashchange", followHash, true)
    return () => window.removeEventListener("hashchange", followHash, true)
  }, [pageId, account, signedIn, researchRoute, scorecardId, allowLeave])

  const permittedModules = modules.filter(item => item.id === "management" ? account?.role === "admin" : item.id === "hub" || item.id === "knowledge" || item.id === "ledger" || !account || account.modules.includes(item.id === "planning" ? "bg" : item.id))
  if (!signedIn && pageId === "retired" && sessionError) {
    return <main className="grid gap-4 p-4"><p role="alert">{sessionError}</p><Button onClick={() => void refreshAccount()}>重试</Button></main>
  }
  if (!signedIn) {
    return <LoginPage onSuccess={next => { sessionRequest.current++; bindAccount(next); setSignedIn(true); if (next.role !== 'admin' && (pageId === 'people' || pageId === 'approval-center' || pageId === 'data-control' || pageId === 'hub-admin')) { setPageId('overview'); if (location.hash.startsWith('#management/data-control')) history.replaceState(null, '', '#planning/overview') } setSessionError('') }} />
  }

  if (!permittedModules.length) {
    return <main className="p-4"><p role="alert">当前账号没有可用模块，请联系管理员。</p><UserMenu account={account} /></main>
  }

  async function openModule(next: ModuleId) {
    if (!await allowLeave()) return
    setModuleId(next)
    setPageId(next === "management" ? "mgmt-annual" : next === "knowledge" ? "knowledge" : next === "ledger" ? "ledger" : next === "hub" ? "hub" : next === "planning" ? "overview" : "table")
    history.replaceState(null, "", next === "management" ? "#management/annual" : next === "knowledge" ? "#knowledge" : next === "ledger" ? "#ledger" : next === "hub" ? "#hub/square" : "#" + next)
  }
  async function openPage(id: string) {
    if (id === 'approval-center' && !canReviewHub) return
    if ((id === 'people' || id.startsWith('mgmt-') || id === 'data-control' || id === 'hub-admin') && account?.role !== 'admin') return
    if (id === "knowledge") {
      if (!await allowLeave()) return
      history.replaceState(null, "", "#knowledge")
      setModuleId("knowledge")
      setPageId("knowledge")
      return
    }
    if (id === "ledger") {
      if (!await allowLeave()) return
      history.replaceState(null, "", "#ledger")
      setModuleId("ledger")
      setPageId("ledger")
      return
    }
    const library = id === "scorecards" ? "#planning/scorecards" : "#planning/research"
    const from = location.hash
    if (id === "research" || id === "scorecards") {
      if (!account?.modules.includes("bg") || (id === "scorecards" && from === library)) return
      if (id === "research" && pageId === "research" && /^#planning\/research\/?(?:[?]|$)/.test(from)) return
    } else if (id === pageId && !workbench) return
    if (!await allowLeave()) return
    if (id === "research" || id === "scorecards") {
      if (from !== location.hash) return
      // Commit only after consent. No hashchange for the outgoing page to handle.
      history.pushState(null, "", library)
      setModuleId("planning")
      if (id === "research") setResearchRoute(library)
      else setScorecardId(undefined)
      setPageId(id)
      return
    }
    setPageId(id as PageId)
    if (id.startsWith("mgmt-")) {
      setModuleId("management")
      history.replaceState(null, "", "#management/" + id.slice(5))
    } else if (id === "data-control") { if (!location.hash.startsWith("#management/data-control")) history.replaceState(null, "", "#management/data-control/tasks") }
    else if (id === "templates") { if (!location.hash.startsWith("#planning/templates")) history.replaceState(null, "", "#planning/templates/research") }
    else if (id === "overview") history.replaceState(null, "", "#planning/overview")
    else if (id === "planning-center") history.replaceState(null, "", "#planning/center")
    else if (id === "outputs" || id === "progress" || id === "reviews" || id === "exhibitions" || id === "dashboard") history.replaceState(null, "", "#planning/" + (id === "progress" ? "tasks" : id))
    else if (id.startsWith("hub")) {
      setModuleId("hub")
      history.replaceState(null, "", "#hub/" + (id === "hub" ? "square" : id.slice(4)))
    }
    else if (["table","interaction","type","status"].includes(id)) history.replaceState(null, "", "#capabilities/" + id)
    else if (location.hash.startsWith("#planning/") || location.hash.startsWith("#management/")) history.replaceState(null, "", "#planning")
  }

  return (
    <TooltipProvider>
      <SidebarProvider>
        <AppSidebar canReviewHub={canReviewHub} moduleId={moduleId} activeId={pageId} onSelect={id => void openPage(id)} account={account} />
        <SidebarInset className="min-w-0">
          <header className="sticky top-0 z-20 flex min-h-16 shrink-0 flex-wrap items-center gap-2 border-b bg-background px-3 py-3 sm:gap-3 sm:px-4">
            <SidebarTrigger />
            <Separator orientation="vertical" className="hidden h-4 sm:block" />
            <div className="min-w-0 flex-1 overflow-x-auto px-2 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"><JellyRadio
              ariaLabel="模块"
              items={permittedModules.map((item) => ({ value: item.id, label: item.label }))}
              value={moduleId}
              onChange={(value) => openModule(value as ModuleId)}
              size="sm"
              chipColor="var(--muted)"
              activeColor="var(--primary)"
              textColor="var(--muted-foreground)"
              activeTextColor="var(--primary-foreground)"
            /></div>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <div className="hidden sm:block"><SearchCommand onSelect={id => void openPage(id)} admin={account?.role === "admin"} scorecards={account?.modules.includes("bg") ? () => void openPage("scorecards") : undefined} research={account?.modules.includes("bg") ? () => void openPage("research") : undefined} /></div>
              <ThemeToggle />
              <UserMenu account={account} />
            </div>
          </header>
          <main className="flex min-w-0 flex-1 flex-col gap-4 p-4" inert={syncingOutput} aria-busy={syncingOutput}>
            {account?.role === "admin" && workbench && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted p-3 text-sm" role="status">
                <span>管理员正在管理：{workbench.ownerName} · {workbench.versionId ? "历史版本修订" : "当前内容"}</span>
                <button className="rounded-md border bg-card px-3 py-1 text-sm" onClick={async () => {
                  if (!await allowLeave(undefined, true)) return
                  history.pushState(null, "", workbench.returnHash || "#management/data-control/tasks")
                  setPageId("data-control")
                }}>返回数据管控</button>
              </div>
            )}
            {sessionError ? <p role="alert" className="text-sm text-destructive">{sessionError}</p> : null}
            {(pageId === "overview" || pageId === "dashboard") && account ? <Overview key={account.id} owner={account.id}/> : null}
            {pageId === "table" ? <TablePage /> : null}
            {pageId === "interaction" ? <InteractionPage /> : null}
            {pageId === "type" ? <TypePage /> : null}
            {pageId === "status" ? <StatusPage /> : null}
            {pageId === "exhibitions" ? <ExhibitionsPage registerGuard={registerGuard} /> : null}
            {pageId.startsWith("mgmt-") && account?.role === "admin" ? <Suspense fallback={<p role="status">正在加载管理中心…</p>}><ManagementCenterPage key={account.id} page={pageId.slice(5) as ManagementDataset} /></Suspense> : null}
            {pageId === "progress" && account ? <TaskProgressPage key={account.id} account={account}/> : null}
            {pageId === "outputs" && account ? <TaskOutputs owner={account.id}/> : null}
            {pageId === "scorecards" && account && (account.modules.includes("bg") ?
              <Suspense fallback={<p role="status">正在加载竞品跑分表…</p>}>
                <ScorecardPage key={account.id + ":" + scorecardId} id={scorecardId} owner={account.id} refreshAccount={refreshAccount} registerGuard={registerGuard}/>
              </Suspense> : <p role="alert">当前账号没有企划模块权限。</p>)}
            {pageId === "research" && account ? account.modules.includes("bg") ?
              <Suspense fallback={<p role="status">正在加载调研工作台…</p>}>
                {account.role === "admin" && workbench?.kind === "research" ?
                  <ResearchPage account={account} registerGuard={registerGuard}/> :
                  <DossierPage key={account.id + ":" + researchRoute} account={account} hash={researchRoute} registerGuard={registerGuard}/>}
              </Suspense> : <p role="alert">当前账号没有企划模块权限。</p> : null}
            {pageId === "planning-center" && account ? <Suspense fallback={<p role="status">正在加载企划中心…</p>}><PlanningCenterPage key={workbench?.taskId || account.id} account={account} registerGuard={registerGuard}/></Suspense> : null}
            {pageId === "reviews" && account ? <ReviewsPage key={workbench?.taskId || account.id} account={account} registerGuard={registerGuard} /> : null}
            {pageId === "templates" ? <TemplatesPage account={account} registerGuard={registerGuard} /> : null}
            {pageId === "approval-center" && account && canReviewHub ? <TaskApprovalWorkspace key={account.id} account={account} /> : null}
            {pageId === "people" && account?.role === "admin" ? <PersonnelPage account={account} refreshAccount={refreshAccount} registerGuard={registerGuard} /> : null}
            {pageId === "knowledge" && account ? <KnowledgePage key={account.id} account={account} /> : null}
            {pageId === "ledger" && account ? <CompetitivenessLedgerPage key={account.id} /> : null}
            {pageId === "hub" && account ? <HubPage view="square" account={account} /> : null}
            {pageId === "hub-workspace" && account ? <HubPage view="workspace" account={account} /> : null}
            {pageId === "hub-admin" && account?.role === "admin" ? <HubPage view="admin" account={account} /> : null}
            {pageId === "data-control" && account?.role === "admin" ? <Suspense fallback={<p role="status">正在加载数据管控…</p>}><DataControlPage account={account} refreshAccount={refreshAccount} registerGuard={registerGuard} /></Suspense> : null}
          </main>
        </SidebarInset>
        <PlatformOpenSource />
        <ActionToastHost />
      </SidebarProvider>
    </TooltipProvider>
  )
}
