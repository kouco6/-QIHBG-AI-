import {
  BarChart3,
  CalendarDays,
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
  Bot, Workflow, Users, Monitor, Settings2, Boxes,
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
  { id: "planning-center", title: "企划中心", icon: Presentation },
  { id: "reviews", title: "评审项目", icon: ClipboardCheck },
  { id: "exhibitions", title: "展会情况", icon: CalendarDays },
  { id: "templates", title: "模版管理", icon: LayoutTemplate },
  { id: "outputs", title: "产出管理", icon: Package },
  { id: "overview", title: "数据总览", icon: LayoutDashboard },
]

const hubItems = [
  { id: "hub", title: "能力广场", icon: Package },
  { id: "hub-workspace", title: "个人资产", icon: Boxes },
]

const capabilityItems = [
  { id: "table", title: "表格组件", icon: Table2 },
  { id: "interaction", title: "交互组件", icon: Sparkles },
  { id: "type", title: "文字", icon: Type },
  { id: "status", title: "状态栏", icon: ListChecks },
]

const aiItems = [
  { id: "ai-worksite", title: "任务执行", icon: Workflow },
  { id: "ai-collab", title: "协作", icon: Users },
  { id: "ai-artifacts", title: "产出库", icon: Package },
  { id: "ai-templates", title: "工作方法", icon: LayoutTemplate },
  { id: "ai-runner", title: "执行器", icon: Monitor },
  { id: "ai-stats", title: "统计", icon: BarChart3 },
  { id: "ai-settings", title: "设置", icon: Settings2 },
]

export function AppSidebar({
  moduleId,
  activeId,
  onSelect,
  aiAdmin = false,
  account,
  canReviewHub = false,
}: {
  moduleId: "planning" | "hub" | "capabilities" | "ai"
  aiAdmin?: boolean
  account: PlatformAccount | null
  canReviewHub?: boolean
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
                {moduleId === "ai" ? <Bot className="size-5" /> : moduleId === "hub" ? <Package className="size-5" /> : "企"}
              </span>
              <span className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-semibold">企划设计BG平台</span>
                <span className="truncate text-xs text-sidebar-foreground/80">{moduleId === "hub" ? "AI能力广场" : moduleId === "ai" ? "AI 调度中心" : moduleId === "planning" ? "产品企划中心" : "底层能力"}</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarMenuList
          label={moduleId === "hub" ? "AI能力广场" : moduleId === "ai" ? "AI 调度中心" : moduleId === "planning" ? "业务菜单" : "底层能力"}
          items={moduleId === "hub" ? hubItems : moduleId === "ai" ? aiItems.filter(item => item.id !== "ai-stats" || aiAdmin) : moduleId === "planning" ? planningItems : capabilityItems}
          activeId={activeId}
          onSelect={onSelect}
        />
        {account?.role === "admin" && <SidebarMenuList label="工作空间管理" items={[{ id: "people", title: "人员管理", icon: Users }, { id: "approval-center", title: "审核中心", icon: ClipboardCheck }, { id: "data-control", title: "数据管控", icon: Database }]} activeId={activeId} onSelect={onSelect} />}
        {account?.role !== "admin" && canReviewHub && <SidebarMenuList label="工作空间管理" items={[{ id: "approval-center", title: "审核中心", icon: ClipboardCheck }]} activeId={activeId} onSelect={onSelect} />}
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
                onClick={item.id.startsWith("hub") || item.id.startsWith("ai-") || item.id === "progress" || item.id === "outputs" || item.id === "reviews" || item.id === "research" || item.id === "planning-center" || item.id === "overview" || item.id === "templates" || item.id === "exhibitions" || item.id === "dashboard" || item.id === "people" || item.id === "approval-center" || item.id === "data-control" || label === "底层能力" ? () => onSelect(item.id) : undefined}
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
