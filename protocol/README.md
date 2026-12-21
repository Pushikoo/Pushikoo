# Pushikoo HTTP 协议 1.0.0

本目录是主程序、SDK 和独立插件共享的协议边界，不依赖旧后端或 SDK。所有命令从仓库的 `protocol/` 运行；本地需要 Python 3.12、uv、Node.js 22.12+ 和 Docker。两个 uv 项目各有锁文件。

## 规范与方向

| 文件 | 调用方 → 服务方 | 内容 |
|---|---|---|
| [plugin-api.yaml](plugin-api.yaml) | 主程序 → 插件 | manifest、health、各角色的调用、上下文、消息、文件描述及错误 |
| [host-api.yaml](host-api.yaml) | 插件 → 主程序 | 注册、心跳、文件上传与下载；通过相对 `$ref` 复用上一份的 Manifest、Error 等定义 |
| [markdown.md](markdown.md) | 所有消息生产者和消费者 | `pushikoo-md-1` 语法、文件授权、HTML 文字化、规范化和降级 |

两份 OpenAPI 3.1 文件必须一起分发。除文件上传（multipart）和下载（原始字节）外，数据使用 UTF-8 JSON。GET 无请求体；四个业务 POST 都有 `context`。响应的 `default` 表示其他 4xx/5xx 错误，不代表未列出的成功状态。

### 建立会话

1. 插件每个进程启动生成一次随机 `nonce`，向 `PUSHIKOO_URL/host/register` 提交 `join_secret`、SemVer 字符串 `protocol_version`、nonce、`url`（`PUSHIKOO_PLUGIN_URL`）及 manifest。插件名是包名，如 `pushikoo-weibo-getter`，不是 `weibo`。同名插件后注册者替换前一个会话。
2. **只在注册时比较 MAJOR**。请求的 `protocol_version` 和响应的 `host.protocol_version` 均为必填完整 SemVer 字符串，当前为 `"1.0.0"`。MAJOR 不匹配返回 HTTP 409、`code: protocol_incompatible`、宿主的 `protocol_version` 和 `retryable: false`，SDK 每五分钟重新注册。不接受只发整数的旧协议，不发版本头。
3. 两份 OpenAPI 的 `info.version` 是协议版本，独立于软件版本、配置版本和 Markdown profile。MAJOR 表示不兼容，MINOR 仅增加可选字段、可选接口或能力开关，PATCH 只改文字或澄清规则，不改变线上行为。双方必须忽略不认识的协议字段；使用新能力前检查能力表或对方的 MINOR。
4. 注册成功保存 `session_token` 与扁平 `host` 能力表。之后双向请求均用 `Authorization: Bearer <session_token>`，包括 manifest、health 和文件内网下载。不得将 join secret 当会话使用，或把会话凭据传给公网地址。插件收到 401 或在心跳中看到 `host_boot_id` 改变时重新注册，主程序收到插件 401 时将其标为未知。
5. 每 15 秒心跳一次，空闲时 `calls: []`。执行中报告 `call_id`、`instance_id`、`operation`（如 `/getter/fetch`）和 `deadline`；不据此提交业务结果。连续三次未收到心跳标离线。看门狗准备退出时 `/health` 返回 503 和标准错误体。

### 配置升级

manifest 必填正整数 `config_version`，从 1 起，同时覆盖插件和实例两份 JSON Schema Draft 2020-12。注册响应交付会话后，若某份配置的保存版本较旧，主程序用会话 Bearer 逐份调用 `POST /config/migrate`，发送 `{scope: "plugin" | "instance", from_version, config}`，不带业务 context。插件返回 `{config}`，目标为当前 manifest 声明的版本。接口必须幂等、无副作用；请求和响应含密钥，禁止记录内容或在错误中回显值。

