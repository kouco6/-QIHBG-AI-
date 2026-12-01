import { useCallback, useEffect, useMemo, useState } from 'react'
import { Layers, LayoutTemplate, Palette, Plus, Presentation } from 'lucide-react'
import { Button } from '@capability-ui/button'
import { ProjectLibraryHeader } from '@capability-ui/project-library'
import { platformApi, type PlatformAccount } from '@/lib/platform-api'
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
  const [archived, setArchived] = useState('0')
  const [projects, setProjects] = useState<PcProjectSummary[]>([])
  const [packs, setPacks] = useState<PcStylePack[]>([])
  const [layouts, setLayouts] = useState<PcStyleLayout[]>([])
  const [chromeAssets, setChromeAssets] = useState<PcChromeAsset[]>([])
  const [meta, setMeta] = useState<PcMeta | null>(null)
  const [activeProject, setActiveProject] = useState<PcProjectDetail | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const refreshList = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [projRes, packRes, layRes, chromeRes, metaRes] = await Promise.all([
        platformApi<{ items: PcProjectSummary[] }>(`${PLANNING_CENTER_API}/projects?archived=${archived}`),
        platformApi<{ items: PcStylePack[] }>(`${PLANNING_CENTER_API}/packs`),
        platformApi<{ items: PcStyleLayout[] }>(`${PLANNING_CENTER_API}/layouts`),
        platformApi<{ items: PcChromeAsset[] }>(`${PLANNING_CENTER_API}/chrome`),
        platformApi<PcMeta>(`${PLANNING_CENTER_API}/meta`),
      ])
      setProjects(projRes.items)
      setPacks(packRes.items)
      setLayouts(layRes.items.filter(l => Boolean(l.smartSpec)))
      setChromeAssets(chromeRes.items)
      setMeta(metaRes)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [archived])

  const refreshAssetsOnly = useCallback(async () => {
    try {
      const [packRes, layRes, chromeRes] = await Promise.all([
        platformApi<{ items: PcStylePack[] }>(`${PLANNING_CENTER_API}/packs`),
        platformApi<{ items: PcStyleLayout[] }>(`${PLANNING_CENTER_API}/layouts`),
        platformApi<{ items: PcChromeAsset[] }>(`${PLANNING_CENTER_API}/chrome`),
      ])
      setPacks(packRes.items)
      setLayouts(layRes.items.filter(l => Boolean(l.smartSpec)))
      setChromeAssets(chromeRes.items)
    } catch {
      // Keep current assets on transient error
    }
  }, [])

  const openProject = useCallback(async (pid: string) => {
    setLoading(true)
    setError('')
    try {
      const detail = await platformApi<PcProjectDetail>(`${PLANNING_CENTER_API}/projects/${pid}`)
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
    const m = location.hash.match(/^#planning\/center\/([a-f0-9]{32})$/)
    if (m) void openProject(m[1])
  }, [openProject])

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
        activeChrome={activeChrome}
        canManageSharedPacks={!!meta?.canManageSharedPacks}
        onProjectChange={setActiveProject}
        onPacksChanged={refreshAssetsOnly}
        registerGuard={registerGuard}
        onBack={() => {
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
        description="统一 1:1 弹性自适应引擎：先在「母版与版式库」配置通用版式、配色与页眉，再在「企划项目」中个性化成稿并一键导出原生 .pptx。"
        actions={
          <Button onClick={() => { goTop('projects'); setCreateOpen(true) }}>
            <Plus className="size-4" />
            新建企划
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
          items={projects}
          archived={archived}
          onArchivedChange={setArchived}
          busy={loading}
          meta={meta}
          activePacks={activePacks}
          onOpen={pid => void openProject(pid)}
          onChanged={refreshList}
          createOpen={createOpen}
          onCreateOpenChange={setCreateOpen}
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
          activePacks={activePacks}
          previewTheme={previewPack?.theme}
          canManageShared={!!meta?.canManageSharedPacks}
          onChanged={refreshList}
        />
      )}
    </section>
  )
}
