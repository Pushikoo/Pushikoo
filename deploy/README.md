# Pushikoo Compose 部署与本地验收

当前范围是本机 Docker 验收，不切换 Caddy，不触碰线上，不发正式版本。Compose 共 18 个服务：17 个常驻服务（PostgreSQL 17、一个单 worker 的主程序、一个每日备份服务、14 个 `:rewrite` 插件，含三个示例，暂停的 skland 未部署）和一个按需执行一次的启动前备份服务 `backup-once`。主程序从同一检出目录本地构建为 `pushikoo-local:rewrite`，强制构建 React 前端；不依赖未发布的主程序 GHCR 镜像。只有主程序映射端口，默认只监听宿主机回环地址。

## 1. 独立运行目录

以下为 **PowerShell**，从仓库根目录运行。需要 Docker Compose v2+、Python 3.12+；对照与监测脚本只用标准库。将 `.env.example` 的键填入仓库外受限目录的 `.env`，禁止把实际 `.env`、卷、导出或对照报告提交到 Git。不要打印 `docker compose config` 的完整结果、容器环境或原始登录态。

```powershell
$run = (Resolve-Path ../local-run).Path
$envFile = Join-Path $run '.env'
function dc { docker compose -p pushikoo-p8 --env-file $envFile -f deploy/compose.yaml @args; if ($LASTEXITCODE) { throw 'Compose failed' } }
dc config --quiet
dc config --services
```

- `DATA_ROOT` 是绝对路径（Windows 使用正斜杠），可设为 `$run` 指向的目录。`postgres/` 是数据库，`files/` 是主程序实体卷，`db-backups/` 是数据库备份，`plugins/pushikoo-weibo-getter/` 与 `plugins/pushikoo-getter-bilibili/` 分别挂到两插件的 `/data`。微博登录态插件级共享；B 站按实例保留浏览器状态。其余插件无需持久目录。Linux 上让主程序 UID 10001 能写 `files/`，并按容器实际 UID 设置其余目录权限。备份包含明文的插件配置和密钥，只能留在受限目录，禁止提交或外传；备份服务不使用也不读取旧的 `backup/` 目录。
- `PG_PASSWORD` 用随机 URL 安全字符串（建议 32 个随机字节转十六进制）。`PUSHIKOO_JOIN_SECRET`、`SESSION_SECRET`、管理员静态 token 各自独立随机生成，至少 32 字节。`SECRET_TOKENS` 为 JSON 字符串数组。`BASE_HOST` 填浏览器使用的完整 origin，应与 `BIND_ADDRESS`、`HOST_PORT` 或受信任的反向代理相符。OIDC 可选。相同名称的宿主环境变量优先于 env 文件，开始前排除冲突。
- 正式部署到其他机器时使用独立项目名、私有运行目录和全新的凭据，不要把本机验收卷当生产库。端口若需对代理所在主机开放，只绑定受限网卡并用防火墙限制来源。本轮不执行该步骤。

## 2. 首次初始化和可选迁移

**不要在导入前启动整个栈。** 使用全新目标库；已初始化的环境直接看下一节。测试或导入时先只启动数据库。主程序镜像已带 Alembic，迁移工具用只读挂载提供，不把快照放进构建上下文。

```powershell
dc build pushikoo
dc pull weibo bilibili arkann endfieldann github ncm re onebot dingtalk email aliyunsms testgetter testprocesser testpusher
dc up -d --wait postgres
dc run --rm --no-deps -T pushikoo alembic upgrade head
```

如需从 v0 迁移，参考 [P7 说明](../backend/scripts/migrate_v0/README.md)。快照目录下应有一致性 `pushikoo.db` 和 `storage/`。`$snapshot` 指向**只含此次快照**的目录，`$volumes` 必须与 `DATA_ROOT/plugins` 一致。先 dry-run 核对统计，确认后只运行一次 `--apply`。不要使用 `--force`。没有迁移需求就跳过此块。

```powershell
$snapshot = (Resolve-Path $env:P8_SNAPSHOT_DIR).Path
$scripts = (Resolve-Path backend/scripts).Path
$volumes = Join-Path $run 'plugins'
$importArgs = @('run','--rm','--no-deps','-T',
  '-v',"${scripts}:/app/scripts:ro",'-v',"${snapshot}:/snapshot:ro",'-v',"${volumes}:/plugins",
  'pushikoo','python','-m','scripts.migrate_v0',
  '--sqlite','/snapshot/pushikoo.db','--storage','/snapshot/storage','--volumes-out','/plugins')
dc @importArgs
# 仅在统计符合预期、clear 为空时：
dc @importArgs --apply
```

脚本直接把微博登录态放到 `plugins/pushikoo-weibo-getter/plugin/.playwright/weibo_storage_state.json`，不需要再复制。历史消息、已读记录、旧图片、未使用实例、孤立实例配置不迁。迁移后可能保留没有实例的未注册插件记录，不能因列表中有它就断言容器离线。

