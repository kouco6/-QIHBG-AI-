import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"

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
import { AiPage, type AiPage as AiPageId } from "@/components/ai-page"
import { platformApi, PlatformApiError, type PlatformAccount } from "@/lib/platform-api"
import { ExhibitionsPage } from "@/components/exhibitions-page"
import { ProjectsPage } from "@/components/projects-page"
import { TaskOutputs } from "@/components/task-artifacts"
import { TaskProgressPage } from "@/components/task-progress-page"
import { ReviewsPage } from "@/components/reviews-page"
import { TaskApprovalWorkspace } from "@/components/task-requests"
import { PersonnelPage } from "@/components/personnel-page"
import { ManagementCenterPage, type ManagementDataset } from "@/components/management-center-page"

const ResearchPage = lazy(() => import("@/components/research-page").then(module => ({default:module.ResearchPage})))
const PlanningCenterPage = lazy(() => import("@/components/planning-center-page").then(module => ({default:module.PlanningCenterPage})))

type ModuleId = "planning" | "capabilities" | "ai" | "management"
type PageId = "outputs" | "approval-center" | "progress" | "reviews" | "research" | "planning-center" | "projects" | "overview" | "table" | "interaction" | "type" | "status" | "templates" | "people" | "exhibitions" | "dashboard" | `ai-${AiPageId}` | `mgmt-${ManagementDataset}`

const modules: { id: ModuleId; label: string }[] = [
  { id: "planning", label: "产品企划中心" },
  { id: "ai", label: "AI 调度中心" },
  { id: "capabilities", label: "底层能力" },
  { id: "management", label: "管理中心" },
]

