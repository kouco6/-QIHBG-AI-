import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, Layers, LayoutTemplate, Palette, Presentation } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { ProjectLibraryHeader } from '@capability-ui/project-library'
import { platformApi, type PlatformAccount } from '@/lib/platform-api'
import { managementWorkbench } from '@/lib/data-control-workbench'
import {
  PLANNING_CENTER_API,
  type PcChromeAsset,
  type PcMeta,
  type PcProjectDetail,
  type PcProjectSummary,
  type PcStyleLayout,
  type PcStylePack,
} from '@/lib/planning-center'
import { PlanningCenterLibrary } from './planning-center-library'
import { PlanningCenterPacks } from './planning-center-packs'
import { PlanningCenterLayouts } from './planning-center-layouts'
import { PlanningCenterChrome } from './planning-center-chrome'
import { PlanningCenterWorkspace } from './planning-center-workspace'
import type { LeaveGuard } from './templates-page'
import './planning-center.css'

type TopTab = 'projects' | 'assets'
type AssetSubTab = 'layouts' | 'themes' | 'chrome'

function initialNavFromHash(): { top: TopTab; sub: AssetSubTab } {
  const h = location.hash
  if (h === '#planning/center/themes' || h === '#planning/center/packs') return { top: 'assets', sub: 'themes' }
  if (h === '#planning/center/chrome') return { top: 'assets', sub: 'chrome' }
  if (h === '#planning/center/layouts' || h === '#planning/center/assets') return { top: 'assets', sub: 'layouts' }
  return { top: 'projects', sub: 'layouts' }
}

