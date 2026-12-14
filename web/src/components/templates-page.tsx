import { PageHeader } from "@capability-ui/page-header"
import { SegmentedControl } from "@capability-ui/segmented-control"
import { LayoutTemplate as PlanningHomeIcon } from "lucide-react"
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import type { PlatformAccount } from "@/lib/platform-api"
import { ResearchTemplatesList } from "./research-templates-list"
import { PlanningDirectoryTemplatesList } from "./planning-directory-templates-list"
import "./templates-page.css"

const ResearchTemplateDetail = lazy(() =>
  import("./research-template-detail").then(module => ({ default: module.ResearchTemplateDetail })),
)
const PlanningDirectoryTemplateDetail = lazy(() =>
  import("./planning-directory-template-detail").then(module => ({ default: module.PlanningDirectoryTemplateDetail })),
)

export type LeaveGuard = () => Promise<boolean>

type TemplateRoute = {
  tab: "research" | "planning"
  itemId: string
  mode: "view" | "draft"
  versionId: string
}

function parseTemplateHash(hash: string): TemplateRoute {
  const [rawPath, rawQuery = ""] = hash.split("?")
  const params = new URLSearchParams(rawQuery)
  const mode: "view" | "draft" = params.get("mode") === "draft" ? "draft" : "view"
  const versionId = params.get("version") || ""
  const planningMatch = rawPath.match(/^#planning\/templates\/planning(?:\/([A-Za-z0-9_-]+))?$/)
  if (planningMatch) return { tab: "planning", itemId: planningMatch[1] || "", mode, versionId }
  const researchMatch = rawPath.match(/^#planning\/templates\/research(?:\/([A-Za-z0-9_-]+))?$/)
  if (researchMatch) return { tab: "research", itemId: researchMatch[1] || "", mode, versionId }
  return { tab: "research", itemId: "", mode: "view", versionId: "" }
}

function formatTemplateHash(route: TemplateRoute): string {
  const base = `#planning/templates/${route.tab}`
  if (!route.itemId) return base
  const params = new URLSearchParams()
  if (route.mode === "draft") params.set("mode", "draft")
  if (route.versionId) params.set("version", route.versionId)
  const qs = params.toString()
  return `${base}/${route.itemId}${qs ? `?${qs}` : ""}`
}

const templateCategories = [
  { value: "research", label: "调研模版" },
  { value: "planning", label: "企划模版" },
]

export function TemplatesPage({
  registerGuard,
  account,
}: {
  registerGuard: (guard: LeaveGuard | null) => void
  account?: PlatformAccount | null
}) {
  const canManage = account?.role === "admin"
  const [route, setRoute] = useState<TemplateRoute>(() => parseTemplateHash(location.hash))
  const [segmentReset, setSegmentReset] = useState(0)
  const routeRef = useRef(route)
  useEffect(() => {
    routeRef.current = route
  }, [route])

  const childGuard = useRef<LeaveGuard | null>(null)
  const registerChildGuard = useCallback((guard: LeaveGuard | null) => {
    childGuard.current = guard
  }, [])

  useEffect(() => {
    const wrapped: LeaveGuard = () => (childGuard.current ? childGuard.current() : Promise.resolve(true))
    registerGuard(wrapped)
    return () => registerGuard(null)
  }, [registerGuard])

  useEffect(() => {
    const sync = async () => {
      if (!location.hash.startsWith("#planning/templates")) return
      const next = parseTemplateHash(location.hash)
      const current = routeRef.current
      if (
        next.tab === current.tab &&
        next.itemId === current.itemId &&
        next.mode === current.mode &&
        next.versionId === current.versionId
      ) {
        return
      }
      if (childGuard.current && !(await childGuard.current())) {
        history.replaceState(null, "", formatTemplateHash(current))
        setSegmentReset(v => v + 1)
        return
      }
      setRoute(next)
    }
    window.addEventListener("hashchange", sync)
    return () => window.removeEventListener("hashchange", sync)
  }, [])

  const navigate = async (next: TemplateRoute) => {
    const current = routeRef.current
    if (
      next.tab === current.tab &&
      next.itemId === current.itemId &&
      next.mode === current.mode &&
      next.versionId === current.versionId
    ) {
      return
    }
    if (childGuard.current && !(await childGuard.current())) {
      setSegmentReset(v => v + 1)
      return
    }
    setRoute(next)
    history.replaceState(null, "", formatTemplateHash(next))
  }

  const categorySwitcher = (
    <SegmentedControl
      semantics="radiogroup"
      key={segmentReset}
      label="模版分类"
      options={templateCategories}
      value={route.tab}
      onChange={value =>
        void navigate({ tab: value as "research" | "planning", itemId: "", mode: "view", versionId: "" })
      }
    />
  )

  return (
    <div className="templates-shell capability-page min-w-0 flex-1" aria-label="模版管理工作区">
      {/* 进入详情页时隐藏外层「模版管理」大页头与分类栏，释放专注工作区 */}
      {!route.itemId ? (
        <div className="templates-heading">
          <PageHeader
            icon={<PlanningHomeIcon />}
            title="模版管理"
            description="管理调研与企划目录模版，分别处理版本维护、发布与启用应用。"
          />
        </div>
      ) : null}

      {route.tab === "planning" ? (
        route.itemId ? (
          <div className="templates-research-card min-w-0">
            <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">正在加载企划目录模版工作区…</p>}>
              <PlanningDirectoryTemplateDetail
                key={`${route.itemId}:${route.versionId}`}
                id={route.itemId}
                mode={route.mode}
                initialVersionId={route.versionId}
                canManage={canManage}
                registerGuard={registerChildGuard}
                onBack={() => void navigate({ tab: "planning", itemId: "", mode: "view", versionId: "" })}
                onMode={mode => {
                  const next: TemplateRoute = { tab: "planning", itemId: route.itemId, mode, versionId: "" }
                  setRoute(next)
                  history.replaceState(null, "", formatTemplateHash(next))
                }}
              />
            </Suspense>
          </div>
        ) : (
          <div className="templates-window min-w-0">
            <PlanningDirectoryTemplatesList
              canManage={canManage}
              categorySwitcher={categorySwitcher}
              onOpen={(id, mode, versionId) =>
                void navigate({
                  tab: "planning",
                  itemId: id,
                  mode: mode === "draft" ? "draft" : "view",
                  versionId: versionId || "",
                })
              }
            />
          </div>
        )
      ) : route.itemId ? (
        <div className="templates-research-card min-w-0">
          <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">正在加载调研模版编辑器…</p>}>
            <ResearchTemplateDetail
              key={`${route.itemId}:${route.versionId}`}
              id={route.itemId}
              mode={route.mode}
              initialVersionId={route.versionId}
              canManage={canManage}
              registerGuard={registerChildGuard}
              onBack={() => void navigate({ tab: "research", itemId: "", mode: "view", versionId: "" })}
              onMode={mode => {
                const next: TemplateRoute = { tab: "research", itemId: route.itemId, mode, versionId: "" }
                setRoute(next)
                history.replaceState(null, "", formatTemplateHash(next))
              }}
            />
          </Suspense>
        </div>
      ) : (
        <div className="templates-window min-w-0">
          <ResearchTemplatesList
            canManage={canManage}
            categorySwitcher={categorySwitcher}
            onOpen={(id, mode, versionId) =>
              void navigate({
                tab: "research",
                itemId: id,
                mode: mode === "draft" ? "draft" : "view",
                versionId: versionId || "",
              })
            }
          />
        </div>
      )}
    </div>
  )
}
