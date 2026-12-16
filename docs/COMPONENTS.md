> 本文件由 `node scripts/check_generated_docs.mjs --write` 自动生成，请勿手改。

# 共享组件与状态

引用数按 `web/src/` 直接导入或转出的文件去重，含类型与静态字符串动态导入，不累计间接引用。

## 共享交互组件

通过 `@capability-ui/*` 引用。中文定位取自 [底层能力/交互组件/src/ui/catalog.ts](../底层能力/交互组件/src/ui/catalog.ts)。

### 通用基础与交互组件

| 文件 | 登记名称与定位 | 导出或样式 | 引用文件数 |
| --- | --- | --- | --- |
| [底层能力/交互组件/src/ui/action-card.tsx](../底层能力/交互组件/src/ui/action-card.tsx) | 多行操作卡片 · 复用Button，标题和说明自适应换行与高度 | ActionCard | 0 |
| [底层能力/交互组件/src/ui/action-toast.tsx](../底层能力/交互组件/src/ui/action-toast.tsx) | 全局操作反馈提示 · 复用 SwipeToast 与 StatusMark 封装统一轻提示，支持完成、报错与进行中动效 | ActionToastHost、ActionToastItem、ActionToastKind、actionToast | 15 |
| [底层能力/交互组件/src/ui/avatar.tsx](../底层能力/交互组件/src/ui/avatar.tsx) | 头像 · 账号与成员展示 | Avatar、AvatarBadge、AvatarFallback、AvatarGroup、AvatarGroupCount、AvatarImage | 3 |
| [底层能力/交互组件/src/ui/badge.tsx](../底层能力/交互组件/src/ui/badge.tsx) | 徽标 · 标签、状态和筛选摘要 | Badge | 19 |
| [底层能力/交互组件/src/ui/breadcrumb.tsx](../底层能力/交互组件/src/ui/breadcrumb.tsx) | 面包屑 · 页面层级导航 | Breadcrumb、BreadcrumbEllipsis、BreadcrumbItem、BreadcrumbLink、BreadcrumbList、BreadcrumbPage、BreadcrumbSeparator | 1 |
| [底层能力/交互组件/src/ui/button.tsx](../底层能力/交互组件/src/ui/button.tsx) | 操作按钮 · 主操作、次操作、图标操作和禁用状态 | Button、buttonVariants | 70 |
| [底层能力/交互组件/src/ui/card.tsx](../底层能力/交互组件/src/ui/card.tsx) | 卡片 · 内容分区与概览 | Card、CardAction、CardContent、CardDescription、CardFooter、CardHeader、CardTitle | 3 |
| [底层能力/交互组件/src/ui/catalog.ts](../底层能力/交互组件/src/ui/catalog.ts) | — | foundationComponents | 1 |
| [底层能力/交互组件/src/ui/chart.tsx](../底层能力/交互组件/src/ui/chart.tsx) | 图表 · 图表容器、图例和提示 | ChartConfig、ChartContainer、ChartLegend、ChartLegendContent、ChartStyle、ChartTooltip、ChartTooltipContent | 2 |
| [底层能力/交互组件/src/ui/checkbox.tsx](../底层能力/交互组件/src/ui/checkbox.tsx) | 复选框 · 记录选择、全选与部分选中状态 | Checkbox | 15 |
| [底层能力/交互组件/src/ui/command.tsx](../底层能力/交互组件/src/ui/command.tsx) | 命令面板 · 搜索和快捷导航 | Command、CommandDialog、CommandEmpty、CommandGroup、CommandInput、CommandItem、CommandList、CommandSeparator、CommandShortcut | 1 |
| [底层能力/交互组件/src/ui/dialog.tsx](../底层能力/交互组件/src/ui/dialog.tsx) | 确认弹窗 · 应用版本、离开确认和关键操作说明 | Dialog、DialogClose、DialogContent、DialogDescription、DialogFooter、DialogHeader、DialogOverlay、DialogPortal、DialogTitle、DialogTrigger | 33 |
| [底层能力/交互组件/src/ui/document-content-frame.tsx](../底层能力/交互组件/src/ui/document-content-frame.tsx) | — | DocumentContentFrame | 2 |
| [底层能力/交互组件/src/ui/document-directory-shortcuts.ts](../底层能力/交互组件/src/ui/document-directory-shortcuts.ts) | — | documentDirectoryShortcut | 2 |
| [底层能力/交互组件/src/ui/document-workspace.tsx](../底层能力/交互组件/src/ui/document-workspace.tsx) | — | DocumentSection、DocumentWorkspace、DocumentWorkspaceProps | 3 |
| [底层能力/交互组件/src/ui/draft-store.ts](../底层能力/交互组件/src/ui/draft-store.ts) | — | StoredDraft、businessDraftIdentifiers、eraseBusinessDrafts、loadDraft、pruneExpiredDrafts、removeDraft、saveDraft、saveDraftSyncFallback | 3 |
| [底层能力/交互组件/src/ui/dropdown-menu.tsx](../底层能力/交互组件/src/ui/dropdown-menu.tsx) | 操作菜单 · 更多操作和低频功能 | DropdownMenu、DropdownMenuCheckboxItem、DropdownMenuContent、DropdownMenuGroup、DropdownMenuItem、DropdownMenuLabel、DropdownMenuPortal、DropdownMenuRadioGroup、DropdownMenuRadioItem、DropdownMenuSeparator、DropdownMenuShortcut、DropdownMenuSub、DropdownMenuSubContent、DropdownMenuSubTrigger、DropdownMenuTrigger | 16 |
| [底层能力/交互组件/src/ui/faceted-filter.tsx](../底层能力/交互组件/src/ui/faceted-filter.tsx) | 多选筛选 · 可搜索选项、计数、选中摘要及重置 | FacetOption、FacetedFilter | 7 |
| [底层能力/交互组件/src/ui/inline-name-form.tsx](../底层能力/交互组件/src/ui/inline-name-form.tsx) | — | InlineNameForm | 2 |
| [底层能力/交互组件/src/ui/input-group.tsx](../底层能力/交互组件/src/ui/input-group.tsx) | 组合输入 · 带前后操作的表单输入 | InputGroup、InputGroupAddon、InputGroupButton、InputGroupInput、InputGroupText、InputGroupTextarea | 1 |
| [底层能力/交互组件/src/ui/input.tsx](../底层能力/交互组件/src/ui/input.tsx) | 输入框 · 短文本和表单输入 | Input、inputClasses | 37 |
| [底层能力/交互组件/src/ui/loading-indicator.tsx](../底层能力/交互组件/src/ui/loading-indicator.tsx) | 等待与结果动画 · 复用 StatusMark 运行／完成／失败状态，支持弹窗、按钮与减少动态效果偏好 | BusyLabel、BusyLabelProps、LoadingIndicator、LoadingIndicatorProps | 18 |
| [底层能力/交互组件/src/ui/month-agenda-calendar.tsx](../底层能力/交互组件/src/ui/month-agenda-calendar.tsx) | — | MonthAgendaCalendar、MonthAgendaEvent | 1 |
| [底层能力/交互组件/src/ui/nested-table.tsx](../底层能力/交互组件/src/ui/nested-table.tsx) | — | NestedTable、NestedTableProps | 0 |
| [底层能力/交互组件/src/ui/page-header.tsx](../底层能力/交互组件/src/ui/page-header.tsx) | — | PageHeader、PageToolbar | 6 |
| [底层能力/交互组件/src/ui/page-search.tsx](../底层能力/交互组件/src/ui/page-search.tsx) | — | PageSearch | 7 |
| [底层能力/交互组件/src/ui/popover.tsx](../底层能力/交互组件/src/ui/popover.tsx) | 浮层 · 轻量筛选及辅助操作面板 | Popover、PopoverAnchor、PopoverContent、PopoverTrigger | 0 |
| [底层能力/交互组件/src/ui/project-library.tsx](../底层能力/交互组件/src/ui/project-library.tsx) | — | ProjectLibraryHeader、ProjectLibraryPanel | 4 |
| [底层能力/交互组件/src/ui/review-record-card.tsx](../底层能力/交互组件/src/ui/review-record-card.tsx) | — | ReviewRecordCard | 1 |
| [底层能力/交互组件/src/ui/review-stage.tsx](../底层能力/交互组件/src/ui/review-stage.tsx) | — | ReviewStage | 4 |
| [底层能力/交互组件/src/ui/review-status-badge.tsx](../底层能力/交互组件/src/ui/review-status-badge.tsx) | — | ReviewStatusBadge | 1 |
| [底层能力/交互组件/src/ui/save-status-pill.tsx](../底层能力/交互组件/src/ui/save-status-pill.tsx) | — | SavePillState、SaveStatusPill | 2 |
| [底层能力/交互组件/src/ui/scroll-area.tsx](../底层能力/交互组件/src/ui/scroll-area.tsx) | 滚动容器 · 长版本列表和局部滚动内容 | ScrollArea、ScrollBar | 2 |
| [底层能力/交互组件/src/ui/segmented-control.tsx](../底层能力/交互组件/src/ui/segmented-control.tsx) | — | SegmentedControl | 9 |
| [底层能力/交互组件/src/ui/select.tsx](../底层能力/交互组件/src/ui/select.tsx) | 选择器 · 维度、章节和单项选择，支持键盘定位 | Select、SelectOption | 14 |
| [底层能力/交互组件/src/ui/separator.tsx](../底层能力/交互组件/src/ui/separator.tsx) | 分隔线 · 工具栏与内容分组 | Separator | 1 |
| [底层能力/交互组件/src/ui/sheet.tsx](../底层能力/交互组件/src/ui/sheet.tsx) | 侧边抽屉 · 版本记录、详情和辅助面板 | Sheet、SheetClose、SheetContent、SheetDescription、SheetFooter、SheetHeader、SheetTitle、SheetTrigger | 14 |
| [底层能力/交互组件/src/ui/sidebar.tsx](../底层能力/交互组件/src/ui/sidebar.tsx) | 侧栏 · 平台导航与折叠布局 | Sidebar、SidebarContent、SidebarFooter、SidebarGroup、SidebarGroupAction、SidebarGroupContent、SidebarGroupLabel、SidebarHeader、SidebarInput、SidebarInset、SidebarMenu、SidebarMenuAction、SidebarMenuBadge、SidebarMenuButton、SidebarMenuItem、SidebarMenuSkeleton、SidebarMenuSub、SidebarMenuSubButton、SidebarMenuSubItem、SidebarProvider、SidebarRail、SidebarSeparator、SidebarTrigger、useSidebar | 1 |
| [底层能力/交互组件/src/ui/skeleton.tsx](../底层能力/交互组件/src/ui/skeleton.tsx) | 加载占位 · 内容加载过程 | Skeleton | 2 |
| [底层能力/交互组件/src/ui/stage-path.tsx](../底层能力/交互组件/src/ui/stage-path.tsx) | — | StagePath | 3 |
| [底层能力/交互组件/src/ui/status-badge.tsx](../底层能力/交互组件/src/ui/status-badge.tsx) | 状态栏 · 统一状态目录、语义样式及调度适配 | StatusBadge、StatusDot | 21 |
| [底层能力/交互组件/src/ui/status-catalog.ts](../底层能力/交互组件/src/ui/status-catalog.ts) | — | StatusEntry、StatusTone、domainStatuses、getStatus、reviewStageClass、statusCatalog、statusLabel、statusToneClass、statusTones、toneNames | 7 |
| [底层能力/交互组件/src/ui/stepper.tsx](../底层能力/交互组件/src/ui/stepper.tsx) | — | Step、Stepper | 0 |
| [底层能力/交互组件/src/ui/table.tsx](../底层能力/交互组件/src/ui/table.tsx) | 列表表格 · 语义表格、局部横向滚动和选择状态 | Table、TableBody、TableCaption、TableCell、TableHead、TableHeader、TableRow | 1 |
| [底层能力/交互组件/src/ui/tabs.tsx](../底层能力/交互组件/src/ui/tabs.tsx) | — | Tabs、TabsContent、TabsList、TabsTrigger | 5 |
| [底层能力/交互组件/src/ui/task-board.tsx](../底层能力/交互组件/src/ui/task-board.tsx) | — | SortableTask、TaskBoard、TaskColumn | 2 |
| [底层能力/交互组件/src/ui/task-card.tsx](../底层能力/交互组件/src/ui/task-card.tsx) | — | TaskCard | 2 |
| [底层能力/交互组件/src/ui/text-diff.tsx](../底层能力/交互组件/src/ui/text-diff.tsx) | — | DiffLine、TextDiffView、computeLineDiff、extractReadableLines | 3 |
| [底层能力/交互组件/src/ui/textarea.tsx](../底层能力/交互组件/src/ui/textarea.tsx) | 多行输入 · 说明和长文本编辑 | Textarea、textareaClasses | 8 |
| [底层能力/交互组件/src/ui/tooltip.tsx](../底层能力/交互组件/src/ui/tooltip.tsx) | 提示 · 图标说明和补充帮助 | Tooltip、TooltipContent、TooltipProvider、TooltipTrigger | 2 |