## 3. 空跑保护与启动

P7 拒绝非默认的系统设置行，所以顺序是：**不启动主程序 → 迁移 → 设置并验证空跑 → 才允许启动主程序和插件**。只运行 `alembic` 和迁移脚本不会启动调度器。首次本地验收还在本机数据库增加专用 CHECK，防止误操作关闭开关。此限制不是 Alembic 模型的一部分，不要将其添加到正式环境。

```powershell
dc exec -T postgres psql -X -U pushikoo -d pushikoo -v ON_ERROR_STOP=1 -c 'BEGIN; UPDATE system_settings SET push_dry_run=TRUE WHERE id=1; ALTER TABLE system_settings ADD CONSTRAINT p8_no_real_delivery CHECK (push_dry_run IS TRUE); COMMIT;'
$dry = dc exec -T postgres psql -XAtq -U pushikoo -d pushikoo -c 'SELECT push_dry_run FROM system_settings WHERE id=1;'
if ($dry -ne 't') { throw 'Refusing to start without dry run' }
```

代理：旧服务器的回环地址在新容器内指向容器自己，不能原样使用。本机已用无凭据 HTTPS 请求验证直连和 Windows 系统代理的 Docker 出口；初始验收采用直连，在本机库清空迁入的代理。若环境必须使用宿主机代理，先验证从容器到 `host.docker.internal` 的可达性；Linux 要自行准备可达地址。不要把代理地址或凭据写入仓库。以下 SQL 只适用于已确认可以直连的全新本机验收库。

```powershell
dc exec -T postgres psql -X -U pushikoo -d pushikoo -v ON_ERROR_STOP=1 -c "UPDATE system_settings SET http_proxy='', https_proxy='', no_proxy='' WHERE id=1;"
dc up -d --no-build --pull never --wait
dc ps
```

登录 WebUI，确认空跑横幅、14 个已注册插件在线、配置校验和调度状态。没有启动运行策略时可手动完整运行每条流程一次，之后只观察原来的 cron。基线按 `(flow_id, getter_instance_id)` 独立建立；某个 getter 失败时不能用空列表代替成功基线。微博如出现 `action_required`，请用户到插件页面扫码，不要尝试其他登录方式。

普通部署在 WebUI 系统设置切换「推送空跑」，等价于对 `/api/v1/system/settings` 发 PATCH `{"push_dry_run":true}` 或 `false`。本地 P8 **不得关闭**，数据库保护也不允许关闭。开启开关时待发送任务转空跑；关闭不会把空跑结果补发。不要在同一库通过临时关开关测试真实目标。

## 4. 观察、日志和升级

```powershell
python deploy/watch.py --env-file $envFile --once
python deploy/watch.py --env-file $envFile --hours 24 --interval 120 --report (Join-Path $run 'checks.jsonl')
dc logs --since 10m --tail 100 pushikoo
```

`watch.py` 使用只读事务，默认每 120 秒检查容器启动时间和数量、在线数、配置错误、基线数、定时任务、投递及告警统计。只输出计数和时间。报告文件必须不存在；不要在仓库内生成。发生登录过期或空跑保护异常会提前非零退出；其他异常累计到 `gaps` 等指标，结束时给出摘要。窗口内不能休眠、退出 Docker Desktop 或升级容器。启动时间变化、采样失败、长时间未采样不等于连续运行证明。计数为该库累计值，监测本身不代替实际投递对照。

插件和主程序的日志都是每行一个 JSON。用执行记录里的调用编号查同一次调用：`dc logs | Select-String <call_id>`。重建容器会清空它的旧日志，排查故障前先保存需要的部分。

日志仅限本机私下查看，禁止贴出配置、消息、密钥、登录二维码和 URL 参数。不要用完整 `docker inspect` 调试。容器输出使用有大小限制的 local 日志驱动。

验收窗口之外，升级单个插件示意：`dc pull weibo` 后 `dc up -d --no-deps weibo`，再检查重新注册、版本与配置校验。

### 数据库备份与恢复

`backup` 常驻服务每 24 小时向 `${DATA_ROOT}/db-backups/` 写一份 `daily-<UTC时间>.dump`；启动时若最新每日备份不足 24 小时则等到满 24 小时再做，单次失败写日志并在 1 小时后重试，不退出。健康检查要求最新每日备份在 26 小时以内。`backup-once` 执行一次后退出，写 `prestart-<UTC时间>.dump`；主程序 `depends_on` 它以 `service_completed_successfully`，完整 `dc up` 时先备份成功再升级表结构，备份失败则主程序不启动。备份先写临时文件，经 `pg_restore --list` 验证可读后改名；保留最近 14 份每日备份和 5 份启动前备份，只清理这两种命名的文件，且只在新备份成功之后清理。备份文件权限 0600，但内容包含明文的插件配置、密钥和消息，必须留在受限目录，禁止提交、上传或贴出。备份服务不使用也不读取 `${DATA_ROOT}/backup/`。

