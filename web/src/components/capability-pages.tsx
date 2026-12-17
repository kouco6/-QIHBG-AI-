import {SegmentedControl} from '@capability-ui/segmented-control'
import { ClipboardList, FolderTree, KanbanSquare, Table2 } from 'lucide-react'
import {TaskBoard,TaskColumn,SortableTask} from '@capability-ui/task-board'
import { TaskCard } from '@capability-ui/task-card'
import { FacetedFilter } from '@capability-ui/faceted-filter'
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@capability-ui/card"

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
    title: "文字动画",
    items: [
      ["ShinyText", "首页用于侧栏「产品企划中心」。底色改为品牌深色，扫光改为浅品牌蓝，循环播放。"],
      ["CountUp", "首页只用于「在用 N 个」，逐位滚动。项目概览和数据看板的统计数字也用它。表格里的进度数字保持静态。"],
    ],
  },
  {
    title: "动画",
    items: [
      ["FadeContent", "内容第一次出现时淡入。用于十二维空状态、数据看板趋势、模版画布、展会列表和登录卡片。"],
      ["GlareHover", "悬停时光泽扫过主按钮。用于新建、确认创建、进入工作模式、应用模板、保存展会、登录和修改密码。"],
    ],
  },
  {
    title: "组件",
    items: [
      ["SpotlightCard", "浅色聚光卡片。首页只在「还没有企划项目」时使用，项目概览里用于最多三张待办维度卡。"],
      ["Stepper", "创建企划项目的三步：产品名称、产品类型、确认创建。"],
      ["AnimatedList", "列表项进入时依次出现。用于研究任务，以及模版管理版本抽屉里新导入的版本。"],
    ],
  },
  {
    title: "微交互",
    items: [
      ["RubberSegment", "首页用小号尺寸，选项是「在用项目 / 已归档项目」。数据看板的时间范围、十二维的视图切换也用它。"],
      ["StatusMark", "行内状态静止显示。归档、恢复、维度状态变化和研究任务变化时再变形。"],
      ["WarmTooltip", "悬停说明。用于顶栏按钮、概览操作、工作区图标、看板口径和登录页的保持登录。"],
      ["SwipeToast", "企划项目、创建、概览、十二维、看板、模版和展会的提示都用这个组件。关闭图标是内联图形。"],
      ["SquishSwitch", "模版管理的「临时操作」开关。默认关闭，打开后才允许在预览里临时修改。"],
      ["SpringCheck", "登录页「保持登录 7 天」的勾选。"],
    ],
  },
  {
    title: "背景",
    items: [["DotGrid", "首页只铺在空项目卡片里，点的颜色改浅，仍跟随指针。"]],
  },
]

function TaskComponentsDemo(){
 const [values,setValues]=useState<string[]>([]),[ids,setIds]=useState(['a','b']),[view,setView]=useState('board')
 return <Card><CardHeader><CardTitle>任务卡片与多选筛选 · Chronicle</CardTitle><CardDescription>官方MIT源码适配；整卡拖动、悬浮预览、键盘排序及滑动视图切换统一在底层维护。</CardDescription></CardHeader><CardContent className="grid gap-4">
  <div className="flex flex-wrap items-center gap-2"><SegmentedControl label="任务组件视图" value={view} onChange={setView} options={[{value:'board',label:'看板',icon:KanbanSquare},{value:'table',label:'列表',icon:Table2}]}/><FacetedFilter title="阶段示例" options={[{value:'research',label:'调研'},{value:'review',label:'评审'}]} value={values} onChange={setValues}/></div>
  {view==='board'?<TaskBoard><TaskColumn title="列内排序示例" count={ids.length}>{ids.map(id=><SortableTask key={id} id={id} column="demo" label={"任务示例 "+id.toUpperCase()} onMove={(from,to)=>setIds(old=>{const next=[...old];next.splice(old.indexOf(from),1);next.splice(old.indexOf(to),0,from);return next})}><TaskCard code="V1.0" title={"任务示例 "+id.toUpperCase()} middle="单品" meta="调研中" footer="更新日期 · 负责人" onOpen={()=>setValues(['research'])}/></SortableTask>)}</TaskColumn></TaskBoard>:<DataTable rows={ids.map(id=>({id,title:'任务示例 '+id.toUpperCase()}))} rowId={r=>r.id} columns={[{id:'title',title:'任务标题',cell:r=>r.title},{id:'version',title:'版本',cell:()=> 'V1.0'}]} label="任务组件列表"/>}
 </CardContent></Card>
}
const reminderOptions = [
  { value: "day", label: "提前一天" },
  { value: "hour", label: "提前一小时" },
  { value: "now", label: "到期时" },
]

function FieldDemo() {
  const [name, setName] = useState("周报提交")
  const [timing, setTiming] = useState("")
  const [enabled, setEnabled] = useState(true)
  const [repeat, setRepeat] = useState(false)
  const [validate, setValidate] = useState(false)
  const [dialog, setDialog] = useState<"save" | "clear" | null>(null)
  const [notice, setNotice] = useState<{ tone: AlertBannerTone; text: string } | null>(
    { tone: "info", text: "选择提醒时间后，试试保存或清空。" }
  )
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

function EmptyDemo() {
  const [view, setView] = useState("filter")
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

function WorkspaceDemo() {
  const [layout, setLayout] = useState("list")
  const [team, setTeam] = useState("")
  const [status, setStatus] = useState("")
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<DemoTask[]>([])
  const [preview, setPreview] = useState<DemoTask[]>([])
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

export function InteractionPage() {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">交互组件</h1>
        <p className="text-sm text-muted-foreground">按来源分类 · 默认演示</p>
      </div>
      <WorkspaceDemo />
      <section aria-label="共享组件演示" className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
        <FieldDemo />
        <EmptyDemo />
      </section>
      <section className="grid gap-3">
        <h2 className="text-lg font-semibold">基础组件 · shadcn</h2>
        <p className="text-sm text-muted-foreground">已纳入平台底层交互能力，模版管理、人员管理和后续页面共用同一实现。</p>
        <TaskComponentsDemo/><div className="grid gap-3 md:grid-cols-2">{foundationComponents.map(([id, name, title, description]) => <Card key={id}><CardHeader><CardTitle>{title} · {name}</CardTitle><CardDescription>{description}</CardDescription></CardHeader><CardContent><code className="text-xs text-muted-foreground">@capability-ui/{id}</code></CardContent></Card>)}</div>
      </section>
      {groups.map((group) => (
        <section key={group.title} className="grid gap-3">
          <h2 className="text-lg font-semibold">{group.title}</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {group.items.map(([name, text]) => (
              <Card key={name}>
                <CardHeader>
                  <CardTitle>{name}</CardTitle>
                  <CardDescription>{text}</CardDescription>
                </CardHeader>
              </Card>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