### 原生控制器桥接组件

| 文件 | 登记名称与定位 | 导出或样式 | 引用文件数 |
| --- | --- | --- | --- |
| [底层能力/交互组件/src/ui/native-action-cards.tsx](../底层能力/交互组件/src/ui/native-action-cards.tsx) | — | renderNativeActionCards | 1 |
| [底层能力/交互组件/src/ui/native-collections.tsx](../底层能力/交互组件/src/ui/native-collections.tsx) | 卡片与集合桥接 · 真实Card、Badge、Button组合；统计、筛选与内容卡片统一渲染 | NativeRecord、createNativeRecordCard、renderNativeMetrics、renderNativeSegments、wrapNativeCard | 1 |
| [底层能力/交互组件/src/ui/native-controls.ts](../底层能力/交互组件/src/ui/native-controls.ts) | 原生控件适配 · 迁移页复用 Button、Input、Textarea 样式，保留节点、事件和输入状态 | enhanceNativeControls | 1 |
| [底层能力/交互组件/src/ui/native-dialog.tsx](../底层能力/交互组件/src/ui/native-dialog.tsx) | 原生表单弹窗桥接 · 原生业务控制器直接复用共享 Radix Dialog、焦点与键盘管理 | NativeDialogOptions、openNativeDialog | 1 |
| [底层能力/交互组件/src/ui/native-forms.tsx](../底层能力/交互组件/src/ui/native-forms.tsx) | 原生选择与勾选桥接 · 原生控制器复用 Select、Checkbox，保留值、事件和表单协议 | enhanceNativeForms | 1 |
| [底层能力/交互组件/src/ui/native-retained-dialog.tsx](../底层能力/交互组件/src/ui/native-retained-dialog.tsx) | 保留节点弹窗 · 共享Dialog接管焦点、遮罩和Esc，保留原表单节点与监听器 | mountRetainedDialog | 1 |
| [底层能力/交互组件/src/ui/native-status.tsx](../底层能力/交互组件/src/ui/native-status.tsx) | — | nativeStatusMap、renderNativeStatus | 1 |
| [底层能力/交互组件/src/ui/native-surfaces.tsx](../底层能力/交互组件/src/ui/native-surfaces.tsx) | 原生抽屉与菜单桥接 · 任务控制器复用 Sheet、DropdownMenu，统一焦点和键盘交互 | createNativeMenu、mountNativeSheet | 1 |

