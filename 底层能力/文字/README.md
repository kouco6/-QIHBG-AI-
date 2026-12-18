# 离线字体
> 工程 ｜ 2026-12-18 ｜ 字体资产、运行引用与许可

## 当前引用与保留资产

- 主前端的 [index.css](../../web/src/index.css) 直接导入 [Noto Sans SC 字体声明](fonts/noto-sans-sc/noto-sans-sc.css)，从本地加载简体中文和拉丁字符的 WOFF2 文件。
- [旧模板包迁移](../../backend/planning_templates_v2.py)中的 `migrate_package` 将 Noto Sans SC 的样式表和字体文件复制到包内的 `assets/v2-fonts/`，并将许可正文写入包内的 `license.json`。
- [MiSans 目录](fonts/misans/)保留字体子集和 [MiSans.min.css](fonts/misans/MiSans.min.css)。主样式将 MiSans 列为后备字体，未直接导入这份样式表。仅凭字体栈不能确认浏览器加载了本地子集。

## 更新时核对

1. 对照字体声明与文件名，检查 Noto Sans SC 的 400、500、700 三档字重和两组字符范围。
2. 保留并核对 [Noto Sans SC 许可](fonts/noto-sans-sc/OFL.txt)与 [MiSans 许可](fonts/misans/LICENSE)，同时检查旧模板包中的许可副本。
3. 断网后分别打开[文字示例](../../web/src/components/capability-pages.tsx)和迁移后的模板，检查中英文、数字、标点及不同字重。
   用浏览器开发者工具确认实际渲染字体和资源加载结果。
