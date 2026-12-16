# 企划设计平台 V2.0

独立运行的 React 前端、Python API、SQLite 业务库和按账号隔离的 Node 调度服务。所有命令从本工程根目录执行。

**找代码** 用[模块索引](docs/工程边界.md)。**开始协作** 先读[进度与交接](进度&规则.md)、本文和工程边界，遵守 [AGENTS.md](AGENTS.md)。企划工作台另有[固定版式基线](docs/企划中心定位与重塑方案-20261209.md)。

## 本机启动

准备 Python 3.12+、Node.js 22.18+ 和 npm。首次构建需要获取前端依赖与锁定的 Draw.io 资源。PPT 图标、WebP 转换和部分图像处理还会用到 Pillow 或 NumPy，版式工具依赖见[制包指令](docs/Codex-1比1弹性版式数据包制作指令.md)。

```sh
python3.12 scripts/build.py
python3.12 scripts/run.py --port 8780
```

- 打开终端打印的 [本机地址](http://127.0.0.1:8780/)。空账号库首次启动会打印管理员 `bg` 的一次性临时密码，首次登录须改密。Ctrl+C 停止服务。
- macOS 双击 [启动V2.0.command](启动V2.0.command) 查找 `python3.12`，使用 8793，匹配当前构建时复用服务。Windows 双击 [启动V2.0.bat](启动V2.0.bat) 使用 `python` 构建并按默认端口 8780 启动。
- 默认数据目录为根目录下的 `data/`。隔离试运行可用 `python3.12 scripts/run.py --port 8794 --data-dir .runtime/test-instance`，选用空目录和空闲端口。同一数据目录只能由一个启动器持有。可选[钉钉登录和通讯录配置](docs/钉钉登录接入-20261211.md)须匹配后端端口。
- 前端热更新、共享组件和验收命令见 [web/README.md](web/README.md)。运行时入口见 [run.py](scripts/run.py)、[runtime.py](backend/runtime.py) 和 [http_server.py](backend/http_server.py)。

## 按问题查阅

| 需要处理的事 | 入口 |
| --- | --- |
| 路由、API、存储、测试 | [工程边界与模块索引](docs/工程边界.md) |
| 新建任务、提审、退回升版、正式成果、回收与管理操作 | [任务与数据管控](docs/任务与数据管控.md) |
| 目录模板、换版、历史、内容导入和导出 | [企划中心规则与实现差距](docs/企划中心定位与重塑方案-20261209.md) |
| 从 PPT 制作版式 | [原生单页包](docs/GPT单页版式数据包制作指令.md) · [弹性版式包](docs/Codex-1比1弹性版式数据包制作指令.md) |
| 调研目录、编辑器、绘图、许可与备份 | [行业模板](docs/行业调研模板目录-V1.2.md) · [集成维护](docs/docmost/维护与独立部署.md) |
| 组件选型、状态、表格 | [交互组件](底层能力/交互组件/README.md) · [表格组件](底层能力/表格组件/README.md) |

## 验证和源码交付

### 每次改动的最小检查

在已安装依赖、仅含源码与合成数据的独立副本中逐条运行。每条都要记录退出码。扫描发现疑似凭据时只显示路径和行号并返回 1，读取失败返回 2。不要把命中的内容粘贴到报告。UI 令牌与 Python 全量回归的已知差异见[进度与交接](进度&规则.md)。

```sh
python3.12 -B scripts/check_secrets.py
npm --prefix web run lint
npm --prefix web run build
node scripts/audit_ui_tokens.mjs web/src
node --test services/ai-gateway/test/*.test.mjs
node --test tests/*.test.mjs
python3.12 -B -m unittest discover -s tests -p 'test_*.py' -k SourcePublicationTests -k test_work_overview.OverviewTests -k test_research_transfer_does_not_create_planning
```

### 独立 Node 网关首次启用

V2 启动器继续统一管理账号和调度，以下流程仅适用于单独启动网关。独立网关默认绑定 `127.0.0.1:4317`。远程部署应先配置防火墙及 TLS，再通过 `WORKBUDDY_HOST` 或配置文件的 `host` 显式选择监听地址。网关主凭据仍需独立配置。

1. 空账号库首次启动时创建 `admin`。默认生成随机临时口令，写入账号库同目录的 `secrets.bootstrap`，默认位置为 `services/ai-gateway/state/secrets.bootstrap`。文件独占创建，POSIX 权限为 `0600`，Windows 请预先限制状态目录 ACL。禁止上传、打包、在终端回显或记录请求正文。
2. 也可通过部署系统仅在首次启动注入 `WORKBUDDY_INITIAL_ADMIN_PASSWORD`，使用密码管理器生成 16–128 位随机值。此时不创建临时口令文件。空值会导致初始化失败。初始化后移除部署系统中的该变量。
3. 首次登录会返回 403 和 `PASSWORD_CHANGE_REQUIRED`。通过受信任的本机客户端或 TLS 向 `POST /api/auth/change-password` 提交 JSON 字段 `username`、`password`（临时口令）及 `newPassword`（不同的 16–128 位新口令）。成功后临时口令失效，自动移除交付文件。若删除失败，按告警手动移除。再通过 `POST /api/auth/login` 登录。
4. 旧账号库的口令不会被重置。升级现有独立实例时，管理员应通过已有账号管理 API 主动轮换旧凭据并检查执行器绑定。空库若残留交付文件，先核对数据库路径及备份，程序不会覆盖旧文件。

### 完整验证

```sh
python3.12 -m unittest discover -s tests
npm --prefix services/ai-gateway test
python3.12 scripts/research_compliance.py
```

已知测试差异见[进度与交接](进度&规则.md)。HTTP 单测需允许本机监听。浏览器专项使用隔离账号和数据，入口在 [tests](tests/)。

[完整构建](scripts/build.py) 在缺少 Vite 时安装依赖，安装绘图资源、更新许可清单、构建前端并生成 `release/research-corresponding-source.zip`。切换锁文件后先运行 `npm --prefix web ci --ignore-scripts`。仅打包源码可运行 `python3.12 scripts/package_source.py --output release/v2-source.zip`，会同步更新根目录的 `SOURCE-MANIFEST.json` 并在包旁生成 SHA256。

[打包规则](scripts/package_source.py)排除运行数据、私有配置、依赖、构建及本机工件，保留展会导入模板、字体、上游锁和许可证。交付分支为 `kouco6/-QIHBG-AI-` 的 `v2.0`。打包、推送与服务部署分别记录。