新配置校验通过后整体替换并保存新版本，不按管理端的缺省保留规则回填旧字段。可重试失败暂停相应调用，心跳或重新注册后重试；不可重试失败和校验失败标为需人工修正。同版本和降级只校验，用户保存时写入当前版本。管理端始终隐藏 writeOnly 值。插件级配置待处理时影响该插件全部实例。插件不持久保存配置。

### 业务约定

HTTP 503 仅表示插件正在 drain（错误码 `draining`）；是否重试以错误体中的 `code` 和 `retryable` 为准，不能只根据 HTTP 状态码判断。SDK 的映射：可重试错误 502、不可重试 400、鉴权 401。

- 插件只实现一个角色。`GET /manifest` 用于对照注册数据，正式数据以注册为准。`GET /health` 就绪时返回 `{"status":"ok"}`。
- `context` 里的 ID 是不透明字符串，`deadline`、`message.ts` 为带时区的 RFC 3339 时间。`timezone` 是主程序当前系统设置中的 IANA 时区，供插件按用户时区渲染；设置变化后的下一次调用立即使用新值。`proxy` 是按协议名索引的代理 URL 字典或 null；`public_ui_url` 是带末尾斜杠的页面根地址或 null。涉及输入消息的请求必须有 `context.files`，无引用时为 `{}`。
- `list` 直接返回 ID 数组。宿主按 `(流程, getter 实例, 来源 ID)` 去重，每个流程内的 getter 第一次只建基线。`fetch` 必须可冷调用；`results` 的每个 message 满足 `id == message.source_id`，`covers` 含该 ID。所有 covers 及 gone/error 的单个 ID **不重不漏地覆盖请求 IDs**，被聚合的其他 ID 不另列。该跨对象约束由工具补充验证。整批失败走 HTTP 错误；部分失败用 HTTP 200，单项 `{"id":"…","status":"error","error":{"code":"…","message":"…","retryable":true}}`。
- Message 的可选 `details: string[]` 只用于按顺序展示补充信息（如地区），会随消息、节点快照和 API 一起持久化；它不代替正文或 `extra`。
- processer 返回 `{"result":"message","message":…}` 或 `{"result":"drop","reason":"…"}`。pusher 先渲染且不得修改 FlowItem 消息：请求的 `dry_run` 为 true 时只跳过发送，否则发送同一份渲染结果；两种成功响应都返回 `{"result":"ok","preview":[…]}`。preview 按实际顺序包含 `PreviewText {type,text}` 与 `PreviewImage {type,uri,alt?}`，图片 URI 只允许完整 HTTP(S) 或合法的 `pushikoo://files/<uuid>`，拒绝 `file:`、`data:` 和其他 scheme。主程序把真实与空跑预览都存入投递记录。真实发送超时标不确定且不自动重发；空跑渲染失败记为空跑投递失败。`call_id` 仅供追踪和短时去重。
- 要人工处理时返回 `code: action_required`，`action_url` 可省略、为 null 或为完整 HTTP(S) 地址。无链接仍由主程序告警；插件无主动发告警接口。
- 上传用 `multipart/form-data`，文本字段 `call_id` 和二进制字段 `file`。201 返回 `id` 和对应的 `uri`。文件关联当前调用；并非知道文件 UUID 就可在输出中引用。下载通过 `internal_url` 取原始字节。公开签名地址是另一种可选访问方式，不是插件协议端点。

## 本地和 CI 验收

```sh
npx --yes @redocly/cli@2.98.0 lint plugin-api.yaml host-api.yaml
uv run --project markdown-tests --python 3.12 --locked python markdown-tests/run.py
uv run --project conformance --python 3.12 --locked python -m pytest -q conformance
uv run --project conformance --python 3.12 --locked python conformance/check.py --self-test
docker build -f conformance/Dockerfile -t pushikoo-conformance:p1 .
docker run --rm pushikoo-conformance:p1 --self-test
```

