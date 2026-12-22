# 从 last-pip 导入（P7）

在 `backend/` 目录运行。使用受限临时目录里的**一致性副本**，不要直接对在线库操作。旧版 SQLite 使用 WAL，建议用 SQLite backup API 导出，不能在有未合并 WAL 时只拷贝主文件。不要提交数据库、插件卷或凭据。

1. 只启动目标 PostgreSQL，先停止主程序和插件，备份目标。设置 `DATABASE_URL`（`postgresql+asyncpg://…`），执行 `uv run --locked alembic upgrade head`。脚本要求目标库与当前检出代码的 Alembic head 一致（里程碑 B 为 `5e1c379054bf`），不会自行执行升级。
2. 先预览。默认只读 SQLite 和目标库，不建卷，不写业务数据，输出 JSON。也可显式传 `--database-url`，但环境变量可避免凭据出现在命令行参数中。

   ```sh
   uv run --locked python -m scripts.migrate_v0 --sqlite /tmp/v0/pushikoo.db --storage /tmp/v0/adapters/storage --volumes-out /tmp/v1/volumes
   ```

3. 核对 `objects`（迁入量及分原因跳过量）、`system_mapping`（键名）和 `clear`（将清空的表及行数）。追加 `--apply` 才执行；可用 `--report /tmp/v1/import.json` 代替 stdout，要求父目录存在、文件尚不存在。失败时检查退出码和 stderr；不打印底层异常文本或原始记录。
4. 将 `volumes/pushikoo-weibo-getter/` 的**内容**放入该插件挂载的 `/data`，检查插件进程有权读写 `plugin/.playwright/weibo_storage_state.json`。只复制这一个文件，不复制 `pics`。缺失时报告 `missing`，在插件页面重新登录。登录态副本同样需要保密。
5. 首次启动前确认推送空跑策略。导入不修改 `push_dry_run`（新库默认关闭），旧启动策略和 cron 启用位会生效。P8 验收时，在导入成功后、启动主程序前先在目标库执行 `UPDATE system_settings SET push_dry_run = TRUE WHERE id = 1;` 并确认已提交，以免启动任务、定时任务或告警实际投递。待插件注册后核对「配置需修正」、每条 cron 的下次运行时间（`Asia/Shanghai`）、微博登录和各流程基线。未注册时配置及 Schema API 应返回 409。

## 边界

- 只为旧库出现的包建行（实例、配置键及历史消息中可识别的 getter 包名）。角色取自 `legacy.py` 的 15 包清单；实例或配置遇到未知包时拒绝猜测。插件行不伪造注册信息。两级配置原样转为 JSONB，缺失时用空对象，不预写密钥路径。
- 保留被流程节点或告警接收设置引用的实例，保留实例、流程和 cron UUID。按原顺序保留节点，要求首节点为 getter 且至少有一个 pusher，允许穿插和重复投递。每个 `(流程, getter 实例)` 写一条 `baseline_at = NULL`，不导入历史、文件、已读记录或 pip 索引。
- 从 `config.system` 原始 JSON 读 `network.proxies` 和 `policy`，兼容早期 `article_max_ageday`、`refresh_when_start`。新 fetch 只有一个重试数，优先使用 `attempt.getter_detail`，缺失时使用 `getter_details`。保留流程超时和告警重试时限；缺失策略按新库默认。`skip_first`、`perf_merged_details` 和 `attempt.getter_timeline`（连续失败告警次数）不再适用。
- 新库仅允许 Alembic 创建的默认系统设置行。`--force` 可预览覆盖，`--force --apply` 会替换 **全部** 插件、实例、流程、节点、getter 状态、cron、告警接收设置以及同名微博登录态文件；只更新映射的系统设置字段。若会级联删除 `source_records` 或改写 `flow_runs.flow_id`，即使强制也拒绝。不要在开始执行流程后用它重置历史。
- PostgreSQL 的检查和写入在一个事务中；状态文件在同一文件系统暂存，提交前原子替换，提交失败时恢复。文件系统和 PostgreSQL 无法跨系统原子提交，断电、强制终止或提交结果未知时须核对数据库和卷后再重跑。

## 测试

`uv run --locked pytest -q tests/test_migrate_v0.py` 使用隔离的 Docker PostgreSQL。`tests/fixtures/last_pip.sql` 是用 `last-pip` 的旧 Alembic `upgrade head` 在临时 SQLite 上生成的空库 `iterdump()`；`tests/v0_export.py` 在每个测试的临时目录中恢复并填入合成数据。无需在线库、旧依赖或完整 Git 历史。
