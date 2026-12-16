# 共享表格

标准管理列表从 [@capability-table/data-table](src/data-table.tsx) 导入。调用方负责查询、筛选范围、权限和业务写入。组件负责呈现、排序、分页与选择。

```tsx
import { DataTable, type DataColumn } from "@capability-table/data-table"

type Row = { id: string; name: string }
const columns: DataColumn<Row>[] = [
  { id: "name", title: "名称", hideable: false, value: row => row.name, cell: row => row.name },
]

export function Records({ rows, query }: { rows: Row[]; query: string }) {
  return <DataTable rows={rows.filter(row => row.name.includes(query))}
    columns={columns} rowId={row => row.id} rowLabel={row => row.name}
    label="记录列表" filterKey={query} selectionKey={query} />
}
```

| 需求 | 参数与行为 |
| --- | --- |
| 标识与列 | `rowId` 用稳定业务 ID。`cell` 渲染，`value` 提供排序值，`hideable: false` 固定必需列。`defaultHiddenColumns` 设置初始隐藏列。 |
| 分页与筛选 | 默认 10 条，支持 10、20、30、40、50。`filterKey` 变化回第一页，保留排序和列显示。传入行集由调用方筛选。 |
| 跨页操作 | 表头全选限当前页。翻页与排序保留勾选，`selectionKey` 改变清空勾选，切回不会恢复。`selectable={false}` 禁用选择，`selectionActions(selected, clear)` 接业务动作。 |
| 工具和反馈 | `toolbar` 放搜索与筛选，`controlsTarget`、`selectionTarget` 指定列控件和批量栏挂载点。用 `loading`、`empty` 区分加载、失败和无数据。 |
| 宽窄屏 | 默认 `minWidth` 为 1000，宽表在容器内横向滚动。可用 `renderCompactRow` 自定义窄屏行，`onViewStateChange` 获取视图 ID 与列状态。 |

## 特殊场景

- 同一入口导出 [NestedTable](../交互组件/src/ui/nested-table.tsx)，接收 Ant Design 的 `TableProps` 和必填 `label`，随宿主浅暗主题切换。参考[调研项目库](../../web/src/components/research-project-library.tsx)与[企划项目库](../../web/src/components/planning-center-library.tsx)。当前版本放父行，历史子表不重复当前版。展开与打开详情分开，保留单项展开、版本倒序、只读历史及返回时的列表状态。
- [renderNativeDataTable](src/native-data-table.tsx)供调度控制器传入原生节点和回调，复用 DataTable。业务保留统计口径、预览、下载和来源跳转。
- 复杂表格继续用[内核](src/kernel.js)、[协议](src/contract.js)和[导入导出](src/io.js)。PPT 表格走[画布表格](../交互组件/src/ui/ppt-canvas-table.tsx)，调研正文走[原生编辑器](../交互组件/src/ui/research/native-editor.tsx)。保留合并、业务计算、保存和导出协议。
- 宿主别名、主题、Tailwind 扫描和验收见[前端开发](../../web/README.md)。新增通用交互遵循[共享组件规范](../交互组件/README.md)。
