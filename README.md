# 企划设计平台 V2.0

独立运行的 React 前端、Python API 和 SQLite 业务库。Node.js 用于构建与检查，V2 运行时已停用 AI 调度。所有命令从本工程根目录执行。

**找代码** 用[模块索引](docs/MODULES.md)。**开始协作** 按 [AGENTS.md](AGENTS.md) 的顺序读[当前状态](当前状态.md)和[数据与兼容边界](docs/工程-数据与兼容边界.md)，本文按需查阅。固定版式基线见[企划中心](docs/业务-企划中心.md)。

## 本机启动

准备 Python 3.12+、Node.js 22.18+ 和 npm。首次构建需要获取前端依赖与锁定的 Draw.io 资源。PPT 图标、WebP 转换和部分图像处理还会用到 Pillow 或 NumPy，版式工具依赖见[弹性版式包制作](docs/手册-弹性版式包制作.md)。

```sh
python3.12 scripts/build.py
python3.12 scripts/run.py --port 8780
```

- 打开终端打印的 [本机地址](http://127.0.0.1:8780/)。空账号库首次启动会打印管理员 `bg` 的一次性临时密码，首次登录须改密。Ctrl+C 停止服务。
- macOS 双击 [启动V2.0.command](启动V2.0.command) 查找 `python3.12`，使用 8793，匹配当前构建时复用服务。Windows 双击 [启动V2.0.bat](启动V2.0.bat) 使用 `python` 构建并按默认端口 8780 启动。
- 默认数据目录为根目录下的 `data/`。隔离试运行可用 `python3.12 scripts/run.py --port 8794 --data-dir .runtime/test-instance`，选用空目录和空闲端口。同一数据目录只能由一个启动器持有。启用[钉钉登录与组织账号](docs/业务-钉钉登录与组织账号.md)时，配置须匹配后端端口。
- 前端热更新、共享组件和验收命令见 [web/README.md](web/README.md)。运行时入口见 [run.py](scripts/run.py)、[runtime.py](backend/runtime.py) 和 [http_server.py](backend/http_server.py)。

## 按问题查阅

| 需要处理的事 | 入口 |
| --- | --- |
| 查共享组件、引用数与状态值 | [组件与状态目录](docs/COMPONENTS.md) |
| 按目录查源码、导出与企划冻结文件 | [核心源码索引](docs/INDEX.md) |
| 路由、API、存储、测试 | [模块索引](docs/MODULES.md) |
| 接口分发、身份权限与数据库变更 | [后端接口规范](docs/工程-后端接口规范.md) |
| 版本校验、草稿、冲突恢复与批量写入 | [保存协议](docs/工程-保存协议.md) |
| 新建任务、提审、退回升版、正式成果、回收与管理操作 | [任务与数据管控](docs/业务-任务与数据管控.md) |
| 目录模板、换版、历史、内容导入和导出 | [企划中心](docs/业务-企划中心.md) |
| 从 PPT 制作版式 | [原生单页版式包制作](docs/手册-原生单页版式包制作.md) · [弹性版式包制作](docs/手册-弹性版式包制作.md) |
| 调研目录、编辑器、绘图、许可与备份 | [行业调研模板目录](docs/业务-行业调研模板目录.md) · [调研编辑器与绘图](docs/手册-调研编辑器与绘图.md) |
| 组件选型、状态、表格 | [交互组件](底层能力/交互组件/README.md) · [表格组件](底层能力/表格组件/README.md) |
| 底层能力的字体与历史入口 | [离线字体](底层能力/文字/README.md) · [中心历史静态页面](底层能力/中心页面/README.md) |

## 文档分工

根目录放入口、协作规则和现状。`docs/` 放长期业务、工程与运维规范，子目录 README 就近说明。`.agents/` 放技能，`.stitch/` 放设计规范和台账。带日期的文档在实质核对内容时更新日期，核对范围见提交说明。历史草案只作兼容参考，不作为现行业务要求。

## 验证和源码交付

进度更新与交接按 [AGENTS.md 的文档与收尾](AGENTS.md#文档与收尾)执行。

### 每次改动的最小检查

在已装依赖、只使用合成数据的独立工作树中验证。新文件先用 `git add` 按路径纳入跟踪。源码索引或组件目录过期时运行 `node scripts/check_generated_docs.mjs --write`，核对并暂存生成结果，再运行最终检查 `node scripts/check.mjs`。

默认先运行[本地预检](scripts/check_preflight.mjs)，运行环境、依赖或必要 Git 引用缺失时立即停止。手动检查遇到钩子未启用、受保护改动未暂存或未核对时，预检记为失败，继续运行其他项目，最终仍返回失败。提交钩子遇到预检失败立即拦截。后续项目包括基线、间距、重复代码、固定地址、凭据、Lint、构建、令牌、原生控件、文档白名单、文档引用、生成文档同步、Node 专项和 Python 冒烟。查看汇总并记录退出码。凭据命中只记录路径和行号，不复制命中内容（扫描器命中返回 1，读取失败返回 2）。

### 提交钩子、可信标签与分支合并

1. **按工作树启用提交钩子。** [提交前检查](.githooks/pre-commit) 通过 `extensions.worktreeConfig` 按工作树独立生效。主工作树（原目录）、新克隆或新工作树首次开发前，在该目录运行 `node scripts/install-hooks.mjs`，确认 `git config --get core.hooksPath` 输出 `.githooks`。
2. **保存与恢复可信标签。** `governance-baselines-20261216` 锁定基线和检查脚本的存档点，仅由项目负责人审阅差异后移动。本地标签不会随普通提交自动跨机同步。换机、重新克隆或清理前，记录 `git rev-parse governance-baselines-20261216^{commit}` 输出的提交哈希，或用 `git bundle` 备份。标签缺失时由负责人核对哈希后恢复。
3. **核对令牌对比分支。** 运行 `git rev-parse --verify 'refs/heads/governance/baseline^{commit}'`，它与可信标签用途不同。新克隆可能只有远端跟踪分支。请负责人核对来源和提交后，用 `git branch governance/baseline origin/governance/baseline` 建立缺失的本地分支。缺少可信来源时先报告，禁止用当前提交代替或覆盖已有引用。
4. **合并前后检查。** 源分支与目标工作树的 `git status --short` 均须无输出。合并前在源分支跑通 `node scripts/check.mjs --full --base v2.0` 和 `node scripts/check.selftest.mjs`。合并后立即在目标工作树运行 `node scripts/install-hooks.mjs`，核对钩子路径和可信标签指向，再运行 `node scripts/check.mjs`。未经负责人明确要求禁止 `git push`。

### 受保护改动

- 在仓库根目录运行 `node scripts/check_preflight.mjs`，核对运行环境、前端工具、提交钩子、可信标签与本地对比分支能否解析。脚本不会安装依赖、修复引用或确认引用来源可信。
- [受保护路径](scripts/check_protected.mjs)包括企划 WPS 冻结表格、提交钩子及安装脚本、检查脚本、基线目录、前端 Lint 入口和 `web/.oxlintrc.json`。对 `web/package.json` 只保护 `scripts.lint` 和 `scripts.build`，单独升级依赖无需专项授权。
- 受保护改动须事先取得用户专项授权。基线仅用户本人维护，含收紧、删除和白名单登记。新增写死间距、固定地址、重复代码均须修复，禁止调高基线放行。
- 按路径暂存，核对 `git diff --cached` 和预检列出的文件。已获得授权且范围一致时，将预检显示的「已核对范围值」通过环境变量 `QIHBG_REVIEW_SCOPE` 仅传给本次检查与提交命令。禁止长期配置。HEAD 或受保护暂存内容改变后须重新核对，提交说明写明授权范围，单独送审。
- 已核对范围值只防误提交，不能证明身份或授权。预检核对暂存区和工作树。基线检查同时提示相对可信标签的受保护差异。合并前用 `--base v2.0` 列出共同祖先至 HEAD 的受保护文件净变化，逐项核对用户授权，即使检查通过也不能代替独立审查。目标引用无效或缺少共同祖先时停止。跳过钩子或修改入口可能绕过本地检查，目前没有新增远程 CI。

### 独立 Node 网关首次启用

V2 不再启动或代理网关。升级前请等待在途任务结束，停掉旧实例后重新构建并启动。保留原调度数据和授权记录，回滚时配套恢复原版前后端。以下流程仅适用于独立网关。两种模式的配置、鉴权与接口范围见 [AI 网关](services/ai-gateway/README.md)。独立网关默认绑定 `127.0.0.1:4317`。远程部署应先配置防火墙及 TLS，再通过 `WORKBUDDY_HOST` 或配置文件的 `host` 显式选择监听地址。网关主凭据仍需独立配置。

1. 空账号库首次启动时创建 `admin`。默认生成随机临时口令，写入账号库同目录的 `secrets.bootstrap`，默认位置为 `services/ai-gateway/state/secrets.bootstrap`。文件独占创建，POSIX 权限为 `0600`，Windows 请预先限制状态目录 ACL。禁止上传、打包、在终端回显或记录请求正文。
2. 也可通过部署系统仅在首次启动注入 `WORKBUDDY_INITIAL_ADMIN_PASSWORD`，使用密码管理器生成 16–128 位随机值。此时不创建临时口令文件。空值会导致初始化失败。初始化后移除部署系统中的该变量。
3. 首次登录会返回 403 和 `PASSWORD_CHANGE_REQUIRED`。通过受信任的本机客户端或 TLS 向 `POST /api/auth/change-password` 提交 JSON 字段 `username`、`password`（临时口令）及 `newPassword`（不同的 16–128 位新口令）。成功后临时口令失效，自动移除交付文件。若删除失败，按告警手动移除。再通过 `POST /api/auth/login` 登录。
4. 旧账号库的口令不会被重置。升级现有独立实例时，管理员应通过已有账号管理 API 主动轮换旧凭据并检查执行器绑定。空库若残留交付文件，先核对数据库路径及备份，程序不会覆盖旧文件。

### 完整验证

运行 `node scripts/check.mjs --full` 追加全量 Python 回归。已知失败见 [基线名单](scripts/baselines/python-known-failures.txt)，名单外失败须处理。HTTP 单测需允许本机监听。上游合规另用 `python3.12 scripts/research_compliance.py` 校验。浏览器专项使用隔离账号和数据，运行方式见[测试与隔离验证](tests/README.md)。

[完整构建](scripts/build.py) 在缺少 Vite 时安装依赖，安装绘图资源、更新许可清单、构建前端并生成 `release/research-corresponding-source.zip`。切换锁文件后先运行 `npm --prefix web ci --ignore-scripts`。仅打包源码可运行 `python3.12 scripts/package_source.py --output release/v2-source.zip`，会同步更新根目录的 `SOURCE-MANIFEST.json` 并在包旁生成 SHA256。该清单记录制包时的文件快照，不随工作树实时更新，也不锁定日常编辑。

[打包规则](scripts/package_source.py)排除运行数据、私有配置、依赖、构建及本机工件，保留展会导入模板、字体、上游锁和许可证。交付分支为 `kouco6/-QIHBG-AI-` 的 `v2.0`。打包、推送与服务部署分别记录。
