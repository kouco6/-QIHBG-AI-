# AI 网关
> 工程 ｜ 2026-12-21 ｜ 独立运行、配置、鉴权及接口边界

网关接收任务，管理队列、执行与审批，并提供工作台接口。本说明适用于独立网关。

## 目录速查

| 入口 | 职责 |
| --- | --- |
| [package.json](package.json) · [src/server.mjs](src/server.mjs) | Node.js 22.18+ 启动入口、HTTP 分发与鉴权 |
| [src/config.mjs](src/config.mjs) · [src/task-manager.mjs](src/task-manager.mjs) | 配置与任务输入校验、任务队列与幂等处理 |
| [src/workbench/](src/workbench/) · [public/](public/) | 工作台服务与前端静态资源 |
| [runner-agent.mjs](runner-agent.mjs) · [push-agent.mjs](push-agent.mjs) | 成员设备上的执行器与协作推送端 |
| [test/](test/) | 网关测试，运行方式见[隔离验证](../../tests/README.md#单独运行-python-或-node) |

## V2 托管已停用

[平台运行时](../../backend/runtime.py)不再准备网关副本或创建账号子进程。[平台入口](../../backend/http_server.py)对调度与执行器路径返回 410。原控制器、[适配器](../../backend/ai_adapter.py)及按账号隔离的历史数据保留。另行运行的独立实例须单独升级。

## 十二维自动研究已停用

- 旧研究请求通过原有鉴权后，创建、领取、回传和重试均返回 410。旧队列记录保留原状态，仅供历史查询，重启后不会派发。普通任务和行业调研继续独立使用。
- 保留 `GET /api/research/tasks`、`GET /api/research/tasks/{id}` 和 `GET /api/research/results/{id}`。沿用原服务鉴权、账号和项目范围，读取原件仍校验完整性。原协作成员可通过 `GET /api/collab/research/tasks/{id}/status` 查询本人历史状态，不续期、不变更记录。
- 旧任务不再作为推送目标。看板排除停用时尚未完结的只读任务，保留已结束任务的历史统计。通用任务列表、详情、事件、统计和产物预览同时核对任务账号与原研究权限。仅有项目成员身份或旧库回填的账号不能覆盖原研究归属。
- 历史协作附件和推送正文沿用管理员读取权限。本地拉取记录须核对原账号和成员推送凭据，其他记录须核对任务所属账号及已有的研究归属。无法确认归属时仅管理员可读。项目和总览的推送统计也只计入可见记录。
- 升级前核对在途任务并备份独立实例的历史数据和授权记录。停用不会终止已经在外部执行的进程。不得以清理旧功能为由删除历史数据。

## 独立运行

独立运行时，请将私有配置、模型凭据与运行数据放在仓库目录之外，通过 `WORKBUDDY_CONFIG_FILE` 指定仓库外的配置文件。源码制包前核对实际打包文件范围，确认未包含这些文件。

1. 在启动环境中配置网关主凭据和工作目录。默认监听 `127.0.0.1:4317`。空库首次启用、旧库轮换与远程监听要求见[根目录说明](../../README.md#独立-node-网关首次启用)。
2. [loadConfig](src/config.mjs)读取 `WORKBUDDY_CONFIG_FILE` 指定的文件，默认查找网关目录下的 `gateway.config.json`。[.env.example](.env.example)仅说明变量，默认启动命令不会自动加载 `.env`。
3. 用 `WORKBUDDY_ALLOWED_ROOTS` 或配置的 `allowedRoots` 限定工作目录。未指定时默认使用网关目录，任务目录解析为真实路径后须在允许范围内。
4. 从仓库根目录运行 `npm --prefix services/ai-gateway start`。直接访问独立网关时使用下方原生路径，无需平台代理前缀。

## 凭据与权限

| 凭据 | 用途与边界 |
| --- | --- |
| 网关主凭据 | 优先读取非空的 `WORKBUDDY_GATEWAY_TOKEN`，否则读取配置文件同目录下的 `secrets.json`（可用 `tokenFile` 改路径）。缺失时启动失败。独立实例中不带集成账号的主凭据具有管理权限。 |
| 账号口令与会话 | 独立工作台通过账号登录取得会话，按角色和任务归属访问。首次改密使用的临时口令不能代替主凭据。 |
| 模型服务凭据 | 云端模型调用使用独立的服务商凭据，配置入口见 `readAgentSecrets`，默认文件为 `agent-secrets.json`。 |
| 执行器凭据 | 独立网关的执行器在引导后使用自身凭据。V2 已关闭转发。 |

账号、协作和执行器接口先由各自的处理器鉴权。协作推送另用成员凭据。凭据内容不得写入仓库、示例或验收记录。

## 接口范围

[openapi.yaml](openapi.yaml) 仅描述任务接口的 4 条路径、5 个操作。

| 路径 | 操作 |
| --- | --- |
| `/v1/tasks` | POST 创建、GET 列表 |
| `/v1/tasks/{taskId}` | GET 详情 |
| `/v1/tasks/{taskId}/cancel` | POST 取消 |
| `/v1/tasks/{taskId}/approvals/{approvalId}` | POST 审批 |

普通任务创建成功返回 202。命中 `X-Idempotency-Key` 时可返回 200，响应头 `X-Idempotent-Replay` 标明重放。
健康检查 `/health`、`/v1/meta`、`/v1/metrics` 和工作台 `/api/*` 均未列入该文件。完整分发与实际返回见 [src/server.mjs](src/server.mjs)。