### 企划画布专用组件

| 文件 | 登记名称与定位 | 导出或样式 | 引用文件数 |
| --- | --- | --- | --- |
| [底层能力/交互组件/src/ui/ppt-box-tree.tsx](../底层能力/交互组件/src/ui/ppt-box-tree.tsx) | — | CanvasTextSelectionState、SMART_BOX_TYPE_LABELS、SmartBoxBlockOverride、SmartBoxCanvas、SmartBoxItem、SmartBoxNode、SmartBoxNodeType、SmartTextRun、collectBoxNodes、collectEffectiveBoxNodes、findBoxNode、findEffectiveBoxNode、updateBoxNode | 2 |
| [底层能力/交互组件/src/ui/ppt-business-icons.ts](../底层能力/交互组件/src/ui/ppt-business-icons.ts) | — | BUSINESS_ICONS、BUSINESS_ICON_CATEGORIES、BusinessIconBadgeStyle、BusinessIconCategory、BusinessIconDef、buildBusinessIconSvg、renderBusinessIconToPngDataUrl | 2 |
| [底层能力/交互组件/src/ui/ppt-canvas-table.tsx](../底层能力/交互组件/src/ui/ppt-canvas-table.tsx) | — | PptCanvasTable、PptCanvasTableCommitPatch、PptCanvasTableProps | 0 |
| [底层能力/交互组件/src/ui/ppt-floating-toolbar.tsx](../底层能力/交互组件/src/ui/ppt-floating-toolbar.tsx) | — | FloatingRect、PptContextMenu、PptFloatingToolbar、SelectionCrumb | 0 |
| [底层能力/交互组件/src/ui/ppt-format-bar.tsx](../底层能力/交互组件/src/ui/ppt-format-bar.tsx) | — | PptFormatBar | 0 |
| [底层能力/交互组件/src/ui/ppt-free-layer.tsx](../底层能力/交互组件/src/ui/ppt-free-layer.tsx) | — | FreeSlideItem、FreeSlideItemKind、FreeSlideShape、PptFreeLayer、SlideImageCrop | 0 |
| [底层能力/交互组件/src/ui/ppt-inline-rich-text.tsx](../底层能力/交互组件/src/ui/ppt-inline-rich-text.tsx) | — | BoxInlineRichText、CanvasTextSelectionState、TextRunFormatPatch、applyRunsRangeFormat、normalizeSmartRuns | 0 |
| [底层能力/交互组件/src/ui/ppt-slide-skeleton.tsx](../底层能力/交互组件/src/ui/ppt-slide-skeleton.tsx) | — | CanvasTextSelectionState、FloatingRect、FreeSlideItem、FreeSlideItemKind、PptContextMenu、PptFloatingToolbar、PptFormatBar、PptFreeLayer、PptSlideSkeleton、PptTableKind、PptTablePolicy、RATING_GRADE_OPTIONS、RatingColMap、SMART_BLOCK_CATALOG、SMART_BOX_TYPE_LABELS、SMART_PRESET_LABELS、SelectionCrumb、SkeletonBlock、SlideChromeBackground、SlideChromeBackgroundLayer、SlideChromeHeader、SlideChromeHeaderLayer、SlideChromeSpec、SlideColorMap、SlidePreviewImage、SlidePreviewSlot、SlideThemeTokens、SmartBlock、SmartBlockSkin、SmartBlockType、SmartBoxBlockOverride、SmartBoxCanvas、SmartBoxItem、SmartBoxNode、SmartBoxNodeType、SmartCanvasEditorProps、SmartCardTone、SmartCardVariant、SmartLayoutCanvas、SmartLayoutContentModel、SmartLayoutDensity、SmartLayoutItem、SmartLayoutPreset、SmartLayoutSpec、SmartLayoutStyle、SmartRow、SmartRowCol、SmartTextRun、TextRunFormatPatch、applyTsvPaste、collectBoxNodes、collectEffectiveBoxNodes、computeRatingHighlightCells、createDefaultSmartBlock、deleteTableCol、deleteTableRow、deriveSmartCapabilities、detectTablePolicy、findBoxNode、findEffectiveBoxNode、findRatingMatrixCols、insertTableCol、insertTableRow、makeSmartId、normalizeColWidths、normalizeTableRows、parseTsvMatrix、presetToBlockRows、serializeTsvRange、updateBoxNode | 22 |
| [底层能力/交互组件/src/ui/ppt-smart-layout.tsx](../底层能力/交互组件/src/ui/ppt-smart-layout.tsx) | — | SMART_BLOCK_CATALOG、SMART_PRESET_LABELS、SmartBlock、SmartBlockSkin、SmartBlockType、SmartCanvasEditorProps、SmartCardTone、SmartCardVariant、SmartLayoutCanvas、SmartLayoutCanvasProps、SmartLayoutContentModel、SmartLayoutDensity、SmartLayoutItem、SmartLayoutPreset、SmartLayoutSpec、SmartLayoutStyle、SmartRow、SmartRowCol、createDefaultSmartBlock、deriveSmartCapabilities、makeSmartId、presetToBlockRows | 1 |
| [底层能力/交互组件/src/ui/ppt-table-model.ts](../底层能力/交互组件/src/ui/ppt-table-model.ts) | — | PptTableKind、PptTablePolicy、RATING_GRADE_OPTIONS、RatingColMap、applyTsvPaste、computeRatingHighlightCells、deleteTableCol、deleteTableRow、detectTablePolicy、findRatingMatrixCols、insertTableCol、insertTableRow、normalizeColWidths、normalizeTableRows、parseTsvMatrix、serializeTsvRange | 0 |

