import { SegmentedControl } from '@capability-ui/segmented-control'
import { ArrowLeft, ArrowRight, Bell, ClipboardList, FolderTree, History, KanbanSquare, Search, Table2, X } from 'lucide-react'
import { TaskBoard, TaskColumn, SortableTask } from '@capability-ui/task-board'
import { TaskCard } from '@capability-ui/task-card'
import { FacetedFilter } from '@capability-ui/faceted-filter'
import { useState } from "react"

import { Button } from "@capability-ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@capability-ui/card"

import { Badge } from "@capability-ui/badge"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@capability-ui/input-group"
import { PageHeader } from "@capability-ui/page-header"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@capability-ui/tabs"
import { foundationComponents } from "@capability-ui/catalog"
import { Switch } from "@capability-ui/switch"
import { Input } from "@capability-ui/input"
import { Select } from "@capability-ui/select"
import { FormField, FormSection } from "@capability-ui/form-field"
import { AlertBanner, type AlertBannerTone } from "@capability-ui/alert-banner"
import { EmptyState } from "@capability-ui/empty-state"
import { ConfirmDialog } from "@capability-ui/confirm-dialog"
import { DetailDrawer } from "@capability-ui/detail-drawer"
import { MetricCard, MetricGrid } from "@capability-ui/metric-card"
import { ListPageShell, SplitWorkspaceShell } from "@capability-ui/page-shell"
import { Checkbox } from "@capability-ui/checkbox"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@capability-ui/table"
import { StatusBadge } from "@capability-ui/status-badge"
import { statusLabel } from "@capability-ui/status-catalog"
import { DataTable, type DataColumn } from "@capability-table/data-table"

const sample = "产品企划中心　底层能力　0123456789　The quick brown fox"

const fonts = [
  {
    name: "Noto Sans SC",
    tag: "离线内置 · 当前正文",
    meta: "SIL Open Font License 1.1 · 字重 400 / 500 / 700 · 简体中文与拉丁字母",
    family: '"Noto Sans SC", sans-serif',
  },
  {
    name: "MiSans",
    tag: "离线内置 · 后备",
    meta: "小米 MiSans 可变字体子集 · 平台已随包安装",
    family: '"MiSans", sans-serif',
  },
  {
    name: "PingFang SC",
    tag: "系统字体 · 后备",
    meta: "苹方。只使用本机已安装的字体，不把字体文件放进平台。",
    family: '"PingFang SC", sans-serif',
  },
  {
    name: "Microsoft YaHei",
    tag: "系统字体 · 后备",
    meta: "微软雅黑。Windows 上没有前三种字体时使用。",
    family: '"Microsoft YaHei", sans-serif',
  },
]

