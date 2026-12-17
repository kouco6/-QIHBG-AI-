# 共享交互组件

实现放在 [src/ui](src/ui/)，业务通过 `@capability-ui/*` 引用。先查[组件目录](src/ui/catalog.ts)和 `#capabilities/interaction`。新增共享能力时同步目录、说明和[能力页](../../web/src/components/capability-pages.tsx)。已有 `web/src/components/ui` 兼容引用不作为新增共享实现的位置。

## React 页面

| 场景 | 组件与约束 |
| --- | --- |
| 基础控件 | [Button](src/ui/button.tsx)、[Select](src/ui/select.tsx)、[Dialog](src/ui/dialog.tsx)、[Sheet](src/ui/sheet.tsx)等使用宿主主题和焦点管理。长文本按钮用 `size="content"`，多行操作用 [ActionCard](src/ui/action-card.tsx)。 |
| 启停设置 | [Switch](src/ui/switch.tsx)用于独立开关，密集布局用 `size="sm"`。多选记录用 Checkbox。 |
| 表单 | [FormField 与 FormSection](src/ui/form-field.tsx)关联单个控件的标签、说明与错误，分组默认双列，窄屏单列。Select 用 `fullWidth` 填满字段。 |
| 常驻提示 | [AlertBanner](src/ui/alert-banner.tsx)展示说明、预检警告或错误重试。动态提醒用 `live`，危险提示默认播报。 |
| 列表空态 | [EmptyState](src/ui/empty-state.tsx)区分无数据、筛选无匹配和加载失败。内嵌已有边框时用 `framed={false}`。 |
| 操作确认 | [ConfirmDialog](src/ui/confirm-dialog.tsx)用于二次确认，危险操作用 `tone="danger"`。返回异步任务或传入 `busy` 锁定弹窗，成功后由调用方关闭。 |
| 详情与编辑 | [DetailDrawer](src/ui/detail-drawer.tsx)固定标题与页签，正文独立滚动。用 `badges`、`headerExtra`、`tabs` 补充上下文，`leadingFooter` 和 `footer` 分放辅助与主操作。提交时传 `busy` 并禁用自定义关闭操作。 |
| 概览与筛选 | [MetricCard 与 MetricGrid](src/ui/metric-card.tsx)展示数值、`meta` 说明和 `badge` 徽标。仅可筛选的卡片传 `onSelect` 和 `active`，网格支持两至四列。 |
| 管理列表与分类工作区 | [ListPageShell 与 SplitWorkspaceShell](src/ui/page-shell.tsx)共用页头和 `banner`。列表用 `metrics`、`toolbar`、`count`、`footer` 包住无框表格或空态，选中后用 `bulkActions` 替换工具栏。分栏用 `sidebar` 放分类树，窄屏上移。 |
| 列表筛选 | [FacetedFilter](src/ui/faceted-filter.tsx)支持搜索、多选、计数与清除。选项用 `value`、`label`、可选 `count`。通用与嵌套列表见[共享表格](../表格组件/README.md)。 |
| 提交反馈 | [BusyLabel 与 LoadingIndicator](src/ui/loading-indicator.tsx)用于按钮和面板，业务负责禁用重复提交。用 [actionToast](src/ui/action-toast.tsx)更新等待、成功和失败，[App](../../web/src/App.tsx)已挂载全局宿主。未知耗时不模拟百分比，保留读屏和减少动画偏好。 |
| 看板 | [TaskBoard、TaskColumn、SortableTask](src/ui/task-board.tsx)用 dnd-kit 限制同列排序，保留键盘、触控、取消与菜单手势隔离。[TaskCard](src/ui/task-card.tsx)接收内容和操作槽。业务负责持久化、隐藏项、失败回滚及冲突，拖动不能改变阶段。 |
| 切换与来源 | [SegmentedControl](src/ui/segmented-control.tsx)保留键盘焦点与选中块动画。Chronicle 适配保留[来源锁](third-party/chronicle/source-lock.json)和 [MIT 许可](third-party/chronicle/LICENSE)。 |

## 状态语义

[status-catalog.ts](src/ui/status-catalog.ts)是唯一展示目录。按 `domain + value` 查找，新增状态先登记含义、来源和适用范围。保留全部既有语义，状态、业务域与色调以 `底层能力/交互组件/src/ui/status-catalog.ts` 为准，包含历史兼容、演示和模板内容。目录不驱动业务流转或权限。未知值保留原文并使用中性色。在 `#capabilities/status` 检查预览。

- [StatusBadge、StatusDot](src/ui/status-badge.tsx)分别展示徽标和色点。可传动态说明，实际天数等由调用方计算。保存反馈按需加 `role="status"`。[native-status](src/ui/native-status.tsx)输出转义标记，保留控制器复用 `nativeStatusMap`。
- [ReviewStatusBadge](src/ui/review-status-badge.tsx)区分阶段和结论。内审紫罗兰、终审深紫仅用于阶段徽标、色点、图标和当前步骤。普通正文、标题、筛选、按钮和时间轴叙述沿用通用色。通过绿、不通过红，暂停与失败红。颜色由[主题](../../web/src/index.css)及[状态样式](src/ui/status.css)维护。
- 固定历史、旧包和离线报告保留原文与外观。涉及前端变更遵循[开发与验收](../../web/README.md)，保护[企划画布](../../docs/企划中心定位与重塑方案-20261209.md)和[调研编辑器](../../docs/docmost/维护与独立部署.md)。

## 调度原生控制器适配

仅用于保留 DOM 和既有业务控制器的页面。新 React 页面直接用共享组件。保留原节点、ID、表单值、事件、通信和卸载清理。不要用旧全局样式覆盖共享控件。

| 入口 | 接入协议 |
| --- | --- |
| [native-controls](src/ui/native-controls.ts) · [native-layout](src/ui/native-layout.css) | `enhanceNativeControls(root)` 处理动态控件，卸载调用返回的清理函数。舒适密度用 `data-native-layout="comfortable"`，多行按钮用 `data-native-size="content"`。 |
| [native-forms](src/ui/native-forms.tsx) | `enhanceNativeForms(root, selector)` 桥接单选下拉和 Checkbox，保留空值、FormData、input/change。直接改属性且无事件时调用 `refresh()`，卸载用 `dispose()`。不处理 multiple 或 radio。 |
| [native-dialog](src/ui/native-dialog.tsx) · [保留节点弹窗](src/ui/native-retained-dialog.tsx) | `openNativeDialog` 返回 `promise` 和 `close`，在 `onMount` 绑定回调。HTML 仅接受已转义模板。已有表单或预览用 `mountRetainedDialog` 保留草稿和原事件。 |
| [native-surfaces](src/ui/native-surfaces.tsx) | `mountNativeSheet` 返回 `setOpen` 和 `dispose`。`createNativeMenu` 复用原按钮点击。触发器会重绘时保留 `data-native-focus-key`，更新列表后再关闭回焦。 |
| [native-action-cards](src/ui/native-action-cards.tsx) · [native-collections](src/ui/native-collections.tsx) | 由控制器传文字、状态、头像、点击和拖动回调，复用 Card、Badge、Button。动态容器销毁时释放 React root。 |