### 调研专用组件

| 文件 | 登记名称与定位 | 导出或样式 | 引用文件数 |
| --- | --- | --- | --- |
| [底层能力/交互组件/src/ui/research/branch-cards.tsx](../底层能力/交互组件/src/ui/research/branch-cards.tsx) | — | ResearchBranchCards、ResearchBranchCardsProps | 2 |
| [底层能力/交互组件/src/ui/research/document-content.ts](../底层能力/交互组件/src/ui/research/document-content.ts) | — | researchDocumentIsEmpty | 4 |
| [底层能力/交互组件/src/ui/research/drawio-embed.tsx](../底层能力/交互组件/src/ui/research/drawio-embed.tsx) | — | DrawIoEmbed、DrawIoEmbedRef、EventExit、EventExport、EventSave | 0 |
| [底层能力/交互组件/src/ui/research/instructions.ts](../底层能力/交互组件/src/ui/research/instructions.ts) | — | ResearchInstructions、createResearchInstructionCallout、isResearchInstruction、researchFinalContent、researchWorkspaceValue、syncResearchInstructionSources、withResearchInstructions | 6 |
| [底层能力/交互组件/src/ui/research/native-editor.tsx](../底层能力/交互组件/src/ui/research/native-editor.tsx) | — | NativeResearchEditor、ResearchEditorHandle、ResearchSharedToolbar、researchBlockAction、validateResearchDocument | 9 |
| [底层能力/交互组件/src/ui/research/outline-utils.ts](../底层能力/交互组件/src/ui/research/outline-utils.ts) | — | OutlineNodeLike、OutlineNodeStats、ResearchOutlineMeta、buildResearchOutlineMeta、researchNodeExcerpt、researchNodeHasFindings、researchNodeHasOwnScaffold | 4 |

