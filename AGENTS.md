# AGENTS.md

Pushikoo 是消息同步框架：getter 抓取 → processer 处理 → pusher 推送。主程序和每个插件各是一个容器，通过 HTTP 协议通信，用 Docker Compose 部署。

## 仓库与分支

| 仓库 | 内容 | 开发分支 |
|---|---|---|
| `Pushikoo`（本仓库） | `backend/` 主程序（FastAPI + PostgreSQL）、`frontend/` 管理界面（React + shadcn/ui）、`protocol/` 协议、`deploy/` Compose 部署 | `refactor` |
| `pushikoo-sdk-python` | Python 插件 SDK（PyPI `pushikoo-sdk`）和插件基础镜像 | `main`，发布打 `vX.Y.Z` tag |
| `pushikoo-<角色>-<名称>` 等插件仓库 | 每个插件一个镜像，发布到 GHCR `:rewrite` | `rewrite`；`last-pip` tag 是旧 pip 插件的最后版本 |

`main` 是旧版（pip 插件）。重写版未上线前不合并到 `main`。

## 文档

| 文档 | 内容 |
|---|---|
| [protocol/README.md](protocol/README.md) | HTTP 协议 1.0.0：注册、心跳、配置迁移、各角色调用、一致性测试 |
| [protocol/plugin-api.yaml](protocol/plugin-api.yaml)、[protocol/host-api.yaml](protocol/host-api.yaml) | 协议的唯一定义 |
| [protocol/markdown.md](protocol/markdown.md) | 消息正文格式 `pushikoo-md-1` |
| [backend/README.md](backend/README.md) | 主程序运行、重试与空跑语义、数据表 |
| [frontend/README.md](frontend/README.md) | 前端脚本与目录 |
| [deploy/README.md](deploy/README.md) | Compose 部署、旧库迁移、空跑验收 |

## 规则

1. **协议改动先问用户。** `plugin-api.yaml`、`host-api.yaml`、`markdown.md` 的任何字段、接口或语义变化，都要先得到用户对具体改动的批准，再动手。版本按 SemVer：MAJOR 不兼容，MINOR 只加可选字段或接口，PATCH 只改文字。不写兼容层。
2. **插件迁移只改格式和接口，不改业务行为。** 消息内容（正文、标题、作者、时间、图片顺序、链接、聚合方式）必须与 `last-pip` 一致，用旧库里的真实输出做黄金测试。确需偏离的，写明理由并经用户同意。
3. **推送格式由 pusher 拼。** 默认模板是旧版 Template.v1：标题与空行、正文、图片、`作者 · %H:%M · details…`、每行一个原文链接。时间按 `context.timezone`。pusher 不得修改 FlowItem 快照。
4. **API 改动后重新生成。** 在 `backend/` 运行 `uv run python scripts/export_openapi.py`，在 `frontend/` 运行 `pnpm api:generate`。
5. **持久化格式变化要有 Alembic 迁移**，用 `uv run alembic revision` 生成，不手写文件名。
6. **改文件前先重新读一遍**，用户可能手动改过。
7. **凭据不进仓库。** `.env`、令牌、Cookie、插件配置值不得提交，也不得写进测试 fixture 或日志。推送前扫描新提交。
8. **不碰生产。** 测试用一次性 Compose 项目和随机密钥；不连生产数据库，不向真实接收人推送。

## 验证

| 位置 | 命令 |
|---|---|
| `backend/` | `uv run --locked ruff check .`、`uv run --locked ruff format --check .`、`uv run --locked pytest -q`、`uv run --locked python scripts/export_openapi.py --check` |
| `frontend/` | `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build`、`pnpm api:check` |
| `protocol/` | 见 [protocol/README.md](protocol/README.md)「本地和 CI 验收」 |
