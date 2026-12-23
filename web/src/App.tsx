import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@capability-ui/button"
import { ActionToastHost } from "@capability-ui/action-toast"
import { managementWorkbench, closeManagementWorkbench } from "@/lib/data-control-workbench"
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

type ModuleId = "planning" | "capabilities"
type PageId = "scorecards" | "hub" | "hub-workspace" | "hub-admin" | "outputs" | "approval-center" | "data-control" | "progress" | "reviews" | "research" | "planning-center" | "overview" | "table" | "interaction" | "type" | "status" | "templates" | "people" | "exhibitions" | "dashboard" | "retired"

function hubPageFromHash(hash: string): PageId | null {
  if (!hash.startsWith("#hub/")) return null
  const part = hash.slice(5)
  return part === "workspace" ? "hub-workspace" : part === "admin" ? "hub-admin" : "hub"
}

const modules: { id: ModuleId; label: string }[] = [
  { id: "planning", label: "产品企划中心" },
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
  const [moduleId, setModuleId] = useState<ModuleId>(location.hash.startsWith("#capabilities") ? "capabilities" : "planning")
  const [scorecardId, setScorecardId] = useState(() => scorecardHash()?.[1])
  const [researchRoute, setResearchRoute] = useState(canonicalResearch)
  const [pageId, setPageId] = useState<PageId>(hubPageFromHash(location.hash) || (location.hash.startsWith("#management/data-control") ? "data-control" : location.hash.startsWith("#capabilities/") && ["table","interaction","type","status"].includes(location.hash.slice(14)) ? location.hash.slice(14) as PageId : location.hash === "#capabilities" ? "table" : retiredBookmark() ? "retired" : (location.hash.startsWith("#planning/tasks") || location.hash.startsWith("#planning/progress")) ? "progress" : location.hash.startsWith("#planning/outputs") ? "outputs" : location.hash.startsWith("#planning/reviews") ? "reviews" : scorecardHash() ? "scorecards" : researchHash() ? "research" : (location.hash.startsWith("#planning/center") || location.hash.startsWith("#planning/projects")) ? "planning-center" : location.hash.startsWith("#planning/templates") ? "templates" : location.hash === "#planning/exhibitions" ? "exhibitions" : (location.hash === "#planning/dashboard" || location.hash === "#planning/overview" || location.hash === "#planning") ? "overview" : "overview"))
  const [sessionError, setSessionError] = useState("")
  const sessionRequest = useRef(0)
  const leaveGuard = useRef<LeaveGuard | null>(null)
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
      setAccount(next)
      setSignedIn(!next.must_change_password)
      if (next.role !== 'admin') setPageId(page => (page === 'people' || page === 'approval-center' || page === 'data-control' || page === 'hub-admin') ? 'overview' : page)
      setSessionError('')
    } catch (reason) {
      if (request !== sessionRequest.current) return
      if (reason instanceof PlatformApiError && reason.status === 401) { setAccount(null); setSignedIn(false); setSessionError('') }
      else setSessionError('无法更新账号状态，请检查连接后重试。')
      if (reportFailure) throw reason
    }
  }, [])
  useEffect(() => {
    let mounted = true
    queueMicrotask(() => { if (mounted) void refreshAccount() })
    return () => { mounted = false }
  }, [refreshAccount])
  useEffect(() => {
    const logout = async () => {
      if (leaveGuard.current && !await leaveGuard.current()) return
      try { await platformApi('/platform/logout', { method: 'POST' }); sessionRequest.current++; setSignedIn(false); setAccount(null) }
      catch { setSessionError('退出失败，请重试') }
    }
    window.addEventListener('platform-logout-request', logout)
    return () => window.removeEventListener('platform-logout-request', logout)
  }, [])

  useEffect(() => {
    if (location.hash.startsWith("#planning/projects")) {
      history.replaceState(null, "", "#planning/center")
    }
    if (pageId === "research") normalizeResearch()
    const followHash = async (event?: HashChangeEvent) => {
      if (retiredBookmark() || (!event && pageId === "retired")) {
        if (!signedIn || !account) {
          setPageId("retired")
          return
        }
        if (leaveGuard.current && !await leaveGuard.current()) {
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
      const next = (hubPageFromHash(location.hash) === "hub-admin" && account?.role !== "admin" ? "overview" : hubPageFromHash(location.hash)) || (location.hash.startsWith("#management/data-control") ? (account?.role === "admin" ? "data-control" : "overview") : (capabilityPage || ((location.hash.startsWith("#planning/tasks") || location.hash.startsWith("#planning/progress")) ? "progress" : location.hash.startsWith("#planning/outputs") ? "outputs" : location.hash.startsWith("#planning/reviews") ? "reviews" : scorecardHash() ? "scorecards" : researchHash() ? "research" : (location.hash.startsWith("#planning/center") || location.hash.startsWith("#planning/projects")) ? "planning-center" : location.hash.startsWith("#planning/templates") ? "templates" : location.hash === "#planning/exhibitions" ? "exhibitions" : (location.hash === "#planning/dashboard" || location.hash === "#planning/overview" || location.hash === "#planning") ? "overview" : null)))
      if (!next || (next === pageId && (next !== "scorecards" || scorecardId === scorecardHash()?.[1]) && (next !== "research" || researchRoute === location.hash))) return
      if (next === "research" || pageId === "research" || next === "scorecards" || pageId === "scorecards") {
        const requested = location.hash
        if (leaveGuard.current && !await leaveGuard.current()) {
          if (event) history.replaceState(null, "", pageId === "research" ? researchRoute : event.oldURL)
          return
        }
        if (requested !== location.hash) return
        normalizeResearch()
        if (next === "research") setResearchRoute(location.hash)
        setScorecardId(scorecardHash()?.[1])
        setModuleId(capabilityPage ? "capabilities" : "planning")
        setPageId(next)
        return
      }
      if (leaveGuard.current && !await leaveGuard.current()) { history.replaceState(null, "", pageId === "data-control" ? "#management/data-control/tasks" : "#planning/" + pageId); return }
      setModuleId(capabilityPage ? "capabilities" : "planning")
      setPageId(next)
    }
    if (pageId === "retired" && signedIn) void followHash()
    window.addEventListener("hashchange", followHash)
    return () => window.removeEventListener("hashchange", followHash)
  }, [pageId, account, signedIn, researchRoute, scorecardId])

  const permittedModules = modules.filter(item => !account || account.modules.includes(item.id === "planning" ? "bg" : item.id))
  if (!signedIn && pageId === "retired" && sessionError) {
    return <main className="grid gap-4 p-4"><p role="alert">{sessionError}</p><Button onClick={() => void refreshAccount()}>重试</Button></main>
  }
  if (!signedIn) {
    return <LoginPage onSuccess={next => { sessionRequest.current++; setAccount(next); setSignedIn(true); if (next.role !== 'admin' && (pageId === 'people' || pageId === 'approval-center' || pageId === 'data-control' || pageId === 'hub-admin')) { setPageId('overview'); if (location.hash.startsWith('#management/data-control')) history.replaceState(null, '', '#planning/overview') } setSessionError('') }} />
  }

  if (!permittedModules.length) {
    return <main className="p-4"><p role="alert">当前账号没有可用模块，请联系管理员。</p><UserMenu account={account} /></main>
  }

  async function openModule(next: ModuleId) {
    if (leaveGuard.current && !await leaveGuard.current()) return
    setModuleId(next)
    setPageId(next === "planning" ? "overview" : "table")
    history.replaceState(null, "", "#" + next)
  }
  async function openPage(id: string) {
    if ((id === 'people' || id === 'approval-center' || id === 'data-control' || id === 'hub-admin') && account?.role !== 'admin') return
    const library = id === "scorecards" ? "#planning/scorecards" : "#planning/research"
    const from = location.hash
    if (id === "research" || id === "scorecards") {
      if (!account?.modules.includes("bg") || (id === "scorecards" && from === library)) return
      if (id === "research" && pageId === "research" && /^#planning\/research\/?(?:[?]|$)/.test(from)) return
    } else if (id === pageId) return
    if (leaveGuard.current && !await leaveGuard.current()) return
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
    if (id === "data-control") { if (!location.hash.startsWith("#management/data-control")) history.replaceState(null, "", "#management/data-control/tasks") }
    else if (id === "templates") { if (!location.hash.startsWith("#planning/templates")) history.replaceState(null, "", "#planning/templates/research") }
    else if (id === "overview") history.replaceState(null, "", "#planning/overview")
    else if (id === "planning-center") history.replaceState(null, "", "#planning/center")
    else if (id === "outputs" || id === "progress" || id === "reviews" || id === "exhibitions" || id === "dashboard") history.replaceState(null, "", "#planning/" + (id === "progress" ? "tasks" : id))
    else if (id.startsWith("hub")) history.replaceState(null, "", "#hub/" + (id === "hub" ? "square" : id.slice(4)))
    else if (["table","interaction","type","status"].includes(id)) history.replaceState(null, "", "#capabilities/" + id)
    else if (location.hash.startsWith("#planning/") || location.hash.startsWith("#management/")) history.replaceState(null, "", "#planning")
  }

  return (
    <TooltipProvider>
      <SidebarProvider>
        <AppSidebar moduleId={moduleId} activeId={pageId} onSelect={id => void openPage(id)} account={account} />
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
              <div className="hidden sm:block"><SearchCommand scorecards={account?.modules.includes("bg") ? () => void openPage("scorecards") : undefined} research={account?.modules.includes("bg") ? () => void openPage("research") : undefined} /></div>
              <ThemeToggle />
              <UserMenu account={account} />
            </div>
          </header>
          <main className="flex min-w-0 flex-1 flex-col gap-4 p-4">
            {account?.role === "admin" && managementWorkbench() && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted p-3 text-sm" role="status">
                <span>管理员正在管理：{managementWorkbench()?.ownerName} · {managementWorkbench()?.versionId ? "历史版本修订" : "当前内容"}</span>
                <button className="rounded-md border bg-card px-3 py-1 text-sm" onClick={() => void closeManagementWorkbench().catch(error => setSessionError(String(error.message)))}>返回数据管控</button>
              </div>
            )}
            {sessionError ? <p role="alert" className="text-sm text-destructive">{sessionError}</p> : null}
            {(pageId === "overview" || pageId === "dashboard") && account ? <Overview key={account.id} owner={account.id}/> : null}
            {pageId === "table" ? <TablePage /> : null}
            {pageId === "interaction" ? <InteractionPage /> : null}
            {pageId === "type" ? <TypePage /> : null}
            {pageId === "status" ? <StatusPage /> : null}
            {pageId === "exhibitions" ? <ExhibitionsPage registerGuard={registerGuard} /> : null}
            {pageId === "progress" && account ? <TaskProgressPage key={account.id} account={account}/> : null}
            {pageId === "outputs" && account ? <TaskOutputs owner={account.id}/> : null}
            {pageId === "scorecards" && account && (account.modules.includes("bg") ?
              <Suspense fallback={<p role="status">正在加载竞品跑分表…</p>}>
                <ScorecardPage key={account.id + ":" + scorecardId} id={scorecardId} owner={account.id} refreshAccount={refreshAccount} registerGuard={registerGuard}/>
              </Suspense> : <p role="alert">当前账号没有企划模块权限。</p>)}
            {pageId === "research" && account ? account.modules.includes("bg") ?
              <Suspense fallback={<p role="status">正在加载调研工作台…</p>}>
                {account.role === "admin" && managementWorkbench()?.kind === "research" ?
                  <ResearchPage account={account} registerGuard={registerGuard}/> :
                  <DossierPage key={account.id + ":" + researchRoute} account={account} hash={researchRoute} registerGuard={registerGuard}/>}
              </Suspense> : <p role="alert">当前账号没有企划模块权限。</p> : null}
            {pageId === "planning-center" && account ? <Suspense fallback={<p role="status">正在加载企划中心…</p>}><PlanningCenterPage account={account} registerGuard={registerGuard}/></Suspense> : null}
            {pageId === "reviews" && account ? <ReviewsPage account={account} registerGuard={registerGuard} /> : null}
            {pageId === "templates" ? <TemplatesPage account={account} registerGuard={registerGuard} /> : null}
            {pageId === "approval-center" && account?.role === "admin" ? <TaskApprovalWorkspace /> : null}
            {pageId === "people" && account?.role === "admin" ? <PersonnelPage account={account} refreshAccount={refreshAccount} registerGuard={registerGuard} /> : null}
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