### 样式文件

| 文件 | 登记名称与定位 | 导出或样式 | 引用文件数 |
| --- | --- | --- | --- |
| [底层能力/交互组件/src/ui/action-toast.css](../底层能力/交互组件/src/ui/action-toast.css) | — | action-toast 样式 | 0 |
| [底层能力/交互组件/src/ui/document-workspace.css](../底层能力/交互组件/src/ui/document-workspace.css) | — | document-workspace 样式 | 0 |
| [底层能力/交互组件/src/ui/loading-indicator.css](../底层能力/交互组件/src/ui/loading-indicator.css) | — | loading-indicator 样式 | 0 |
| [底层能力/交互组件/src/ui/month-agenda-calendar.css](../底层能力/交互组件/src/ui/month-agenda-calendar.css) | — | month-agenda-calendar 样式 | 0 |
| [底层能力/交互组件/src/ui/native-layout.css](../底层能力/交互组件/src/ui/native-layout.css) | — | native-layout 样式 | 1 |
| [底层能力/交互组件/src/ui/nested-table.css](../底层能力/交互组件/src/ui/nested-table.css) | — | nested-table 样式 | 0 |
| [底层能力/交互组件/src/ui/page-layout.css](../底层能力/交互组件/src/ui/page-layout.css) | — | page-layout 样式 | 0 |
| [底层能力/交互组件/src/ui/project-library.css](../底层能力/交互组件/src/ui/project-library.css) | — | project-library 样式 | 0 |
| [底层能力/交互组件/src/ui/research/branch-cards.css](../底层能力/交互组件/src/ui/research/branch-cards.css) | — | branch-cards 样式 | 0 |
| [底层能力/交互组件/src/ui/review-record-card.css](../底层能力/交互组件/src/ui/review-record-card.css) | — | review-record-card 样式 | 0 |
| [底层能力/交互组件/src/ui/save-status-pill.css](../底层能力/交互组件/src/ui/save-status-pill.css) | — | save-status-pill 样式 | 0 |
| [底层能力/交互组件/src/ui/status.css](../底层能力/交互组件/src/ui/status.css) | — | status 样式 | 0 |
| [底层能力/交互组件/src/ui/text-diff.css](../底层能力/交互组件/src/ui/text-diff.css) | — | text-diff 样式 | 0 |