[GitHub Actions](../.github/workflows/protocol.yml) 仅在 `rewrite` 的 push 和 pull request 事件上运行前四项。自测在回环地址动态分配端口，分别启动一个独立 FastAPI 假插件（getter、processer、pusher）和内存宿主。它走真实 HTTP，不使用 SDK，覆盖注册、心跳、401、冷 fetch、聚合、部分失败、文件往返、处理/丢弃、空跑渲染预览和真实推送预览。假插件只在启动时发一次心跳，不用于长时间运行。

### 对接被测插件

工具是**测试宿主**，而非连接线上宿主的客户端。使用隔离的插件实例和临时共享 secret。以下为 Bash 示例，在 `protocol/` 中生成一次并在两个终端安全地设置相同的环境变量 `PUSHIKOO_JOIN_SECRET`；不要把值写进仓库或命令行参数。

```sh
# 也可以使用同一个 shell，先将测试宿主放到后台；等它打印 Waiting 后再启动插件。
export PUSHIKOO_JOIN_SECRET="$(python -c 'import secrets;print(secrets.token_urlsafe())')"
export PUSHIKOO_URL=http://127.0.0.1:8090
export PUSHIKOO_PLUGIN_URL=http://127.0.0.1:8091
uv run --project conformance --locked python conformance/check.py "$PUSHIKOO_PLUGIN_URL" &
# 下面这条可替换为真实插件的启动命令。测试结束后用 Ctrl+C 停止示例插件。
uv run --project conformance --locked uvicorn fake:factory --factory --app-dir conformance --port 8091
```

- 工具会对两个 scope 调用 `/config/migrate` 并检查幂等性。除当前版本外，fixture 可以用 `"migrations":[{"scope":"instance","from_version":1,"config":{"legacy":42},"expected":{"current":42}}]` 增加旧版样本，`expected` 可省略。不要使用生产配置。
- 先启动工具，默认等待注册 60 秒（`--wait` 可改）。插件必须用与命令行目标一致的 URL 注册。工具只向指定地址发送调用。收到 manifest 后检查两份配置 Schema、样例配置、请求及实际返回值；校验非成功响应的错误体，业务调用本身未成功仍退出非零。`--self-test` 才会自动管理假插件生命周期。
- 私有测试配置通过仓库外 `--fixture /path/to/fixture.json` 传入，例如 `{"config":{},"instance_config":{},"ids":["a"]}`。还可以传 `instance_id`、`proxy` 和无文件引用的 `message`。不传消息时提供一个带库内附件的规范化样例。提供非空 `ids` 会在 list 之前测试冷 fetch；若列表为空且未提供 ID，工具不会把未测 fetch 算作成功。
- pusher 总会先执行无副作用渲染，因此不加 `--allow-push` 也会用 `dry_run: true` 检查有序 preview。**真实 pusher 只有显式加 `--allow-push` 才会再用 `dry_run: false` 发送**，并且必须配置测试目标；不要使用生产接收人。假插件的 pusher 只保存真实调用到进程内存。
- 容器网络示意：在已有隔离测试网络 `testnet` 上运行 `docker run --rm --network testnet --name checker -e PUSHIKOO_JOIN_SECRET pushikoo-conformance:p1 http://plugin:8000 --bind 0.0.0.0 --host-url http://checker:8090`。被测插件在同一网络中以 `plugin` 为服务名，将 `PUSHIKOO_URL` 设为 `http://checker:8090`。不要将模拟宿主暴露到公网。
- `conformance/contract.py` 直接读取两份 OpenAPI，不维护第二套传输模型。远程 Schema 引用不会被联网加载。`host.py` 仅模拟单插件、当前调用文件归属及内存存取，不实现生产调度、持久化、告警、公网签名或真实外站图片下载。协议探测是对本次可达分支的检查，不代表所有业务路径都已覆盖。

## Markdown 选型验证

