# 底层能力中心历史静态页面
> 工程 ｜ 2026-12-18 ｜ 历史入口与当前 React 实现

## 历史资源

[index.html](index.html) 保留旧导航和嵌入式演示框架，[app.js](app.js) 处理视图切换与侧栏交互，[style.css](style.css) 提供静态页样式。
这三个文件仅供历史对照。未经授权不得恢复旧入口，也不要在本目录新增现行业务功能。

## 当前入口

从平台的「底层能力」进入。[App.tsx](../../web/src/App.tsx) 解析 `#capabilities/table` 等 Hash 并渲染 React 页面。
表格、交互和文字示例见 [capability-pages.tsx](../../web/src/components/capability-pages.tsx)，状态栏见 [status-page.tsx](../../web/src/components/status-page.tsx)。路由和回归用例见[模块索引](../../docs/MODULES.md)。
