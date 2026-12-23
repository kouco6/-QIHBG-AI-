# V2.0 前端开发

完成 [AGENTS.md](../AGENTS.md) 必读层后，前端任务读本文及[项目技能](../.agents/skills/v2-stitch-ui/SKILL.md)。设计台账只按屏幕名查所需条目，不通读。

本机联调按[启动说明](../README.md)构建并启动独立后端，另开终端运行 `npm --prefix web run dev`。默认代理目标为 `http://127.0.0.1:8780`，其他端口设置 `VITE_PLATFORM_TARGET`。Vite 代理和入口见 [vite.config.ts](vite.config.ts)，生产环境由独立后端提供 `web/dist`。

## 定位代码

- [App.tsx](src/App.tsx)负责会话、顶部栏、模块、路由和离开保护。菜单见[侧栏](src/components/app-sidebar.tsx)，全局查找见[搜索](src/components/search-command.tsx)。页面、接口与测试按[模块索引](../docs/MODULES.md)查找。
- [platform-api.ts](src/lib/platform-api.ts)封装平台请求。保存沿用各模块的版本校验、草稿、重试、冲突和权限处理方式，差异见[保存协议](../docs/工程-保存协议.md)。切换路由保留未保存提示。管理工作台使用[专用代理](src/lib/data-control-workbench.ts)。
- 原调度 [scheduler.html](scheduler.html) 仅保留源码，不再构建或提供页面。原书签按账号权限跳转至数据总览或底层能力。保留原控制器、DOM 钩子与消息协议。保护 [PPT 画布](../底层能力/交互组件/src/ui/ppt-box-tree.tsx)、[调研编辑器与绘图](../docs/手册-调研编辑器与绘图.md)。
- [主题与字体](src/index.css)统一浅暗令牌和离线 Noto Sans SC。共享控件从 [底层能力/交互组件/src/ui](../底层能力/交互组件/src/ui/) 通过 [`@capability-ui/*`](../底层能力/交互组件/README.md) 引用，通用列表用 [@capability-table/data-table](../底层能力/表格组件/README.md)。别名同步维护 Vite、[TypeScript](tsconfig.app.json) 和 Tailwind 扫描范围。

## 新增页面 / 菜单清单

按[项目技能的前端开发约束](../.agents/skills/v2-stitch-ui/SKILL.md#前端开发约束)锁定顶栏与侧栏的布局、尺寸、主题配色和交互框架。经用户确认的新业务任务可按规范新增菜单项，同步更新路由、搜索和权限。

1. **页面入口** 在 [App.tsx](src/App.tsx) 导入组件，补齐 `PageId` 和对应的渲染分支，核对所属模块与 `permittedModules`。
2. **路由** 对照首次加载、`followHash` 和 `openPage` 的读写逻辑。保留 Hash 别名，例如 `progress` 对应 `#planning/tasks`，旧的 `#planning/projects` 转到 `#planning/center`。
3. **侧栏** 在 [app-sidebar.tsx](src/components/app-sidebar.tsx) 核对菜单数组、分组、角色过滤与选中态。检查 `SidebarMenuList` 的显式 `onClick` 条件，确保点击能触发 `onSelect`。
4. **搜索** 同步 [search-command.tsx](src/components/search-command.tsx) 的 `entries`。调研中心支持从“调研工作台”搜索词跳转，仅向有企划权限者显示。其他静态条目仍只关闭弹窗。
5. **离开保护** 有未保存内容时接入 `leaveGuard`，验证切页、切模块和修改 Hash 时取消离开能保留原页与输入。
6. **接口与权限** 对照[后端分发](../backend/http_server.py)核对会话、角色和模块授权。检查 [Vite 代理](vite.config.ts) 的 `/platform` 和 `/api/auth/dingtalk` 是否覆盖所用前缀。
7. **地图与台账** 更新[模块索引](../docs/MODULES.md)的路由、源码、接口和测试。多页任务增量维护 [SITE.md](../.stitch/SITE.md)。以平台路由为屏幕名，按[项目技能](../.agents/skills/v2-stitch-ui/SKILL.md#流程补充)处理选稿与例外，只登记真实的[台账](../.stitch/metadata.json)条目。
8. **回归** 在 [tests](../tests/) 补相关用例，覆盖菜单点击、深链接刷新、无权限直达、保存与取消离开，再按下节验收。

## 既有页面与组件

- 按[既有功能与回归保护](../AGENTS.md#既有功能与回归保护)确认要保留的内容。接入平台时分开核对外框、业务流程和原有交互。更换入口、保存接口或数据结构时，逐项确认原来的操作在新入口仍能完成。使用相同数据核对搜索和筛选的组合、历史版本的阅读位置、返回来源和刷新后的状态。
- 删除或改名组件、样式、事件和路由前，搜索直接引用、别名、动态类名与共享调用方。尤其核对 CSS Modules 被其他组件使用的类。改后在受影响页面查看计算样式、相对位置、焦点和可点击范围。构建成功不能证明样式仍生效。
- 从用户能看见的起点操作。例如移入具体内容，确认入口出现，移动到入口并点击，核对插入的位置、撤销和重载结果。隐藏时点原位置不得触发误操作。键盘需验证聚焦、触发和退出，触屏需验证无悬停也能完成操作。
- 业务状态改变时，分别核对工具栏、正文、目录、菜单、快捷键、拖放、上传和自动保存。按[保存协议](../docs/工程-保存协议.md)区分临时断网、版本冲突和失去权限，核对现有输入、后续请求和重载结果。只读提示与可操作范围必须一致。

## 页面开发与验收

1. 先按[任务分级](../AGENTS.md#任务分级)确定是否出稿和独立点击。修改前运行 `npm --prefix web run build`，页面任务按[项目技能](../.agents/skills/v2-stitch-ui/SKILL.md)选择技能组合并遵守前端约束。
2. 工具不可用按[中断处理](../.agents/skills/v2-stitch-ui/SKILL.md#stitch-不可用时)执行。出稿查 [DESIGN](../.stitch/DESIGN.md) 和[交互规范](../.stitch/UPGRADE-PATTERNS.md)。
3. 改后从根目录运行 `node scripts/check.mjs`，用临时账号和隔离数据验证键盘焦点、溢出、权限、保存与异常路径。夹具与专项命令见[测试与隔离验证](../tests/README.md)。
4. 需要选稿或独立点击时，按[三卡点执行规范](../.agents/skills/v2-stitch-ui/SKILL.md#三卡点执行规范)执行。权限页须分别验证允许、拒绝和撤权后的行为。

进度更新与交接见 [AGENTS.md 的文档与收尾](../AGENTS.md#文档与收尾)。
