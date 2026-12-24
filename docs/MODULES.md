# 模块索引
> 索引 ｜ 2026-12-23 ｜ 页面、路由、前后端与测试定位

[SITE](../.stitch/SITE.md) 是设计地图，只列设计入口。本表定位运行时 Hash、别名、前后端文件、API 和回归测试。

先看 [App.tsx](../web/src/App.tsx) 的初始化、Hash 变化和 `openPage`，再查[侧栏](../web/src/components/app-sidebar.tsx)和 [HTTP 分发](../backend/http_server.py)。下表的 `#` 表示浏览器 Hash，其余为菜单或协议入口。API 列中以 `/` 开头的路径为完整前缀，其余相对于 `/platform/v2/`。

| 页面或入口 | 前端 | API → 后端 | 回归测试 |
| --- | --- | --- | --- |
| 登录、会话、改密 | [login-page](../web/src/components/login-page.tsx) · [platform-api](../web/src/lib/platform-api.ts) | `/platform/login`、`/platform/logout`、`/platform/session`、`/platform/password`、`/api/auth/dingtalk` · [identity](../backend/identity.py) · [钉钉回调](../backend/dingtalk_http.py) | [身份](../tests/test_backend.py) · [扫码](../tests/test_dingtalk.py) |
| 人员管理 | [personnel-page](../web/src/components/personnel-page.tsx) | `/platform/accounts` · `/platform/accounts/operations`（POST 提交生命周期操作，追加 `/preflight` 预检，追加 `/<id>` 用 GET/HEAD 查结果）· `/platform/accounts/events`（GET/HEAD 查事件）· `/platform/accounts/directory/sync-jobs`（POST 启动，按 current 或任务 ID 查询）· [生命周期](../backend/personnel.py) · [组织同步](../backend/dingtalk_directory.py) | [操作](../tests/test_personnel_lifecycle.py) · [目录](../tests/test_dingtalk_directory.py) · [后台任务](../tests/test_dingtalk_sync_jobs.py) |
| `#planning/overview` 数据总览，兼容 `#planning/dashboard`、`#planning` | [overview](../web/src/components/overview.tsx) · [迁入历史](../web/src/components/dashboard-page.tsx) | `work-overview` · [本人统计](../backend/work_overview.py) · `planning-dashboard` · [历史快照](../backend/dashboard_snapshot.py) | [总览](../tests/test_work_overview.py) |
| `#planning/tasks` 任务进度主入口，兼容 `#planning/progress`，两者均可追加 `/<任务ID>` 打开详情 | [task-progress-page](../web/src/components/task-progress-page.tsx) | `reviews/tasks` · [任务](../backend/unified_tasks.py) · `reviews/progress` · [计划与排序](../backend/task_progress.py) | [统一任务](../tests/test_unified_tasks.py) |
| `#planning/research`、`/{id}` | [项目库](../web/src/components/dossier/dossier-library.tsx) · [正式长卷](../web/src/components/dossier/dossier-page.tsx) · [客户端](../web/src/lib/dossier-api.ts) | `reviews/dossiers` · [路由](../backend/task_dossiers_http.py) · [建项与保存](../backend/task_dossiers.py) · [存储结构](../backend/task_dossier_schema.py) · [隔离副本](../scripts/research_backup.py) | [存储与回滚](../tests/test_task_dossiers.py) · [建项与权限](../tests/task-dossiers.browser.cjs) · [编辑](../tests/dossier.browser.cjs) · [交互回归](../tests/dossier-inheritance.browser.cjs) |
| `#planning/research` 下的 `/{id}/versions/{major.minor}`、个人示例、编辑历史 | [工具与恢复](../web/src/components/dossier/dossier-tools.tsx) · [本机草稿](../web/src/lib/dossier-drafts.ts) | [导入](../backend/dossier_library.py) · [编辑历史](../backend/dossier_history.py) · [冻结与成果](../backend/dossier_material.py) | [专项](../tests/test_dossier_round.py) · [浏览器](../tests/dossier-round.browser.cjs) · [恢复](../tests/dossier-recovery.browser.cjs) |
| `#planning/dossier` 及原内测详情书签 | 跳回调研中心，不沿用内测 ID | 保留独立内测接口 `dossier` · [路由](../backend/research_v2_http.py) · [独立库](../backend/research_v2.py) · [导入导出](../backend/research_v2_import.py) | [调研](../tests/test_research_v2.py) · [归档](../tests/test_research_v2_import.py) |
| `#planning/scorecards`（详情追加 `/{id}`） | [竞品跑分表](../web/src/components/scorecards/scorecard-page.tsx) · [模型](../web/src/lib/scorecard.ts) · [计分](../web/src/lib/scorecard-math.ts) · [报告](../web/src/components/scorecards/report.tsx) · [导入导出](../web/src/components/scorecards/transfer.tsx) · [保存](../web/src/hooks/use-scorecard.ts) | `/platform/v2/scorecards` · [路由](../backend/scorecards_http.py) · [独立库](../backend/scorecards.py) · [结构校验](../backend/scorecard_document.py) · [图片](../backend/scorecard_assets.py) | [计分规则](../tests/scorecard-math.test.mjs) · [存储与权限](../tests/test_scorecards.py) · [浏览器](../tests/scorecards.browser.cjs) |
| 旧调研兼容与管理代理 | [research-page](../web/src/components/research-page.tsx) · [导入](../web/src/lib/research-import.ts) | `research` · [路由](../backend/research_http.py) · [正文](../backend/research.py) · [历史版本](../backend/research_management.py) | [调研](../tests/test_research.py) |
| `#planning/center`（`#planning/projects*` 改写至此） | [项目库](../web/src/components/planning-center-library.tsx) · [工作台](../web/src/components/planning-center-workspace.tsx) | `planning-center` · [路由](../backend/planning_center_http.py) · [存储](../backend/planning_center.py) · [PPTX](../backend/ppt_ooxml.py) | [企划流程](../tests/test_planning_center_workflow.py) |
| 旧企划历史（新建任务走任务进度） | [历史读取](../web/src/components/workflow-actions.tsx) | `/platform/v2/planning-projects` 只读本人列表、详情和维度版本，授权后写请求返回 410 · [项目](../backend/planning_projects.py) · [分发](../backend/http_server.py) | [只读边界](../tests/test_backend.py) |
| 旧企划模板包管理与预览 | 无独立前端入口，当前企划目录模板页使用 `planning-directory-templates` | `/platform/v2/planning-templates` · [旧包管理](../backend/planning_templates.py) · [版本迁移](../backend/planning_templates_v2.py) | [预览、导入与应用](../tests/test_backend.py) |
| `#planning/templates`（默认调研）、`#planning/templates/research`、`#planning/templates/planning` | [templates-page](../web/src/components/templates-page.tsx) · [目录详情](../web/src/components/planning-directory-template-detail.tsx) | `reviews/dossiers/library` · [长卷模板](../web/src/components/dossier/dossier-templates.tsx) · `research-templates` · [旧调研模板](../backend/research_templates.py) · `planning-directory-templates` · [企划目录](../backend/planning_directory_templates.py) | [调研](../tests/test_research_templates_mgmt.py) · [企划](../tests/test_planning_directory_templates.py) |
| `#planning/reviews` | [reviews-page](../web/src/components/reviews-page.tsx) | `reviews` · [路由](../backend/reviews_http.py) · [流转](../backend/reviews.py) · [表结构](../backend/review_schema.py) | [评审](../tests/test_reviews.py) |
| 审核中心、`#planning/outputs` | [重启审核](../web/src/components/task-requests.tsx) · [其他事项演示](../web/src/components/approval-center.tsx) · [正式产出](../web/src/components/task-artifacts.tsx) | `reviews/requests`、`reviews/publications` · [Tasks](../backend/unified_tasks.py) | [重启与发布](../tests/test_unified_tasks.py) · [审核工作区](../tests/approval-center.browser.cjs) |
| `#planning/exhibitions` | [exhibitions-page](../web/src/components/exhibitions-page.tsx) | `exhibitions` · [展会](../backend/exhibitions.py) · [导入模板](../backend/assets/exhibitions-import-template.xlsx) | [接口](../tests/test_exhibitions.py) · [标签](../tests/exhibitions-tag-permissions.browser.mjs) |
| 数据管控（管理员）· `#management/data-control/` 下的九个视图见表后 | [页面](../web/src/components/data-control/data-control-page.tsx) · [状态](../web/src/hooks/use-data-control.ts) · [适配](../web/src/lib/data-control-api.ts) | `data-control` · [路由](../backend/data_control_http.py) · [操作](../backend/data_control.py) · [清理](../backend/data_control_maintenance.py) | [隔离回归](../tests/test_data_control.py) |
| `#management`、`#management/annual`、`#management/tasks`、`#management/weekly`、`#management/monthly`、`#management/others`（管理员） | [管理中心](../web/src/components/management-center-page.tsx) · [报告编辑器](../web/src/components/management-report-editor.tsx) | `/platform/v2/management` · [路由](../backend/management_http.py) · [管理记录](../backend/management.py) | [管理中心](../tests/test_management.py) |
| 审核中心（能力库发布） | [审核工作区](../web/src/components/task-requests.tsx) · [发布审核](../web/src/components/hub-publish-review.tsx) | `/platform/hub` · [路由](../backend/hub_http.py) | [发布审核](../tests/test_hub_approval_edit.py) |
| `#hub/square`、`#hub/workspace`、`#hub/admin` | [hub-page](../web/src/components/hub-page.tsx) | `/platform/hub` · [路由](../backend/hub_http.py) · [能力、审核与工具包](../backend/hub_store.py) | [核心](../tests/test_hub.py) · [明细](../tests/test_hub_details.py) · [互动](../tests/test_hub_social.py) |
| 已停用的旧书签 `#ai/worksite`、`#ai/collab`、`#ai/artifacts`、`#ai/templates`、`#ai/runner`、`#ai/stats`、`#ai/settings` | [按权限跳转](../web/src/App.tsx)至数据总览或底层能力，不加载调度页 | `/ai` 和子路径返回 410，保留[网关源码](../services/ai-gateway/README.md) | [下线回归](../tests/scheduler-offline.browser.cjs) |
| 已停用的执行器入口 | 不再配对、领单、接收心跳或回传 | `/platform/runner` 和子路径由[平台](../backend/http_server.py)返回 410 | [接口与会话](../tests/test_backend.py) |
| `#capabilities`（默认表格）、`#capabilities/table`、`#capabilities/interaction`、`#capabilities/type`、`#capabilities/status` | [组件示例](../web/src/components/capability-pages.tsx) · [状态页](../web/src/components/status-page.tsx) | [共享交互](../底层能力/交互组件/README.md) · [共享表格](../底层能力/表格组件/README.md) | [状态目录](../tests/status-catalog.browser.cjs) |

## 数据管控子路由

以下路径均接在 `#management/data-control/` 后。按[路由解析与生成](../web/src/hooks/use-data-control.ts)，根入口、空路径和未识别的子路径默认显示全部任务（`tasks-all`）。各视图用 `?item=` 传递记录 ID，生成链接时编码，解析时读取为 `itemId`，缺省为 `null`。

| 子路径 | 视图 |
| --- | --- |
| `tasks` | 全部任务（默认） |
| `tasks/research` | 调研任务 |
| `tasks/planning` | 企划任务 |
| `reviews` | 评审 |
| `people` | 人员。`#management/data-control/people/` 后有附加路径仍进入人员视图，路径后缀不作为记录 ID。 |
| `outputs` | 正式成果 |
| `trash` | 回收站 |
| `events` | 操作记录 |
| `executions` | 执行记录 |