## 共享表格组件

通过 `@capability-table/*` 引用。

### 表格入口

| 入口 | 导出或职责 | 引用文件数 |
| --- | --- | --- |
| [底层能力/表格组件/src/contract.js](../底层能力/表格组件/src/contract.js) | VALUE_TYPES、coerceCell、columnsFromHeaders、createIdFactory、displayCell、fieldIndex、headerRow、importRows、isFormulaInput、locateErrors、normalizeColumns、parseCsv、readRows、toCsv | 0 |
| [底层能力/表格组件/src/data-table.tsx](../底层能力/表格组件/src/data-table.tsx) | DataColumn、DataTable、NestedTable、NestedTableProps | 18 |
| [底层能力/表格组件/src/io.js](../底层能力/表格组件/src/io.js) | buildXlsx、parseXlsx | 0 |
| [底层能力/表格组件/src/kernel.js](../底层能力/表格组件/src/kernel.js) | mountTable | 0 |
| [底层能力/表格组件/src/native-data-table.tsx](../底层能力/表格组件/src/native-data-table.tsx) | renderNativeDataTable | 1 |
| [底层能力/表格组件/src/preview.js](../底层能力/表格组件/src/preview.js) | 内部入口 · action、download、renderCommit、showNotice | 0 |
| [底层能力/表格组件/src/style.css](../底层能力/表格组件/src/style.css) | style 样式 | 0 |

## 前端历史兼容层

**历史兼容层：新增共享组件禁止放入此处，统一放入 `底层能力/交互组件/src/ui/`**

### 兼容入口