主程序更新先备份，成功后再更新（`backup-once` 失败时不要继续）：

```powershell
dc build pushikoo
dc run --rm --no-deps backup-once
dc up -d --no-deps pushikoo
```

容器启动自动执行 Alembic。

从备份恢复（会清空当前库，确认已停止写入；`$backupFile` 填 `${DATA_ROOT}/db-backups/` 中某个 `.dump` 文件名）：

```powershell
$backupFile = 'daily-20260101T000000Z.dump'
$dump = (Resolve-Path (Join-Path $run 'db-backups' $backupFile)).Path
dc stop
dc up -d --wait postgres
dc exec -T postgres dropdb -U pushikoo --force pushikoo
dc exec -T postgres createdb -U pushikoo -O pushikoo pushikoo
$pg = (docker compose -p pushikoo-p8 --env-file $envFile -f deploy/compose.yaml ps -q postgres).Trim()
docker cp $dump "${pg}:/tmp/pushikoo-restore.dump"
dc exec -T postgres pg_restore -U pushikoo -d pushikoo --no-owner --no-privileges --exit-on-error /tmp/pushikoo-restore.dump
dc exec -T postgres rm -f /tmp/pushikoo-restore.dump
dc exec -T postgres psql -X -U pushikoo -d pushikoo -c 'SELECT version_num FROM alembic_version;'
dc up -d --no-build --pull never --wait
```

恢复后确认 `alembic_version` 与备份时一致，再观察主程序和插件重新注册。停止使用 `dc stop`，不要删除数据目录。

## 5. 一一对照

仅由操作者在旧环境只读导出。UTF-8 JSONL，**每个实际成功的消息 × 目标一行**，不要预先去重，不要把一次聚合拆成多行。默认对照定时投递，不含告警、人工测试、失败、丢弃。若需要包含手动和重试，双方范围保持一致并传 `--all-runs`。示意（全部是虚构 ID）：

```json
{"flow_id":"00000000-0000-4000-8000-000000000001","getter_plugin":"pushikoo-getter-gh","source_id":"a","covers":["a","b"],"pusher_instance_id":"00000000-0000-4000-8000-000000000002","sent_at":"2026-12-22T01:00:02+08:00"}
```

- `flow_id` 和 `pusher_instance_id` 是 P7 保留的原 UUID（带或不带横线均可）。`getter_plugin` 为包名，`source_id` 为字符串主 ID，`covers` 包含主 ID 和所有聚合 ID；单条可省略 covers。`sent_at` 为成功投递时间，必须带时区，不是文章发布时间。无需标题、正文、配置、token、Cookie、作者、URL 或目标账号。
- 旧版可从 `flowitem.status='done'` 联接 `flowinstance`、`message`，以 `flowitem.updated_at` 作为成功落库时间，按 `flowinstance.nodes[flowitem.cursor]` 取 pusher UUID，`message.getter_name` 和 `message.message_identifier` 取包名与主 ID。旧 SQLite 时间若是无偏移 UTC，请确认后转为 `Z`。旧版合并项只直接关联首条消息，可在旧端用同流程、同次领取的 flowmessage 和相同的消息内容辅助恢复 covers；不确定的聚合不要猜测，应单列说明。旧版 normal 类型不区分手动触发和定时触发，需排除已知手动运行。当前迁入的两条流程中，同一包在同一流程只使用一个 getter；扩展到同包多实例时旧表不能仅靠包名消歧。

```powershell
python deploy/compare.py (Join-Path $run 'old.jsonl') --env-file $envFile --start $start --end $end --report (Join-Path $run 'comparison.json')
```

`--start`、`--end` 是带时区的 ISO 8601 时间，窗口左闭右开，分别过滤旧 `sent_at` 与新 `push_deliveries.finished_at`。Compose 项目名可用 `--project` 修改。脚本在数据库容器内以只读事务查询 `dry_run`，不读取配置和消息正文。按 `(流程 UUID, getter 包名, pusher UUID, 主 ID, 排序后的 covers)` 配对，同键按时间顺序逐条匹配；额外展开 covers 统计重复和来源差异，帮助区分聚合拆分与真的漏抓。`matched_pairs` 记录旧文件行号和新投递 UUID；`delivery_differences`、`source_differences` 保留差异明细。时间靠近边界的记录须复核，只有 ID 不足以证明正文一致。终端仅显示计数，详细报告必须写到新的私有文件。退出码 0 表示非空且一致，1 有差异，2 输入或查询失败，3 双方均无事件、无法判定。