**结论：可作为 P2/P3 的实现底座，但不能直接使用两个库的默认 GFM 预设。** 验证版本为 markdown-it-py 4.4.0、mdit-py-plugins 0.8.0、mdformat 1.0.0、mdformat-gfm 1.0.0。共同配置见 [dialect.py](dialect.py)，改写与输出见 [prototype.py](markdown-tests/prototype.py)。

| 官方用例 | 原始 HTML 精确相等 | 原始差异编号 | 指定表示差异归一后 | 格式化两次相同 |
|---|---:|---|---:|---:|
| CommonMark 0.31.2 | 649/652 (99.54%) | 218、239、240 | 652/652 | 652/652 |
| GFM 表格 | 7/8 (87.50%) | 199 | 8/8 | 8/8 |
| GFM 任务列表 | 0/2 (0%) | 279、280 | 2/2 | 2/2 |
| GFM 删除线 | 2/3 (66.67%) | 491 | 3/3 | 3/3 |

原始输出合计 658/665（98.95%）。差异依次为：空 blockquote 内少一个换行；表格使用 `style="text-align:…"` 而非 `align`；任务列表带附加 CSS 类且布尔属性的字符串写法不同；删除线输出 `<s>` 而非 `<del>`。最后一项只在本协议的删除线呈现语义下视作等价，不表示两个 HTML 元素在所有场景都等价。`run.py` 只对上述编号做相应替换，仍比较整份输出；不跳过任何用例。原始差异单列，归一后或幂等检查失败会导致非零退出。

协议用例 [profile.json](markdown-tests/profile.json) 30/30 通过。合法输入还要通过第二次规范化、文件归属与预期渲染检查，非法输入必须被拒绝。官方语法例独立测解析和格式幂等；相对图片等语法例不按协议地址策略放行。有限样本全通过不是任意 Markdown 的幂等性证明。

### 实现注意事项

- 用 CommonMark 模式单独启用表格、删除线（含 `strikethrough_single_tilde`）和任务列表；仅装配 mdformat-gfm 的对应渲染器，不引入它的扩展自动链接解析。任务插件合成的 checkbox 需要和用户原始 HTML 区分。
- HTML 文字化后合并相邻文字节点，避免转义因分段不同而振荡（CommonMark 536）；按文字转义波浪号，防止三连波浪号被重解析成删除线（GFM 493）。另处理图片说明里的 HTML、转义的任务标记和 `[x](url)` 普通链接。原型引用 mdformat 内部辅助函数，升级时须重跑这些测试。
- 用检查专用解析器暴露默认会被过滤掉的 `file:`、`data:` 等目标。**不能用这个宽松解析器直接渲染 HTML**。正式实现仍需安全渲染和实际下载策略。原型用回调替代网络，不实现 P3 的 DNS、重定向、图片内容检查及文件存储。

### 复用测试数据与许可

- [commonmark.json](markdown-tests/commonmark.json)：[CommonMark 0.31.2 官方 spec.json](https://spec.commonmark.org/0.31.2/spec.json)，John MacFarlane 等贡献者，保留全部样例及来源行号，重排 JSON。
- [gfm.json](markdown-tests/gfm.json)：[GitHub Flavored Markdown Spec 0.29-gfm](https://github.github.com/gfm/)，GitHub 及 CommonMark 贡献者；从表格、任务列表、删除线三节完整提取示例，解码展示用 HTML，保留原例号。
- 以上两份第三方数据沿用 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)，与项目代码许可分开。验收无需下载数据。需要重新抽取时运行 `uv run --project markdown-tests --locked python markdown-tests/import_specs.py`，脚本校验上游 SHA-256，来源变化应先审核。
- 其他语言可以直接消费两份数组的 `example`、`markdown`、`html` 字段。协议样例的 `allowed` 是输入已有文件 ID，`downloads` 将可下载地址映射到新 UUID（null 表示失败），`cases` 含 `name`、`markdown`、可选 `strict`，以及 `html` 或 `reject: true`。语法和文件策略分层验收，不能以裸 HTML 字节比较代替协议验证。