| 入口 | 导出或职责 | 引用文件数 |
| --- | --- | --- |
| [web/src/components/ui/avatar.tsx](../web/src/components/ui/avatar.tsx) | Avatar、AvatarBadge、AvatarFallback、AvatarGroup、AvatarGroupCount、AvatarImage | 0 |
| [web/src/components/ui/breadcrumb.tsx](../web/src/components/ui/breadcrumb.tsx) | Breadcrumb、BreadcrumbEllipsis、BreadcrumbItem、BreadcrumbLink、BreadcrumbList、BreadcrumbPage、BreadcrumbSeparator | 0 |
| [web/src/components/ui/button.tsx](../web/src/components/ui/button.tsx) | Button、buttonVariants | 7 |
| [web/src/components/ui/card.tsx](../web/src/components/ui/card.tsx) | Card、CardAction、CardContent、CardDescription、CardFooter、CardHeader、CardTitle | 1 |
| [web/src/components/ui/chart.tsx](../web/src/components/ui/chart.tsx) | ChartConfig、ChartContainer、ChartLegend、ChartLegendContent、ChartStyle、ChartTooltip、ChartTooltipContent | 0 |
| [web/src/components/ui/command.tsx](../web/src/components/ui/command.tsx) | Command、CommandDialog、CommandEmpty、CommandGroup、CommandInput、CommandItem、CommandList、CommandSeparator、CommandShortcut | 1 |
| [web/src/components/ui/dialog.tsx](../web/src/components/ui/dialog.tsx) | Dialog、DialogClose、DialogContent、DialogDescription、DialogFooter、DialogHeader、DialogOverlay、DialogPortal、DialogTitle、DialogTrigger | 1 |
| [web/src/components/ui/dropdown-menu.tsx](../web/src/components/ui/dropdown-menu.tsx) | DropdownMenu、DropdownMenuCheckboxItem、DropdownMenuContent、DropdownMenuGroup、DropdownMenuItem、DropdownMenuLabel、DropdownMenuPortal、DropdownMenuRadioGroup、DropdownMenuRadioItem、DropdownMenuSeparator、DropdownMenuShortcut、DropdownMenuSub、DropdownMenuSubContent、DropdownMenuSubTrigger、DropdownMenuTrigger | 1 |
| [web/src/components/ui/input-group.tsx](../web/src/components/ui/input-group.tsx) | InputGroup、InputGroupAddon、InputGroupButton、InputGroupInput、InputGroupText、InputGroupTextarea | 0 |
| [web/src/components/ui/input.tsx](../web/src/components/ui/input.tsx) | Input、inputClasses | 2 |
| [web/src/components/ui/scroll-area.tsx](../web/src/components/ui/scroll-area.tsx) | ScrollArea、ScrollBar | 0 |
| [web/src/components/ui/separator.tsx](../web/src/components/ui/separator.tsx) | Separator | 1 |
| [web/src/components/ui/sheet.tsx](../web/src/components/ui/sheet.tsx) | Sheet、SheetClose、SheetContent、SheetDescription、SheetFooter、SheetHeader、SheetTitle、SheetTrigger | 0 |
| [web/src/components/ui/sidebar.tsx](../web/src/components/ui/sidebar.tsx) | Sidebar、SidebarContent、SidebarFooter、SidebarGroup、SidebarGroupAction、SidebarGroupContent、SidebarGroupLabel、SidebarHeader、SidebarInput、SidebarInset、SidebarMenu、SidebarMenuAction、SidebarMenuBadge、SidebarMenuButton、SidebarMenuItem、SidebarMenuSkeleton、SidebarMenuSub、SidebarMenuSubButton、SidebarMenuSubItem、SidebarProvider、SidebarRail、SidebarSeparator、SidebarTrigger、useSidebar | 2 |
| [web/src/components/ui/skeleton.tsx](../web/src/components/ui/skeleton.tsx) | Skeleton | 0 |
| [web/src/components/ui/textarea.tsx](../web/src/components/ui/textarea.tsx) | Textarea、textareaClasses | 1 |
| [web/src/components/ui/tooltip.tsx](../web/src/components/ui/tooltip.tsx) | Tooltip、TooltipContent、TooltipProvider、TooltipTrigger | 1 |

## 统一状态目录

状态语义以 [底层能力/交互组件/src/ui/status-catalog.ts](../底层能力/交互组件/src/ui/status-catalog.ts) 为唯一来源。所有业务域共用 [底层能力/交互组件/src/ui/status-badge.tsx](../底层能力/交互组件/src/ui/status-badge.tsx) 的 StatusBadge、StatusDot，按业务域与状态值展示。

### 按业务域查询

