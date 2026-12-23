import {
  ChartColumn, BookOpen, CalendarDays,
  ClipboardCheck,
  Database,
  LayoutDashboard,
  LayoutTemplate,
  ListChecks,
  Package,
  Presentation,
  Search,
  Sparkles,
  Table2,
  Type,
  Users, Boxes, ShieldCheck,
  type LucideIcon,
} from "lucide-react"

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar"
import { UserMenu } from "@/components/user-menu"
import type { PlatformAccount } from "@/lib/platform-api"

const planningItems = [
  { id: "progress", title: "任务进度", icon: ListChecks },
  { id: "research", title: "调研中心", icon: Search },
  { id: "dossier", title: "调研工作台（内测）", icon: BookOpen },
  { id: "scorecards", title: "竞品跑分表", icon: ChartColumn },
  { id: "planning-center", title: "企划中心", icon: Presentation },
  { id: "reviews", title: "评审项目", icon: ClipboardCheck },
  { id: "exhibitions", title: "展会情况", icon: CalendarDays },
  { id: "templates", title: "模版管理", icon: LayoutTemplate },
  { id: "outputs", title: "产出管理", icon: Package },
  { id: "overview", title: "数据总览", icon: LayoutDashboard },
  { id: "hub", title: "能力广场", icon: Package },
  { id: "hub-workspace", title: "我的工作台", icon: Boxes },
]

const capabilityItems = [
  { id: "table", title: "表格组件", icon: Table2 },
  { id: "interaction", title: "交互组件", icon: Sparkles },
  { id: "type", title: "文字", icon: Type },
  { id: "status", title: "状态栏", icon: ListChecks },
]

export function AppSidebar({
  moduleId,
  activeId,
  onSelect,
  account,
}: {
  moduleId: "planning" | "capabilities"
  account: PlatformAccount | null
  activeId: string
  onSelect: (id: string) => void
}) {
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" className="pointer-events-none">
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">
                企
              </span>
              <span className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">企划设计BG平台</span>
                <span className="truncate text-xs text-sidebar-foreground/80">{moduleId === "planning" ? "产品企划中心" : "底层能力"}</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarMenuList
          label={moduleId === "planning" ? "业务菜单" : "底层能力"}
          items={moduleId === "planning" ? planningItems.filter(item => (item.id !== "dossier" && item.id !== "scorecards") || account?.modules.includes("bg")) : capabilityItems}
          activeId={activeId}
          onSelect={onSelect}
        />
        {account?.role === "admin" && <SidebarMenuList label="工作空间管理" items={[{ id: "people", title: "人员管理", icon: Users }, { id: "approval-center", title: "审核中心", icon: ClipboardCheck }, { id: "data-control", title: "数据管控", icon: Database }, { id: "hub-admin", title: "能力库管理", icon: ShieldCheck }]} activeId={activeId} onSelect={onSelect} />}
      </SidebarContent>
      <SidebarFooter>
        <UserMenu compact account={account} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

function SidebarMenuList({
  label,
  items,
  activeId,
  onSelect,
}: {
  label: string
  items: { id: string; title: string; icon: LucideIcon }[]
  activeId: string
  onSelect: (id: string) => void
}) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel className="mb-1">{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-2">
          {items.map((item) => (
            <SidebarMenuItem key={item.id}>
              <SidebarMenuButton
                className="h-9"
                isActive={item.id === activeId}
                tooltip={item.title}
                onClick={item.id.startsWith("hub") || item.id === "progress" || item.id === "outputs" || item.id === "reviews" || item.id === "research" || item.id === "dossier" || item.id === "scorecards" || item.id === "planning-center" || item.id === "overview" || item.id === "templates" || item.id === "exhibitions" || item.id === "dashboard" || item.id === "people" || item.id === "approval-center" || item.id === "data-control" || label === "底层能力" ? () => onSelect(item.id) : undefined}
              >
                <item.icon />
                <span>{item.title}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