export default function App() {
  const [aiAdmin, setAiAdmin] = useState(false)
  const [account, setAccount] = useState<PlatformAccount | null>(null)
  const [signedIn, setSignedIn] = useState(false)
  const [moduleId, setModuleId] = useState<ModuleId>(location.hash.startsWith("#management") ? "management" : location.hash.startsWith("#ai/") ? "ai" : location.hash.startsWith("#capabilities") ? "capabilities" : "planning")
  const [pageId, setPageId] = useState<PageId>(location.hash.startsWith("#management/") && ["annual","tasks","weekly","monthly","others"].includes(location.hash.slice(12)) ? ("mgmt-" + location.hash.slice(12)) as PageId : location.hash === "#management" ? "mgmt-annual" : location.hash.startsWith("#capabilities/") && ["table","interaction","type","status"].includes(location.hash.slice(14)) ? location.hash.slice(14) as PageId : location.hash === "#capabilities" ? "table" : location.hash.startsWith("#ai/") && ["worksite","collab","artifacts","templates","runner","stats","settings"].includes(location.hash.slice(4)) ? `ai-${location.hash.slice(4) as AiPageId}` : location.hash.startsWith("#ai/") ? "ai-worksite" : (location.hash.startsWith("#planning/tasks") || location.hash.startsWith("#planning/progress")) ? "progress" : location.hash.startsWith("#planning/outputs") ? "outputs" : location.hash.startsWith("#planning/reviews") ? "reviews" : location.hash.startsWith("#planning/research") ? "research" : location.hash.startsWith("#planning/center") ? "planning-center" : location.hash.startsWith("#planning/projects") ? "projects" : location.hash.startsWith("#planning/templates") ? "templates" : location.hash === "#planning/exhibitions" ? "exhibitions" : (location.hash === "#planning/dashboard" || location.hash === "#planning/overview" || location.hash === "#planning") ? "overview" : "overview")
  const [sessionError, setSessionError] = useState("")
  const leaveGuard = useRef<LeaveGuard | null>(null)
  const registerGuard = useCallback((guard: LeaveGuard | null) => { leaveGuard.current = guard }, [])
  const refreshAccount = useCallback(async () => {
    try {
      const next = await platformApi<PlatformAccount>('/platform/session')
      setAccount(next)
      setSignedIn(!next.must_change_password)
      if (next.role !== 'admin') {
        setPageId(page => (page === 'people' || page === 'approval-center' || page.startsWith('mgmt-')) ? 'overview' : page)
        setModuleId(module => module === 'management' ? 'planning' : module)
      }
      setSessionError('')
    } catch (reason) {
      if (reason instanceof PlatformApiError && reason.status === 401) { setAccount(null); setSignedIn(false) }
      else setSessionError('无法更新账号状态，请检查连接后重试。')
    }
  }, [])
  useEffect(() => { void platformApi<PlatformAccount>('/platform/session').then(account => { setAccount(account); setSignedIn(!account.must_change_password) }).catch(() => {}) }, [])
  useEffect(() => {
    const logout = async () => {
      if (leaveGuard.current && !await leaveGuard.current()) return
      try { await platformApi('/platform/logout', { method: 'POST' }); setSignedIn(false); setAccount(null) }
      catch { setSessionError('退出失败，请重试') }
    }
    window.addEventListener('platform-logout-request', logout)
    return () => window.removeEventListener('platform-logout-request', logout)
  }, [])

  useEffect(() => {
    const followHash = async () => {
      const capabilityPage = location.hash.startsWith("#capabilities/") && ["table","interaction","type","status"].includes(location.hash.slice(14)) ? location.hash.slice(14) as PageId : null
      const managementPage = location.hash.startsWith("#management/") && ["annual","tasks","weekly","monthly","others"].includes(location.hash.slice(12)) ? ("mgmt-" + location.hash.slice(12)) as PageId : null
      const next = capabilityPage || managementPage || ((location.hash.startsWith("#planning/tasks") || location.hash.startsWith("#planning/progress")) ? "progress" : location.hash.startsWith("#planning/outputs") ? "outputs" : location.hash.startsWith("#planning/reviews") ? "reviews" : location.hash.startsWith("#planning/research") ? "research" : location.hash.startsWith("#planning/center") ? "planning-center" : location.hash.startsWith("#planning/projects") ? "projects" : location.hash.startsWith("#planning/templates") ? "templates" : location.hash === "#planning/exhibitions" ? "exhibitions" : (location.hash === "#planning/dashboard" || location.hash === "#planning/overview" || location.hash === "#planning") ? "overview" : null)
      if (!next || next === pageId) return
      if (managementPage && account?.role !== "admin") { history.replaceState(null, "", "#planning/overview"); return }
      if (leaveGuard.current && !await leaveGuard.current()) { history.replaceState(null, "", pageId.startsWith("mgmt-") ? "#management/" + pageId.slice(5) : "#planning/" + pageId); return }
      setModuleId(capabilityPage ? "capabilities" : managementPage ? "management" : "planning")
      setPageId(next)
    }
    window.addEventListener("hashchange", followHash)
    return () => window.removeEventListener("hashchange", followHash)
  }, [pageId, account?.role])

  const selectAiPage = useCallback((page: AiPageId) => {
    setPageId(`ai-${page}`)
    history.replaceState(null, "", `#ai/${page}`)
  }, [])
  const permittedModules = modules.filter(item => !account || account.modules.includes(item.id === "planning" ? "bg" : item.id))
  useEffect(() => {
    if (signedIn) void platformApi<PlatformAccount>('/platform/session').then(setAccount).catch(() => setSignedIn(false))
  }, [signedIn])
  useEffect(() => {
    if (account && account.role !== "admin" && moduleId === "management") {
      setModuleId("planning"); setPageId("overview"); history.replaceState(null, "", "#planning/overview")
    }
  }, [account, moduleId])

  if (!signedIn) {
    return <LoginPage onSuccess={next => { setAccount(next); setSignedIn(true); if (next.role !== 'admin' && (pageId === 'people' || pageId === 'approval-center')) setPageId('overview'); setSessionError('') }} />
  }

  async function openModule(next: ModuleId) {
    if (leaveGuard.current && !await leaveGuard.current()) return
    setModuleId(next)
    setPageId(next === "ai" ? "ai-worksite" : next === "planning" ? "overview" : next === "management" ? "mgmt-annual" : "table")
    history.replaceState(null, "", next === "ai" ? "#ai/worksite" : next === "management" ? "#management/annual" : "#" + next)
  }
  async function openPage(id: string) {
    if ((id === 'people' || id === 'approval-center' || id.startsWith('mgmt-')) && account?.role !== 'admin') return
    if (id === pageId) return
    if (leaveGuard.current && !await leaveGuard.current()) return
    setPageId(id as PageId)
    if (id.startsWith("ai-")) history.replaceState(null, "", "#ai/" + id.slice(3))
    else if (id.startsWith("mgmt-")) history.replaceState(null, "", "#management/" + id.slice(5))
    else if (id === "templates") { if (!location.hash.startsWith("#planning/templates")) history.replaceState(null, "", "#planning/templates/research") }
    else if (id === "overview") history.replaceState(null, "", "#planning/overview")
    else if (id === "planning-center") history.replaceState(null, "", "#planning/center")
    else if (id === "outputs" || id === "progress" || id === "reviews" || id === "research" || id === "projects" || id === "exhibitions" || id === "dashboard") history.replaceState(null, "", "#planning/" + (id === "progress" ? "tasks" : id))
    else if (["table","interaction","type","status"].includes(id)) history.replaceState(null, "", "#capabilities/" + id)
    else if (location.hash.startsWith("#planning/")) history.replaceState(null, "", "#planning")
  }

  return (
    <TooltipProvider>
      <SidebarProvider>
        <AppSidebar aiAdmin={aiAdmin} moduleId={moduleId} activeId={pageId} onSelect={id => void openPage(id)} account={account} />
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
              <div className="hidden sm:block"><SearchCommand /></div>
              <ThemeToggle />
              <UserMenu account={account} />
            </div>
          </header>
          <main className={moduleId === "ai" && pageId.startsWith("ai-") ? "flex min-w-0 flex-1 flex-col" : "flex min-w-0 flex-1 flex-col gap-4 p-4"}>
            {sessionError ? <p role="alert" className="text-sm text-destructive">{sessionError}</p> : null}
            {moduleId === "ai" && pageId.startsWith("ai-") ? <AiPage page={pageId.slice(3) as AiPageId} onSelect={selectAiPage} onAdmin={setAiAdmin} registerGuard={registerGuard} /> : null}
            {(pageId === "overview" || pageId === "dashboard") && account ? <Overview key={account.id} owner={account.id}/> : null}
            {pageId === "table" ? <TablePage /> : null}
            {pageId === "interaction" ? <InteractionPage /> : null}
            {pageId === "type" ? <TypePage /> : null}
            {pageId === "status" ? <StatusPage /> : null}
            {pageId === "exhibitions" ? <ExhibitionsPage registerGuard={registerGuard} /> : null}
            {pageId === "progress" ? <TaskProgressPage /> : null}
            {pageId === "outputs" && account ? <TaskOutputs owner={account.id}/> : null}
            {pageId === "research" && account ? <Suspense fallback={<p role="status">正在加载调研编辑器…</p>}><ResearchPage account={account} registerGuard={registerGuard}/></Suspense> : null}
            {pageId === "planning-center" && account ? <Suspense fallback={<p role="status">正在加载企划中心…</p>}><PlanningCenterPage account={account} registerGuard={registerGuard}/></Suspense> : null}
            {pageId === "reviews" && account ? <ReviewsPage account={account} registerGuard={registerGuard} /> : null}
            {pageId === "projects" && account ? <ProjectsPage account={account} registerGuard={registerGuard} /> : null}
            {pageId === "templates" ? <TemplatesPage account={account} registerGuard={registerGuard} /> : null}
            {pageId === "approval-center" && account?.role === "admin" ? <TaskApprovalWorkspace /> : null}
            {pageId === "people" && account?.role === "admin" ? <PersonnelPage account={account} refreshAccount={refreshAccount} registerGuard={registerGuard} /> : null}
            {moduleId === "management" && account?.role === "admin" && pageId.startsWith("mgmt-") ? <ManagementCenterPage page={pageId.slice(5) as ManagementDataset} /> : null}
          </main>
        </SidebarInset>
        <PlatformOpenSource />
      </SidebarProvider>
    </TooltipProvider>
  )
}