export function PlanningCenterPage({
  account,
  registerGuard,
}: {
  account: PlatformAccount
  registerGuard: (guard: LeaveGuard | null) => void
}) {
  const initNav = useMemo(() => initialNavFromHash(), [])
  const [topTab, setTopTab] = useState<TopTab>(initNav.top)
  const [assetSub, setAssetSub] = useState<AssetSubTab>(initNav.sub)
  const [previewPackId, setPreviewPackId] = useState<string>('')
  const [projects, setProjects] = useState<PcProjectSummary[]>([])
  const [packs, setPacks] = useState<PcStylePack[]>([])
  const [layouts, setLayouts] = useState<PcStyleLayout[]>([])
  const [sectionDefaults, setSectionDefaults] = useState<Record<string, string>>({})
  const [sectionOrders, setSectionOrders] = useState<Record<string, string[]>>({})
  const [chromeAssets, setChromeAssets] = useState<PcChromeAsset[]>([])
  const [meta, setMeta] = useState<PcMeta | null>(null)
  const [activeProject, setActiveProject] = useState<PcProjectDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refreshList = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [projRes, packRes, layRes, chromeRes, metaRes] = await Promise.all([
        platformApi<{ items: PcProjectSummary[] }>(`${PLANNING_CENTER_API}/projects?managed=1`),
        platformApi<{ items: PcStylePack[] }>(`${PLANNING_CENTER_API}/packs`),
        platformApi<{ items: PcStyleLayout[]; sectionDefaults?: Record<string, string>; sectionOrders?: Record<string, string[]> }>(`${PLANNING_CENTER_API}/layouts`),
        platformApi<{ items: PcChromeAsset[] }>(`${PLANNING_CENTER_API}/chrome`),
        platformApi<PcMeta>(`${PLANNING_CENTER_API}/meta`),
      ])
      setProjects(projRes.items)
      setPacks(packRes.items)
      setLayouts(layRes.items.filter(l => Boolean(l.smartSpec)))
      setSectionDefaults(layRes.sectionDefaults || metaRes.sectionDefaults || {})
      setSectionOrders(layRes.sectionOrders || metaRes.sectionOrders || {})
      setChromeAssets(chromeRes.items)
      setMeta(metaRes)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])

  const refreshAssetsOnly = useCallback(async () => {
    try {
      const [packRes, layRes, chromeRes] = await Promise.all([
        platformApi<{ items: PcStylePack[] }>(`${PLANNING_CENTER_API}/packs`),
        platformApi<{ items: PcStyleLayout[]; sectionDefaults?: Record<string, string>; sectionOrders?: Record<string, string[]> }>(`${PLANNING_CENTER_API}/layouts`),
        platformApi<{ items: PcChromeAsset[] }>(`${PLANNING_CENTER_API}/chrome`),
      ])
      setPacks(packRes.items)
      setLayouts(layRes.items.filter(l => Boolean(l.smartSpec)))
      if (layRes.sectionDefaults) setSectionDefaults(layRes.sectionDefaults)
      if (layRes.sectionOrders) setSectionOrders(layRes.sectionOrders)
      setChromeAssets(chromeRes.items)
    } catch {
      // Keep current assets on transient error
    }
  }, [])

  const openProject = useCallback(async (pid: string) => {
    const scope = managementWorkbench()
    setLoading(true)
    setError('')
    try {
      const detail = await platformApi<PcProjectDetail>(`${PLANNING_CENTER_API}/projects/${pid}`)
      if (scope !== managementWorkbench()) return
      setActiveProject(detail)
      history.replaceState(null, '', `#planning/center/${pid}`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshList()
  }, [refreshList])

  useEffect(() => {
    const follow = () => {
      const m = location.hash.match(/^#planning\/center\/([a-f0-9]{32})$/)
      if (m) {
        void openProject(m[1])
      } else if (location.hash === '#planning/center' || location.hash === '#planning/center/') {
        setActiveProject(null)
        void refreshList()
      }
    }
    follow()
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [openProject, refreshList])

  const activePacks = useMemo(() => packs.filter(p => p.status === 'active'), [packs])
  const activeLayouts = useMemo(() => layouts.filter(l => l.status === 'active' && l.enabled && Boolean(l.smartSpec)), [layouts])
  const activeChrome = useMemo(() => chromeAssets.filter(c => c.status === 'active'), [chromeAssets])
  const previewPack = useMemo(
    () => activePacks.find(p => p.id === previewPackId) || activePacks[0] || packs[0] || null,
    [activePacks, packs, previewPackId],
  )

  const goTop = (nextTop: TopTab, nextSub?: AssetSubTab) => {
    setTopTab(nextTop)
    const sub = nextSub || assetSub
    if (nextSub) setAssetSub(nextSub)
    const hash = nextTop === 'projects'
      ? '#planning/center'
      : sub === 'themes'
        ? '#planning/center/themes'
        : sub === 'chrome'
          ? '#planning/center/chrome'
          : '#planning/center/layouts'
    history.replaceState(null, '', hash)
  }

  if (activeProject) {
    return (
      <PlanningCenterWorkspace
        account={account}
        project={activeProject}
        activePacks={activePacks}
        activeLayouts={activeLayouts}
        sectionCatalog={meta?.sectionCatalog || []}
        sectionDefaults={sectionDefaults}
        sectionOrders={sectionOrders}
        activeChrome={activeChrome}
        canManageSharedPacks={!!meta?.canManageSharedPacks}
        onProjectChange={setActiveProject}
        onPacksChanged={refreshAssetsOnly}
        registerGuard={registerGuard}
        onBack={() => {
          if (managementWorkbench()) {
            location.hash = 'planning/center'
            return
          }
          setActiveProject(null)
          history.replaceState(null, '', '#planning/center')
          void refreshList()
        }}
      />
    )
  }

  return (
    <section className="pc-page" aria-label="企划中心">
      <ProjectLibraryHeader
        icon={<Presentation />}
        title="企划中心"
        description="统一管理产品企划项目、关联调研基线与多版本评审进度；新建、暂停与删除统一在「任务进度」发起。"
        actions={
          <Button variant="outline" onClick={() => { location.hash = 'planning/tasks?create=planning' }}>
            前往任务进度新建企划
            <ArrowRight className="size-4" />
          </Button>
        }
      />

      {/* 顶层精简为仅 2 个 Tab */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="pc-tabs" role="tablist" aria-label="企划中心主视图">
          <Button
            size="sm"
            role="tab"
            aria-selected={topTab === 'projects'}
            variant={topTab === 'projects' ? 'default' : 'ghost'}
            onClick={() => goTop('projects')}
          >
            <Presentation className="size-3.5" />
            企划项目 ({projects.length})
          </Button>
          <Button
            size="sm"
            role="tab"
            aria-selected={topTab === 'assets'}
            variant={topTab === 'assets' ? 'default' : 'ghost'}
            onClick={() => goTop('assets', 'layouts')}
          >
            <Layers className="size-3.5" />
            母版与版式库 ({layouts.length})
          </Button>
        </div>

        {/* 处于「母版与版式库」时展示轻量子导航 + 实时预览配色联动 */}
        {topTab === 'assets' ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center gap-1 rounded-lg border bg-card p-1" role="tablist" aria-label="母版与版式资产子视图">
              <button
                type="button"
                role="tab"
                aria-selected={assetSub === 'layouts'}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${assetSub === 'layouts' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'}`}
                onClick={() => goTop('assets', 'layouts')}
              >
                <Layers className="size-3.5" />
                内容版式 ({layouts.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={assetSub === 'themes'}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${assetSub === 'themes' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'}`}
                onClick={() => goTop('assets', 'themes')}
              >
                <Palette className="size-3.5" />
                配色主题 ({packs.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={assetSub === 'chrome'}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${assetSub === 'chrome' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'}`}
                onClick={() => goTop('assets', 'chrome')}
              >
                <LayoutTemplate className="size-3.5" />
                页眉与背景 ({chromeAssets.length})
              </button>
            </div>

            {assetSub === 'layouts' && activePacks.length > 0 ? (
              <div className="flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-1 text-[11px]" aria-label="切换预览配色">
                <span className="text-muted-foreground">预览配色</span>
                {activePacks.slice(0, 6).map(pk => {
                  const sw = `#${(pk.theme?.accentPrimary || '2B60FF').replace(/^#/, '')}`
                  const active = previewPack?.id === pk.id
                  return (
                    <button
                      key={pk.id}
                      type="button"
                      title={pk.name}
                      aria-label={`预览配色：${pk.name}`}
                      className={`size-4 rounded-full transition ${active ? 'ring-2 ring-primary ring-offset-1' : 'opacity-75 hover:opacity-100'}`}
                      style={{ backgroundColor: sw }}
                      onClick={() => setPreviewPackId(pk.id)}
                    />
                  )
                })}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {error ? <p role="alert" className="rounded-lg border border-destructive p-3 text-sm text-destructive">{error}</p> : null}

      {topTab === 'projects' ? (
        <PlanningCenterLibrary
          owner={account.id}
          items={projects}
          busy={loading}
          onOpen={pid => void openProject(pid)}
          onChanged={refreshList}
        />
      ) : assetSub === 'themes' ? (
        <PlanningCenterPacks
          account={account}
          packs={packs}
          canManageShared={!!meta?.canManageSharedPacks}
          onChanged={refreshList}
        />
      ) : assetSub === 'chrome' ? (
        <PlanningCenterChrome
          account={account}
          items={chromeAssets}
          activePacks={activePacks}
          canManageShared={!!meta?.canManageSharedPacks}
          onChanged={refreshList}
        />
      ) : (
        <PlanningCenterLayouts
          account={account}
          layouts={layouts}
          sectionCatalog={meta?.sectionCatalog || []}
          sectionDefaults={sectionDefaults}
          sectionOrders={sectionOrders}
          activePacks={activePacks}
          previewTheme={previewPack?.theme}
          canManageShared={!!meta?.canManageSharedPacks}
          onChanged={refreshList}
        />
      )}
    </section>
  )
}