| 业务域 | 名称 | 状态值（展示名） |
| --- | --- | --- |
| account | 账号状态 | active（启用）、inactive（停用）、password（待修改密码） |
| ai-check | 流程检查结论 | fail（检查不通过）、pass（检查通过）、unknown（没给明确结论） |
| ai-check-state | 检查执行状态 | failed（检查没跑成）、manual（人工确认）、running（检查中） |
| ai-collab | 协作任务 | archived（已归档）、attention（需关注）、cancelled（已取消）、completed（已完成）、draft（草稿）、failed（失败）、interrupted（中断）、queued（待执行）、ready（已完成）、running（执行中） |
| ai-run | 调度流程 | cancelled（已取消）、checking（检查中）、failed（失败）、paused（已暂停）、running（执行中）、success（已完成）、waiting（等待确认） |
| ai-step | 流程步骤 | cancelled（已取消）、checking（检查中）、failed（失败）、pending（待执行）、running（执行中）、skipped（已跳过）、success（完成）、waiting（等确认） |
| ai-task | 调度任务 | approval_required（等待审批）、archived（已归档）、cancelled（已取消）、completed（已完成）、draft（草稿）、failed（失败）、interrupted（被中断）、queued（排队中）、quota_exhausted（额度不足）、running（执行中）、waiting_approval（等确认）、waiting_user（等待处理） |
| approval-demo | 事项审核 | approved（已通过）、pending（待审核）、rejected（已驳回）、returned（已退回） |
| bid | 应标满足情况 | full（完全满足）、high（特做满足：高成本/长周期）、low（特做满足：低成本/短周期）、none（无法）、unknown（待核实） |
| connection | 服务连接 | offline（离线）、online（在线）、pending（检测中） |
| coverage | 企划覆盖与纳入 | covered（现有覆盖）、existing（现有覆盖）、missing（未覆盖）、no（不纳入）、pending（未选择）、planned（本次企划）、project（本次企划）、uncovered（未覆盖）、yes（规划纳入） |
| device | 设备规划状态 | 企划产品（企划产品）、已有产品（已有产品）、待核实（待核实）、未有产品（未有产品） |
| dimension | 企划维度 | applied（已应用）、na（不适用）、pending（待完善） |
| exhibition | 展期状态 | cancelled（取消）、postponed（延期）、scheduled（正常）、tbd（日期待定） |
| feedback | 读取与保存提示 | dirty（有未保存修改）、draft（纪要草稿）、empty（暂无记录）、failed（读取失败）、loading（读取中…）、saved（记录已留存） |
| flow-config | 调度流程配置 | active（启用）、disabled（停用） |
| lifecycle | 资料状态 | active（在用项目）、archived（已归档）、deleted（已删除） |
| minutes | 会议纪要 | confirmed（已确认）、draft（草稿已保存）、empty（待填写）、none（无待处理评审） |
| outcome | 评审结论 | fail（不通过）、none（暂无结论）、pass（通过）、pending（待确认） |
| path | 阶段路径标记 | completed（已走过）、current（当前阶段）、pending（未到达） |
| planning-save | 企划编辑与保存 | 只读预览（只读预览）、尚未保存到服务器（尚未保存到服务器）、工作模式（工作模式）、已保存并应用（已保存并应用）、已结束编辑（已结束编辑）、已自动暂存（已自动暂存）、未保存到服务器（未保存到服务器）、正在保存…（正在保存…）、编辑资格待核对（编辑资格待核对）、草稿已保存（草稿已保存） |
| publication | 成果状态 | history（历史正式成果）、latest（最新正式成果） |
| request | 任务重启审核 | approved（已批准）、pending（待审核）、rejected（已驳回） |
| research-save | 调研保存 | 保存已暂停（保存已暂停）、已保存（已保存）、有修改（有修改）、正在保存…（正在保存…） |
| research-stage | 调研进度 | content（调研中）、done（已完成）、final（最终评审）、internal（内部评审） |
| review | 评审记录 | pending（待评审）、submitted（已提交纪要）、withdrawn（历史无效评审） |
| review-stage | 评审阶段 | final（最终评审）、internal（内部评审） |
| runner | 执行器连接 | busy（忙碌）、idle（空闲）、offline（离线）、online（在线）、unconnected（未连接） |
| support | 功能支持情况 | no（不支持）、partial（部分支持／选配）、unknown（未知／待核实）、yes（支持） |
| task | 任务状态 | active（进行中）、paused（暂停中）、readonly（只读）、reopen（重新开启待审核）、review（待评审） |
| task-stage | 任务阶段 | done（已完成）、final（最终评审）、internal（内部评审）、planning（企划任务）、research（调研任务） |
| template | 模版状态 | applied（已应用）、default（默认）、dirty（已有临时修改）、disabled（已停用）、draft（草稿）、enabled（已启用）、imported（已导入）、preview（预览版本）、readonly（只读预览）、temporary（临时体验） |
| timing | 阶段计划 | finished（已结束）、overdue（已逾期）、scheduled（按计划）、soon（即将到期）、unset（未设计划） |
| workflow | 业务流程 | content（内容完善）、ended（已结束）、established（已正式立项）、final（最终评审）、internal（内部评审）、transferred（已转企划） |