export function TypePage() {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">文字</h1>
        <p className="text-sm text-muted-foreground">平台当前支持的字体</p>
      </div>
      <p className="text-sm text-muted-foreground">
        正文优先使用离线安装的 Noto Sans SC。后面的字体只在缺字时接上。
      </p>
      <div className="grid gap-4">
        {fonts.map((font) => (
          <Card key={font.name}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between gap-3">
                {font.name}
                <span className="text-xs font-normal text-muted-foreground">{font.tag}</span>
              </CardTitle>
              <CardDescription>{font.meta}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-base" style={{ fontFamily: font.family }}>
                {sample}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}

const columns = ["勾选", "名称", "说明", "金额", "占比", "日期", "等级", "链接", "测算"]
const rows = [
  ["", "建筑资质甲", "可原位修改的短说明。", "1,280.50", "12.5%", "2026-06-30", "高", "https://example.com/a", "36"],
  ["", "安全生产许可", "长文本在格内换行。", "860.00", "8%", "2027-01-15", "中", "https://example.com/b", "21"],
  ["", "行业认证", "测算列由调用方传入，表内不能改。", "240.00", "3%", "2026-12-01", "待核实", "https://example.com/c", "9"],
  ["", "检测报告", "", "", "", "", "低", "", ""],
]
const listDemo = [{ id: "one", name: "基础组件复用", category: "组件规范" }, { id: "two", name: "旧平台字段保留", category: "迁移规范" }, { id: "three", name: "浅深主题一致", category: "视觉规范" }]
const listColumns: DataColumn<typeof listDemo[number]>[] = [
  { id: "name", title: "名称", hideable: false, value: row => row.name, cell: row => row.name },
  { id: "category", title: "分类", value: row => row.category, cell: row => row.category },
]

export function TablePage() {
  const [focused, setFocused] = useState(false)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">表格组件</h1>
          <p className="text-sm text-muted-foreground">临时演示 · 可导出保留结果</p>
        </div>
        <Button variant="outline" onClick={() => setFocused((value) => !value)}>
          {focused ? "退出专注" : "专注表格"}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2" aria-label="表格操作">
        <Button variant="outline">导入 CSV</Button>
        <Button variant="outline">导入 Excel</Button>
        <Button variant="outline">导出 CSV</Button>
        <Button variant="outline">导出 Excel</Button>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>记录</CardTitle>
          <CardDescription>临时演示 · 刷新后重置，请导出保留结果。</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-180 text-left text-sm">
            <thead>
              <tr className="border-b text-muted-foreground">
                {columns.map((column) => (
                  <th key={column} className="px-2 py-2 font-medium">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row[1]} className="border-b last:border-0">
                  {row.map((cell, index) => (
                    <td key={columns[index]} className="px-2 py-2">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-4 text-xs text-muted-foreground">编辑单元格后可在这里查看提交的行数据。</p>
        </CardContent>
      </Card>
      <Card><CardHeader><CardTitle>通用列表表格 · DataTable</CardTitle><CardDescription>人员管理使用同一实现，支持排序、列显示、当前页选择及分页。</CardDescription></CardHeader><CardContent className="min-w-0 space-y-3"><code className="text-xs text-muted-foreground">@capability-table/data-table</code><DataTable rows={listDemo} columns={listColumns} rowId={row => row.id} rowLabel={row => row.name} label="共享表格示例" minWidth={420} /></CardContent></Card>
    </div>
  )
}

const groups = [
  {
    title: "文字动效",
    items: [
      ["ShinyText", "首页用于侧栏「产品企划中心」。底色改为品牌深色，扫光改为浅品牌蓝，循环播放。"],
      ["CountUp", "首页只用于「在用 N 个」，逐位滚动。项目概览和数据看板的统计数字也用它。表格里的进度数字保持静态。"],
    ],
  },
  {
    title: "过渡与悬停",
    items: [
      ["FadeContent", "内容第一次出现时淡入。用于十二维空状态、数据看板趋势、模版画布、展会列表和登录卡片。"],
      ["GlareHover", "悬停时光泽扫过主按钮。用于新建、确认创建、进入工作模式、应用模板、保存展会、登录和修改密码。"],
    ],
  },
  {
    title: "动效容器与背景",
    items: [
      ["DotGrid", "首页只铺在空项目卡片里，点的颜色改浅，仍跟随指针。"],
      ["SpotlightCard", "浅色聚光卡片。首页只在「还没有企划项目」时使用，项目概览里用于最多三张待办维度卡。"],
      ["Stepper", "创建企划项目的三步：产品名称、产品类型、确认创建。"],
      ["AnimatedList", "列表项进入时依次出现。用于研究任务，以及模版管理版本抽屉里新导入的版本。"],
    ],
  },
  {
    title: "控件微交互",
    items: [
      ["RubberSegment", "首页用小号尺寸，选项是「在用项目 / 已归档项目」。数据看板的时间范围、十二维的视图切换也用它。"],
      ["StatusMark", "行内状态静止显示。归档、恢复、维度状态变化和研究任务变化时再变形。"],
      ["WarmTooltip", "悬停说明。用于顶栏按钮、概览操作、工作区图标、看板口径和登录页的保持登录。"],
      ["SwipeToast", "企划项目、创建、概览、十二维、看板、模版和展会的提示都用这个组件。关闭图标是内联图形。"],
      ["SquishSwitch", "模版管理的「临时操作」开关。默认关闭，打开后才允许在预览里临时修改。"],
      ["SpringCheck", "登录页「保持登录 7 天」的勾选。"],
    ],
  },
]

type DemoProps = Readonly<{ active: boolean }>

const phases = [
  { value: "research", label: "调研" },
  { value: "review", label: "评审" },
]
const boardTasks = [
  { id: "a", title: "任务示例 A", phase: "research", status: "调研中" },
  { id: "b", title: "任务示例 B", phase: "review", status: "待评审" },
]

function TaskComponentsDemo({ active }: DemoProps) {
  const [values, setValues] = useState<string[]>([])
  const [tasks, setTasks] = useState(boardTasks)
  const [view, setView] = useState("board")
  if (!active) return null
  const visible = tasks.filter(task => !values.length || values.includes(task.phase))

  function move(from: string, to: string) {
    const next = [...tasks]
    const start = next.findIndex(task => task.id === from)
    const end = next.findIndex(task => task.id === to)
    if (start < 0 || end < 0) return
    next.splice(end, 0, ...next.splice(start, 1))
    setTasks(next)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>任务卡片与多选筛选 · Chronicle</CardTitle>
        <CardDescription>选择阶段筛选任务，点击任务卡筛选同阶段。支持列内拖动和键盘排序。</CardDescription>
      </CardHeader>
      <CardContent className="grid min-w-0 gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl label="任务组件视图" value={view} onChange={setView} options={[
            { value: "board", label: "看板", icon: KanbanSquare },
            { value: "table", label: "列表", icon: Table2 },
          ]} />
          <FacetedFilter title="阶段示例" options={phases} value={values} onChange={setValues} />
          <span role="status" className="text-sm text-muted-foreground">共 {visible.length} 项</span>
        </div>
        {view === "board" ? (
          <TaskBoard>
            <TaskColumn title="列内排序示例" count={visible.length}>
              {visible.map(task => (
                <SortableTask key={task.id} id={task.id} column="demo" label={task.title} onMove={move}>
                  <TaskCard code="V1.0" title={task.title} middle="单品" meta={task.status}
                    footer="更新日期 · 负责人" onOpen={() => setValues([task.phase])} />
                </SortableTask>
              ))}
            </TaskColumn>
          </TaskBoard>
        ) : (
          <DataTable rows={visible} rowId={task => task.id} label="任务组件列表" columns={[
            { id: "title", title: "任务标题", cell: task => task.title },
            { id: "stage", title: "阶段", cell: task => task.status },
            { id: "version", title: "版本", cell: () => "V1.0" },
          ]} />
        )}
      </CardContent>
    </Card>
  )
}

const reminderOptions = [
  { value: "day", label: "提前一天" },
  { value: "hour", label: "提前一小时" },
  { value: "now", label: "到期时" },
]

function FieldDemo({ active }: DemoProps) {
  const [name, setName] = useState("周报提交")
  const [timing, setTiming] = useState("")
  const [enabled, setEnabled] = useState(true)
  const [repeat, setRepeat] = useState(false)
  const [validate, setValidate] = useState(false)
  const [dialog, setDialog] = useState<"save" | "clear" | null>(null)
  const [notice, setNotice] = useState<{ tone: AlertBannerTone; text: string } | null>(
    { tone: "info", text: "选择提醒时间后，试试保存或清空。" }
  )
  if (!active) return null
  const clearing = dialog === "clear"
  const timeLabel = reminderOptions.find(option => option.value === timing)?.label

  function review() {
    setValidate(true)
    if (!name.trim() || !timing) {
      setNotice({ tone: "warning", text: "请补全标星的字段。" })
      return
    }
    setNotice(null)
    setDialog("save")
  }

  async function apply() {
    await new Promise(resolve => setTimeout(resolve, 1200))
    if (clearing) {
      setName("")
      setTiming("")
      setEnabled(false)
      setRepeat(false)
    }
    setValidate(false)
    setNotice({ tone: "success", text: clearing ? "示例已清空。" : "示例已保存，未发送实际提醒。" })
    setDialog(null)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>提醒设置</CardTitle>
        <CardDescription>表单、开关与二次确认 · 仅在本页演示，刷新后重置。</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <FormSection>
          <FormField label="提醒名称" required hint="填写一项待办事项。" error={validate && !name.trim() && "请输入提醒名称"}
            extra={<span className="text-xs text-muted-foreground">{name.length}/20</span>}>
            <Input value={name} maxLength={20} placeholder="例如周报提交" onChange={e => setName(e.target.value)} />
          </FormField>
          <FormField label="提醒时间" required error={validate && !timing && "请选择提醒时间"}>
            <Select fullWidth label="提醒时间" placeholder="选择时间" options={reminderOptions} value={timing} onValueChange={setTiming} />
          </FormField>
          <FormField label="启用提醒">
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </FormField>
          <FormField label="每周重复">
            <Switch size="sm" checked={enabled && repeat} disabled={!enabled} onCheckedChange={setRepeat} />
          </FormField>
        </FormSection>
        {notice && <AlertBanner tone={notice.tone} title={notice.text} live={notice.tone !== "info"} onDismiss={() => setNotice(null)} />}
        <div className="flex flex-wrap gap-2">
          <Button onClick={review}>保存示例</Button>
          <Button variant="destructive" onClick={() => setDialog("clear")}>清空示例</Button>
        </div>
        <ConfirmDialog
          open={dialog !== null}
          onOpenChange={open => { if (!open) setDialog(null) }}
          tone={clearing ? "danger" : "default"}
          title={clearing ? "清空提醒设置？" : "保存提醒设置？"}
          description={clearing ? "将清空本页的演示字段并关闭两个开关。" : "仅更新当前示例，不会发送通知。"}
          summary={[name.trim() || "未命名提醒", timeLabel || "未选择时间", enabled ? (repeat ? "每周重复" : "单次提醒") : "已停用"].join(" · ")}
          confirmLabel={clearing ? "确认清空" : "确认保存"}
          onConfirm={apply}
        />
      </CardContent>
    </Card>
  )
}

function EmptyDemo({ active }: DemoProps) {
  const [view, setView] = useState("filter")
  if (!active) return null
  const reset = () => setView("empty")
  return (
    <Card>
      <CardHeader>
        <CardTitle>提醒记录</CardTitle>
        <CardDescription>切换场景，查看空状态和可用操作。</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <SegmentedControl label="空状态场景" value={view} onChange={setView} options={[
          { value: "empty", label: "暂无数据" }, { value: "filter", label: "无匹配" }, { value: "error", label: "加载失败" },
        ]} />
        {view === "error" && (
          <AlertBanner tone="danger" title="记录加载失败" description="请检查网络后重试。"
            action={<Button size="sm" variant="outline" onClick={reset}>重试</Button>} />
        )}
        {view === "filter" ? (
          <EmptyState kind="filter" title="没有符合条件的提醒" description="试试移除时间或状态筛选。" onReset={reset} />
        ) : view === "error" ? (
          <EmptyState compact framed={false} kind="error" title="暂时无法显示记录" />
        ) : (
          <EmptyState title="暂无提醒记录" description="发出的提醒会显示在这里。" />
        )}
      </CardContent>
    </Card>
  )
}

const demoTasks = [
  { name: "春季新品调研", team: "调研组", status: "active", note: "整理首轮访谈，补齐目标用户画像。" },
  { name: "渠道样本复核", team: "调研组", status: "review", note: "请核对各区域的样本分布。" },
  { name: "包装方案初稿", team: "设计组", status: "active", note: "对比两套包装方案的陈列效果。" },
]
type DemoTask = typeof demoTasks[number]

function TaskPreview({ tasks, onClose }: { tasks: DemoTask[]; onClose: () => void }) {
  const [tab, setTab] = useState("info")
  const [busy, setBusy] = useState(false)
  const single = tasks.length === 1 ? tasks[0] : null
  return (
    <DetailDrawer
      open onOpenChange={open => { if (!open) onClose() }} busy={busy}
      title={single?.name ?? `已选任务（${tasks.length}）`}
      badges={single && <StatusBadge domain="task" value={single.status} />}
      description="仅供预览，不会修改实际任务。"
      tabs={<SegmentedControl label="任务详情" value={tab} onChange={setTab} options={[
        { value: "info", label: "基本信息" }, { value: "note", label: "工作说明" },
      ]} />}
      leadingFooter={<FormField label="模拟处理中"><Switch size="sm" checked={busy} onCheckedChange={setBusy} /></FormField>}
      footer={<Button disabled={busy} onClick={onClose}>{busy ? "处理中…" : "完成"}</Button>}
    >
      <div className="space-y-4">
        {busy && <AlertBanner title="抽屉已锁定，关闭下方开关后可退出。" live />}
        {tasks.map(task => (
          <div key={task.name} className="space-y-2">
            {!single && <h3 className="font-medium">{task.name}</h3>}
            {tab === "info" ? (
              <div className="flex items-center gap-2">
                负责小组 · {task.team}
                {!single && <StatusBadge domain="task" value={task.status} />}
              </div>
            ) : <p>{task.note}</p>}
          </div>
        ))}
      </div>
    </DetailDrawer>
  )
}

function WorkspaceDemo({ active }: DemoProps) {
  const [layout, setLayout] = useState("list")
  const [team, setTeam] = useState("")
  const [status, setStatus] = useState("")
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<DemoTask[]>([])
  const [preview, setPreview] = useState<DemoTask[]>([])
  if (!active) return null
  const scoped = demoTasks.filter(task => (!team || task.team === team) && task.name.includes(query.trim()))
  const visible = scoped.filter(task => !status || task.status === status)

  function filter(nextStatus = "", nextTeam = "", nextQuery = "") {
    setSelected([])
    setStatus(nextStatus)
    setTeam(nextTeam)
    setQuery(nextQuery)
  }

  const sidebar = (
    <div className="grid gap-1">
      {["", ...new Set(demoTasks.map(task => task.team))].map(group => (
        <Button key={group} variant={team === group ? "secondary" : "ghost"} aria-pressed={team === group}
          className={group ? "justify-start pl-6" : "justify-start"} onClick={() => filter(status, group, query)}>
          {group || "全部小组"}
        </Button>
      ))}
    </div>
  )
  const list = (
    <ListPageShell
      title="任务清单" icon={<ClipboardList />}
      description="点击指标筛选，勾选任务可批量查看详情。"
      metrics={
        <MetricGrid>
          <MetricCard label="任务总数" value={scoped.length} meta={team || "全部小组"} />
          {["active", "review", "paused"].map(value => (
            <MetricCard key={value} label={statusLabel("task", value)}
              value={scoped.filter(task => task.status === value).length}
              active={status === value} onSelect={() => filter(status === value ? "" : value, team, query)} />
          ))}
        </MetricGrid>
      }
      toolbar={<Input className="max-w-xs" aria-label="搜索示例任务" placeholder="搜索任务名称" value={query}
        onChange={event => filter(status, team, event.target.value)} />}
      count={`共 ${visible.length} 项`}
      selectedCount={selected.length}
      bulkActions={<Button size="sm" onClick={() => setPreview(selected)}>查看选中任务</Button>}
      onClearSelection={() => setSelected([])}
      footer={<p className="text-xs text-muted-foreground">演示数据 · 点击任务名称打开详情抽屉</p>}
    >
      {visible.length ? (
        <Table aria-label="示例任务">
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <Checkbox aria-label="全选可见任务"
                  checked={selected.length === visible.length || (selected.length ? "indeterminate" : false)}
                  onCheckedChange={checked => setSelected(checked ? visible : [])} />
              </TableHead>
              <TableHead>任务名称</TableHead><TableHead>小组</TableHead><TableHead>状态</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map(task => (
              <TableRow key={task.name} data-state={selected.includes(task) ? "selected" : undefined}>
                <TableCell>
                  <Checkbox aria-label={`选择${task.name}`} checked={selected.includes(task)}
                    onCheckedChange={checked => setSelected(items => checked ? [...items, task] : items.filter(item => item !== task))} />
                </TableCell>
                <TableCell><Button variant="link" className="px-0" onClick={() => setPreview([task])}>{task.name}</Button></TableCell>
                <TableCell className="whitespace-nowrap">{task.team}</TableCell>
                <TableCell><StatusBadge domain="task" value={task.status} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <EmptyState framed={false} compact kind="filter" title="没有符合条件的任务"
          description={[team, status && statusLabel("task", status), query.trim()].filter(Boolean).join(" · ")}
          onReset={() => filter()} />
      )}
    </ListPageShell>
  )

  return (
    <section aria-label="页面骨架演示" className="min-w-0 space-y-4">
      <SegmentedControl label="页面骨架" value={layout}
        onChange={next => { setLayout(next); filter(status, "", query) }}
        options={[{ value: "list", label: "列表页", icon: Table2 }, { value: "split", label: "左树右表", icon: FolderTree }]} />
      {layout === "split" ? (
        <SplitWorkspaceShell sidebar={sidebar} sidebarLabel="任务小组">{list}</SplitWorkspaceShell>
      ) : list}
      {preview.length > 0 && <TaskPreview tasks={preview} onClose={() => setPreview([])} />}
    </section>
  )
}

const categories = [
  ["表单与输入", ["button", "input", "textarea", "input-group", "select", "checkbox", "switch", "form-field"]],
  ["弹窗与浮层", ["dialog", "confirm-dialog", "sheet", "detail-drawer", "popover", "dropdown-menu", "tooltip"]],
  ["数据与内容展示", ["card", "action-card", "metric-card", "table", "badge", "avatar", "chart"]],
  ["布局、导航与筛选", ["page-shell", "sidebar", "scroll-area", "separator", "command", "faceted-filter"]],
  ["状态与反馈", ["alert-banner", "empty-state", "skeleton", "loading-indicator", "action-toast", "status-badge"]],
  ["原生页面桥接", ["native-collections", "native-retained-dialog", "native-forms", "native-surfaces", "native-dialog", "native-controls"]],
] as const satisfies readonly (readonly [string, readonly (typeof foundationComponents[number][0])[]])[]

const categoryById = new Map<string, string>(categories.flatMap(([category, ids]) =>
  ids.map(id => [id, category] as const)))
// Match the selected first two rows without reordering the shared catalogue.
const firstRows: string[] = ["button", "input", "switch", "detail-drawer", "empty-state", "faceted-filter"]
const rank = new Map(firstRows.map((id, index) => [id, index]))
const foundation = foundationComponents.map(([id, name, title, description]) => ({
  id, name, title, description, path: "@capability-ui/" + id, category: categoryById.get(id) ?? "待分类",
})).sort((a, b) => (rank.get(a.id) ?? firstRows.length) - (rank.get(b.id) ?? firstRows.length))
const categoryNames: string[] = categories.map(([title]) => title)
if (foundation.some(item => item.category === "待分类")) categoryNames.push("待分类")

const effects = groups.flatMap(group => group.items.map(([name, description]) => ({
  id: name, name, description, category: group.title,
})))

type Demo = {
  id: string
  title: string
  description: string
  icon: typeof Bell
  tone: string
  keywords: string
  related: (typeof foundation)[number]["id"][]
  render: React.ComponentType<DemoProps>
}

const demos: Demo[] = [
  {
    id: "workspace", title: "页面骨架与任务清单", icon: ClipboardList, tone: "bg-primary/10 text-primary",
    description: "指标筛选、勾选与详情抽屉", keywords: "列表页 左树右表 批量选择 SplitWorkspaceShell",
    related: ["page-shell", "metric-card", "checkbox", "table", "detail-drawer", "status-badge", "input"],
    render: WorkspaceDemo,
  },
  {
    id: "settings", title: "提醒设置", icon: Bell, tone: "bg-secondary/10 text-secondary dark:bg-secondary dark:text-secondary-foreground",
    description: "表单校验、开关与二次确认", keywords: "保存 清空 选择时间",
    related: ["button", "input", "select", "switch", "form-field", "alert-banner", "confirm-dialog"],
    render: FieldDemo,
  },
  {
    id: "records", title: "提醒记录", icon: History, tone: "bg-accent text-accent-foreground",
    description: "空数据、无匹配与加载失败", keywords: "重试 清空筛选",
    related: ["empty-state", "alert-banner", "button"],
    render: EmptyDemo,
  },
  {
    id: "chronicle", title: "Chronicle 任务看板", icon: KanbanSquare, tone: "bg-primary/10 text-primary",
    description: "阶段筛选、列表与列内排序", keywords: "拖动 拖拽 TaskBoard TaskCard SortableTask DataTable",
    related: ["faceted-filter"],
    render: TaskComponentsDemo,
  },
]

const tabs = [
  { id: "demo", title: "交互演示", count: demos.length },
  { id: "base", title: "基础组件", count: foundation.length },
  { id: "effects", title: "动效与微交互", count: effects.length },
] as const

function matches(query: string, ...terms: string[]) {
  return terms.some(term => term.toLowerCase().includes(query))
}

function focusEntry(id: string) {
  requestAnimationFrame(() => {
    const node = document.getElementById(id)
    node?.focus({ preventScroll: true })
    node?.scrollIntoView({ block: "center" })
  })
}

function CatalogSection({ title, categories, items, onOpen, filter, setFilter }: Readonly<{
  title: string
  categories: string[]
  filter: string
  setFilter: (value: string) => void
  items: (typeof foundation[number] | typeof effects[number])[]
  onOpen: (demo: Demo, origin: string) => void
}>) {
  return (
    <section aria-label={title} className="grid min-w-0 gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div role="group" aria-label={title + "分类"} className="flex flex-wrap gap-2">
        {["", ...categories].map(category => (
          <Button key={category} size="sm" variant="outline" aria-pressed={filter === category}
            className="h-8 rounded-full bg-card aria-pressed:border-transparent aria-pressed:bg-primary/10 aria-pressed:text-primary"
            onClick={() => setFilter(category)}>{category || "全部"}</Button>
        ))}
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {items.map(item => {
          const id = "entry-" + item.id
          const links = "title" in item ? demos.filter(demo => demo.related.includes(item.id)) : []
          return (
            <Card key={item.id} id={id} tabIndex={-1} className="min-w-0 gap-4 shadow-sm focus-visible:ring-2 focus-visible:ring-ring">
              <CardHeader>
                <CardTitle className="flex flex-wrap items-baseline gap-x-2 wrap-anywhere">
                  {"title" in item ? <>{item.title}<span className="text-sm text-muted-foreground">{item.name}</span></> : item.name}
                </CardTitle>
                <CardDescription className="wrap-anywhere">{item.description}</CardDescription>
              </CardHeader>
              <CardContent className="mt-auto">
                <div className="space-y-1 border-t pt-2">
                  {"title" in item ? (
                    <>
                      <code className="inline-block max-w-full rounded-md bg-muted px-2 py-1 text-xs font-medium wrap-anywhere">{item.path}</code>
                      {links.length > 0 && (
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                          <span>关联演示</span>
                          {links.map(demo => (
                            <Button key={demo.id} variant="link" size="content" className="text-xs" onClick={() => onOpen(demo, id)}>
                              {demo.title}
                            </Button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : <Badge variant="secondary">{item.category}</Badge>}
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>
    </section>
  )
}

export function InteractionPage() {
  const [opened, setOpened] = useState<{ demo: Demo; origin: string } | null>(null)
  const [baseFilter, setBaseFilter] = useState("")
  const [motionFilter, setMotionFilter] = useState("")
  const [tab, setTab] = useState("all")
  const [search, setSearch] = useState("")
  const query = search.trim().toLowerCase()
  const base = foundation.filter(item => matches(query, item.title, item.name, item.path, item.category, item.description))
  const motion = effects.filter(item => matches(query, item.name, item.category, item.description))
  const examples = demos.filter(demo => matches(query, demo.title, demo.description, demo.keywords, ...demo.related)
    || base.some(item => demo.related.includes(item.id)))
  const results = {
    demo: examples,
    base: base.filter(item => !baseFilter || item.category === baseFilter),
    effects: motion.filter(item => !motionFilter || item.category === motionFilter),
  }
  const counts = tabs.map(section => ({ ...section, count: query ? results[section.id].length : section.count }))
  const show = (id: string) => tab === "all" || tab === id
  const count = counts.reduce((total, section) => total + (show(section.id) ? section.count : 0), 0)

  function update(value: string) {
    setSearch(value)
    setTab("all")
    setBaseFilter("")
    setMotionFilter("")
  }

  function clear() {
    update("")
    document.getElementById("interaction-search")?.focus()
  }

  function onOpen(demo: Demo, origin: string) {
    setOpened({ demo, origin })
    focusEntry("back-to-directory")
  }

  function returnToEntry(id: string) {
    setOpened(null)
    focusEntry(id)
  }

  function showComponent(id: string) {
    update("")
    setTab("base")
    returnToEntry("entry-" + id)
  }

  const catalog = (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PageHeader title="交互组件" />
        <div className="flex flex-wrap gap-2">
          {tabs.map(section => <Badge key={section.id} className="rounded-full bg-card px-2.5">{section.title} {section.count}</Badge>)}
        </div>
      </div>
      <InputGroup className="h-11 rounded-xl bg-card pr-2 shadow-sm">
        <InputGroupAddon className="pl-4"><Search /></InputGroupAddon>
        <InputGroupInput id="interaction-search" aria-label="搜索组件与演示" placeholder="搜索组件、演示、名称或关键词"
          value={search} onChange={event => update(event.target.value)} onKeyDown={event => { if (event.key === "Escape") clear() }} />
        {search && <InputGroupAddon align="inline-end"><InputGroupButton aria-label="清空搜索" onClick={clear}><X /></InputGroupButton></InputGroupAddon>}
      </InputGroup>
      <Tabs value={tab} onValueChange={setTab} className="min-w-0">
        <TabsList aria-label="交互组件目录" className="grid grid-cols-2 gap-0 border-t-0 px-0 sm:flex sm:gap-3">
          <TabsTrigger className="px-3" value="all">全部</TabsTrigger>
          {counts.map(section => (
            <TabsTrigger key={section.id} className="px-3" value={section.id}>{section.title} {section.count}</TabsTrigger>
          ))}
        </TabsList>
        <TabsContent key={tab} value={tab} className="flex min-w-0 flex-col gap-5 pt-4">
          {query && <p role="status" className="text-sm text-muted-foreground">找到 {count} 项</p>}
          {!count && <EmptyState kind="filter" title="没有找到匹配的组件或演示" description="试试其他名称或关键词。"
            onReset={clear} resetLabel="清空搜索并恢复全部" />}
          {show("demo") && examples.length > 0 && (
            <section aria-label="交互演示" className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              {examples.map(demo => (
                <Card key={demo.id} className="min-w-0 gap-3 shadow-sm">
                  <CardHeader className="flex gap-3">
                    <span className={"shrink-0 rounded-lg p-2 " + demo.tone}><demo.icon className="size-5" /></span>
                    <div className="min-w-0 space-y-1">
                      <CardTitle>{demo.title}</CardTitle>
                      <CardDescription>{demo.description}</CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent className="mt-auto">
                    <Button id={"open-" + demo.id} variant="link" size="content" className="gap-1" aria-label={"查看演示 " + demo.title}
                      onClick={() => onOpen(demo, "open-" + demo.id)}>查看演示 <ArrowRight /></Button>
                  </CardContent>
                </Card>
              ))}
            </section>
          )}
          {show("base") && base.length > 0 && <CatalogSection filter={baseFilter} setFilter={setBaseFilter} title="基础组件" items={results.base}
            categories={categoryNames.filter(name => base.some(item => item.category === name))} onOpen={onOpen} />}
          {show("effects") && motion.length > 0 && <CatalogSection filter={motionFilter} setFilter={setMotionFilter} title="动效与微交互" items={results.effects}
            categories={groups.map(group => group.title).filter(name => motion.some(item => item.category === name))} onOpen={onOpen} />}
        </TabsContent>
      </Tabs>
    </div>
  )
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {opened ? (
        <>
          <div>
            <Button variant="outline" id="back-to-directory" onClick={() => returnToEntry(opened.origin)}>
              <ArrowLeft /> 返回目录
            </Button>
          </div>
          {opened.demo.id !== "workspace" && <PageHeader title={opened.demo.title} />}
        </>
      ) : catalog}
      {demos.map(({ id, render: DemoView }) => <DemoView key={id} active={opened?.demo.id === id} />)}
      {opened && (
        <section aria-label="相关组件" className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">相关组件</h2>
          {opened.demo.related.map(id => {
            const item = foundation.find(entry => entry.id === id)
            return item && <Button key={id} variant="outline" size="sm" onClick={() => showComponent(id)}>{item.title}</Button>
          })}
        </section>
      )}
    </div>
  )
}
