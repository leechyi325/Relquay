# 架构与合同

适用版本：**0.4.19**。[返回首页](../README.md) · [部署维护](deployment.md) · [验证记录](validation.md)

## 范围与数据流

Relquay 是单一所有者的远程工作台。登录者有权操作服务器文件、执行命令、授权代理；服务不是多租户隔离边界。客户端是独立 React 界面，通过 Capacitor 打包 Android，不是 CloudCLI 网页的 iframe。

```text
Android 内置 React UI / 浏览器
  → HTTPS 反向代理
    → Express 网关（回环 3080）
      → CloudCLI（回环 3001）：Claude 会话与标准化协议、项目目录、shell 附着
      → Codex App Server（本机 stdio）：自有 Codex 执行、批准、历史和用量
      → 可选 FileBrowser Quantum（回环 3081）
      → 文件根 / 持久任务队列 / tmux
```

CloudCLI 固定版本且未修改上游代码。自有 Codex 会话使用 `initialize`、`initialized`、`thread/start` 或 `thread/resume`，再 `turn/start`；请求 sandbox 为 `workspace-write`，响应对应 `workspaceWrite`，批准策略 `on-request`。未支持的交互明确报错并提示终端处理。

## 源码与状态归属

| 位置 | 职责 |
| --- | --- |
| [shared/protocol.ts](../shared/protocol.ts) | 位置、会话、事件解码和重放 reducer |
| [shared/chat-presentation.ts](../shared/chat-presentation.ts) | 按 item/channel 合并增量、完成文本和思考 |
| [shared/config-fields.ts](../shared/config-fields.ts) | 引导配置投影与草稿合并 |
| [server/app.ts](../server/app.ts) | 鉴权、路由、网关和 Socket 生命周期 |
| [server/codex.ts](../server/codex.ts) | 自有 Codex ID、stdio、历史、批准和事件；`skills/list` 与发送时的 skill 输入 |
| [server/claude-commands.ts](../server/claude-commands.ts) / [shared/commands.ts](../shared/commands.ts) | 向 Claude Code 读取斜杠命令清单；命令与 Skill 的归类、搜索和分组（Claude 与 Codex 共用） |
| [server/disks.ts](../server/disks.ts) / [shared/disks.ts](../shared/disks.ts) | 按分区采集磁盘容量；占用百分比、紧张级别和最紧张分区的判定 |
| [server/modules.ts](../server/modules.ts) / [files.ts](../server/files.ts) | 模块绑定、实际路径边界和文件操作 |
| [server/jobs.ts](../server/jobs.ts) | 单 worker 队列、持久日志和取消 |
| [server/usage.ts](../server/usage.ts) / [notifications.ts](../server/notifications.ts) | 用量快照、额度与通用通知元数据 |
| [server/agent-config.ts](../server/agent-config.ts) / [extensions.ts](../server/extensions.ts) | 固定原生配置文件、用户级扩展与串行写入 |
| [server/terminal.ts](../server/terminal.ts) | 流式终端设备协商过滤 |

`STUDIO_BASE` 供应初始 project/inputs/outputs/logs；私有状态位置由 `STUDIO_STATE` 决定，未设置时为应用 `.state`。生产实例状态、账号、AI 配置和密钥不属于源码交付。运行环境和历史路径兼容见部署文档。

## 鉴权与能力链接

- CloudCLI 验证所有者登录；网关签发独立七天 token / secure cookie，上游 token 留在服务器。退出关闭所属 Socket。网页使用按 origin 分项的 sessionStorage；Android 使用 AES-GCM + Keystore。
- 服务器 profile 使用规范化 HTTPS origin，登录完成写回其捕获的 origin，避免切换期间串号。切换会重建服务器相关 UI/连接，远端作业不随之停止。浏览器跨服务器来源必须精确允许。
- Socket 使用一次性、30 秒、绑定频道的 ticket；不将长期 bearer 放入 URL。过期、复用或频道错误的 ticket 拒绝握手。
- 预览使用 15 分钟签名能力链接，绑定模块实际目录及作用范围。绑定变化使旧链接失效；改显示名不失效。HTML 无 same-origin 权限，资源链接仍受范围约束。
- FileBrowser 高级入口使用 30 秒一次配对和回环可信代理，不公开上游管理权限。

## 会话身份、消息和交互

CloudCLI 保持稳定应用会话 ID。自有 Codex 原生 thread ID 作为别名解析到应用 ID；最近会话按代理和身份去重，不能按标题合并。同名独立会话保留；原目录条目缺失但网关仍拥有元数据时可以恢复。新建提交使用同步防重保护。

查询/重命名先解析真实身份；名称 trim 后 1–200 字符，允许运行时重命名，不修改工作目录。自有 Codex 保存可选名称元数据，原生重命名尽力同步。删除检查双 ID 的运行状态，先 archive 原生线程再删除网关记录与对应目录条目，项目文件保留。

消息按事件游标重放，断线保留待处理批准。Codex 事件游标跨轮次持久；Claude 使用上游重放语义。思考摘要和代理返回的可读思考分组折叠，不索取或伪造隐藏思考。历史分页向用户/轮次边界扩展，防止切断长思考；更早消息 prepend 不重置实时游标。自有历史 limit 1–500、offset 0–1000000，Claude 使用上游尾部 offset。网关返回 Claude 历史页时裁剪工具输出（每条 `toolResult.content` 至多 4000 字，base64 图片折叠，去掉重复的 `toolUseResult`），聊天界面不显示这些内容；实时事件不裁剪。工具调用折叠块展开后才构建内容。手机在 localStorage 保存每个会话最近 40 条可见事件（去掉工具输出，单会话 150KB、最多 12 个会话，退出登录时清除），打开时先显示，服务器历史到达后原位替换。加载更早消息时关闭浏览器滚动锚定并在布局提交后按高度差还原位置；问答目录由 `shared/turns.ts` 从已渲染消息切出。

网关用 `server/history-cache.ts` 缓存 Claude 历史页：从 CloudCLI 数据库查到会话文件，以其修改时间和大小为凭据，不变则直接返回内存中的页（最多 64 页、64MB，同一页的并发请求共用一次解析；空应答、错误不缓存；查不到文件就不缓存）。聊天界面由 `shared/fold.ts` 把每个问题下的思考、工具调用/结果和中途说明收成一个折叠项，只留最后的回答；运行中最后一段文字先当作回答，之后又有新步骤才并入折叠项；`presentEvents` 给每行加 `runTurn`，使没有用户回显的排队消息第二轮也能分段。
手机本地存储（localStorage）保存两类内容，都按服务器地址分区，退出登录或移除服务器时清除：历史缓存 `relquay.history:*`（每会话最近一页，永远以服务器返回为准）与未发送草稿 `relquay.draft:*`（`src/drafts.ts`，内容为空即删除，单条上限 2 万字，存储被禁用时静默跳过）。消息复制、表格复制（`TableBlock` 从渲染后的单元格取文本，制表符分隔）和图片放大（`ZoomImage`，仅 https 图片）在 `src/ChatMarkdown.tsx`。
Markdown 使用应用自己的 React 组件和 GFM，支持表格、任务列表、删除线、语义标题/列表/引用、代码语言与复制，外链只允许 HTTP(S)。
语法在 `src/markdown.ts`（无 DOM，可直接在 Node 测试）：中文相邻的加粗、网址在中文标点处截断、对话中保留单个换行、提示块。公式由 `src/math.ts` 在 Markdown 解析之前取出并换成占位符，因此公式里的 `_`、`*`、`|`、反斜杠不受影响；落在代码或链接里的占位符会还原。`$` 按成对规则判断，价格与 shell 变量保持原文。
KaTeX（`src/math-render.ts`）、Mermaid（`src/diagram.ts`）和 HTML 解析（`src/markdown-html.ts`）都在第一次用到时才加载；这些库只参与网页构建，属于开发依赖，服务器运行时不需要。HTML 只放行 GitHub 的安全标签清单，用户消息中的标签和回复里的未知标签按原文显示。Mermaid 使用 `strict` 模式，生成的 SVG 以图片方式显示，图中的脚本和链接不会执行。Vite 构建时去掉 KaTeX 的 woff/ttf 字体，只留 woff2。
交互参考 [HAPI](https://github.com/tiann/hapi/tree/65c8dc727a55b8bc14b8a17fc6ded6ca5846dd9d/web/src/components/assistant-ui) 与 [Paseo](https://github.com/getpaseo/paseo/blob/902b0c7a1637cc7a6c2ee268dca8161965a35def/docs/markdown-renderer.md)，没有直接复制其产品源码。

Claude 的事件游标每轮从 1 开始；重连后若上一轮已经结束（`chat_subscribed.isProcessing=false`），客户端读取最新一页历史替换最近内容，保留已加载的更早页和未确认的发送。网关每 25 秒对客户端 ping，回收失效连接；客户端回到前台时用 `relquay.ping` 探测连接，5 秒无回应立即重连。CloudCLI 广播的 `session_upserted`、`scheduled_messages_changed` 等帧不进入消息列表，也不改变运行状态。

排队消息保存在 `STATE/message-queue.json`，每会话最多 5 条。服务器在本会话一轮正常 `complete` 后发送下一条（Claude 经服务器观察连接，Codex 经自有桥），同一完成事件在多条连接上只处理一次；`aborted` 或 `success:false` 暂停队列，发送失败的消息放回队首并暂停。刚转发、尚未在上游显示为运行中的会话视为忙碌。只有发送过 `relquay.hello` 的聊天连接才会收到 `relquay_queue` 帧。

批准只有显式单次允许/拒绝；问题使用协议可用的选择或输入，提交后等服务端确认。通知跳转先解析目标再标读/导航，已删除目标不创建空白会话；错误保留收件箱并显示可处理提示。

## 文件与附件

模块一个或多个绑定，默认边界为 home 和 STUDIO_BASE，可配置其他允许根。输入先检查词法路径，再检查真实路径；读写、移动和目录创建都不能通过符号链接越界。有排队/运行任务的绑定不能重映射。移除模块不删除物理文件。

对话中的路径经 `POST /api/files/locate` 映射：支持绝对路径、`~/`、`file://` 和相对会话目录的路径，取包含其真实路径的最具体绑定根；不存在或在绑定外统一返回 404。`POST /api/files/delete` 递归删除文件或文件夹，拒绝根目录、包含其他绑定根或活动任务目录的文件夹；符号链接只删除链接本身。

上传不覆盖已存在文件，单文件上限 512MB；文本上限 2MB，比较 mtime 后原子替换。二进制文本编辑拒绝。Range 返回正确的分段/416，预览链接失效需重新签发。

附件每条消息最多 10 个；手机附件进入服务器独立库，同名不覆盖。PNG/JPEG/WebP/GIF 最多 20MB，传给支持图片的代理；其他附件转换为已核验的路径引用。移除待发引用不删除原文件。

## 终端生命周期与设备协商

终端首次访问才挂载，底部菜单切换使用隐藏而非卸载；保留连接、缓冲区和草稿，隐藏时关闭覆盖面板、全屏和 armed Ctrl。切换服务器、退出或改变目录仍清理对应客户端。

FitAddon 的直接测量面保持零 padding，14px 留白置于外层。固定列宽和横向查看也使用同一 PTY；字号/旋转/全屏只 resize。实际重连强制更换 CloudCLI 附着 PTY，重新附着既有 tmux，不能杀死原 shell。不能将断线续接解释为主机重启续跑。

旧故障来自上游重播 secondary DA 查询，以及慢网迟到响应进入 readline。网关本机消费顶层 `CSI > [0] c`，立即返回固定 xterm6 响应 `ESC[>0;276;0c`；扫描支持跨帧 CSI，保留 OSC/DCS、主 DA、光标报告和其他控制序列。输入端移除完整的重复 secondary DA 响应，不等待后续键，也不删除用户输入/输出中的可见字面量 `0;276;0c`。旧客户端 plain-shell init 同样被强制新附着。

复制优先选区，否则导出 active buffer；使用 `isWrapped` 合并软折行，保留硬换行和边界真实空格，跳过宽字符空填充及末尾空行。复制不执行 shell 命令。快捷命令按 origin 保存在本机，上限 50 条、名称 60 字、命令 16000 字；空数组保持空，损坏/缺失时恢复默认，点击仅填草稿。命令历史单独保留。

## 任务队列

异步路径检查前先占用单 worker，避免并发越过限制。记录和日志持久化；取消发给进程组并按需升级信号，退出前不能声称已取消。启动时原运行项标记中断，排队项继续。

名称可编辑，变更命令要求 queued；删除 running/cancelling 返回 409，其余删除记录与日志，输出文件保留。完成/运行任务的原命令不可直接改，复制创建新任务。

## 额度、Token 与提醒

账号额度由供应商数据归一化，缓存 60 秒。Codex 重置 Unix 秒转 ISO 时刻，由客户端 Intl 显示设备 IANA 时区、GMT 偏移和倒计时；服务器时区不改变时刻。

用量最多留存 1000 个快照。Codex 是线程累计，缓存/思考为子项；Claude 是上下文快照。按会话列表结合最近最多 100 个目录名称及自有 Codex 元数据，别名取最新快照而非相加；上游目录不可用仍保留已有用量。缺失和真实 0 区分。Token 总计/日行和会话统计默认折叠，展开会话统计才加载，支持代理/名称搜索。

通知保存最多 500 条通用元数据，最新列表 100 条；增量 `{items,cursor,unread,hasMore,gap}` 每页最多 100 条。读标记不解决批准。任务与 AI 回调产生终态/待处理事件，网关生成运行键去重；CloudObserver 独立于页面观察 Claude，不执行模型请求。短暂掉线不能直接当完成；只确认已结束时使用诚实的 ended 提醒。

Android 使用用户开启的 specialUse 前台服务，每 15 秒顺序轮询选择的服务器，凭据来自 Keystore、正常 TLS、拒绝重定向；配置/游标不含密钥。常驻监听和任务提醒频道分离，状态分别报告权限、频道重要性、运行、同步、错误和最近通知。同频道测试不创建服务端事件。首次同步抑制启用前完成事件，保留启用至首次同步的新完成及待处理请求；频道关闭时保留游标以待恢复。显式重开仅恢复此前开启的监听。

通知 Intent 仅含 origin 和不透明事件 ID，匹配已知服务器、恢复登录、认证查询目标后导航；冷启动消费要等活动 React effect 接受，兼容 StrictMode。系统强停和省电限制不绕过。

## 用量账本与上下文

`TokenLedger`（`server/token-ledger.ts`）从 `~/.claude/projects/**/*.jsonl`（含 `subagents/`）和 `~/.codex/sessions`、`archived_sessions` 提取逐次调用（遵循 `CLAUDE_CONFIG_DIR` / `CODEX_HOME`）。Claude 按 `message.id` 取最后一行，跳过 `<synthetic>`，缓存写入按 5 分钟 / 1 小时分开；Codex 用 `token_usage_record` 的 `response_id` 去重，旧格式用 `token_count` 累计值增量还原，输入中的缓存部分单独拆出。只重读 mtime 或大小变化的文件；结果追加到状态目录的 `token-ledger.jsonl`（只有时间、模型和数字，600 权限），文件戳在 `token-ledger-files.json`。网关启动时和之后每小时收账一次，删除会话前也收一次，因此代理清理旧记录后历史仍在。汇总与计价在 `shared/token-stats.ts`：按客户端传入的时区分日，单价存 `token-prices.json`，缺价的 Token 单独计为 `unpriced`。

上下文：`GET /api/conversations/:id/context` 对 Claude 用同一 Agent SDK 以 `resume` + `persistSession:false`、停用钩子启动进程，调用 `getContextUsage({detail:'summary'})` 后关闭；不发消息、不调用模型，已实测不改动会话记录，85MB 的会话约 1 秒。会话记录未变化时复用结果，没有记录文件时返回 `breakdown: null`、不启动进程。Codex 读线程记录里最后一条 `token_count`。`/context/summary` 只返回总量与窗口，供标题栏标签使用。CloudCLI 重启后会把窗口按 160,000 计算，因此 Claude 的窗口大小取自 `getContextUsage`：首次读取和换模型（会话偏好、最近回复的模型或供应商窗口变化）时启动一次进程并传入所选模型，其余时候用 CloudCLI 的最新用量配上记住的窗口；「额度与 Token」里的占用百分比在窗口已知时同样替换。App 会话编号与 Claude 记录文件名可能不同，统一经 CloudCLI 数据库的 `jsonl_path` 换算（`claudeTranscript`）。窗口由 `modelWindow`（`shared/context.ts`）决定：供应商的 `windows` 优先，其次是代理报告值；代理对不认识的模型套用默认值（Claude Code 1,000,000，Codex 258,400），此时视为未知。`GET /api/agents/:provider/model-windows` 供模型面板标注窗口：Claude 在一个空会话里依次 `setModel` 后读取（缓存十分钟），Codex 读 `models_cache.json`，启用供应商时用其 `windows`。启用供应商时，主模型的窗口写入 `CLAUDE_CODE_MAX_CONTEXT_TOKENS`（对 Claude 官方模型无效）或 `model_context_window`；二者按代理全局生效，同一供应商的其他模型只在显示上用各自的窗口。

## 界面样式

`src/index.css` 是唯一入口：元素默认值清零放在最低的 `reset` 层（不分层的元素选择器会盖掉整个旧样式层，正文间距和按钮字号会跟着丢失）；旧样式（含生成的深色覆盖）整体放进 `@layer legacy`，`ui.css` 与 `stats.css` 不分层，因此总是优先。新样式只用主题变量（深色自动跟随），约定见 `ui.css` 顶部注释：16px 页边、图标按钮 40px 且贴边时外收 10px、嵌套圆角按“外层半径 − 间距”。需要 Chromium 99 以上（`@layer`）。

## 快速命令与 Skills

面板和 `/` `$` 联想用同一份清单，由 `GET /api/conversations/:id/commands` 提供。读取目录始终是服务器按会话查到的项目目录，不接受客户端传入路径；目录不存在时退回工作区根。清单每次实时读取，不扫描文件系统，所以新装的 Skill 无需任何适配。

**Claude Code**：用 `upstream` 里与 CloudCLI 相同的 Agent SDK（`claude-agent-sdk`）和 PATH 上同一个 `claude` 可执行文件，以 `settingSources: user/project/local` 启动进程并调用 `supportedCommands()` 后立即关闭。只请求清单，不发送消息，不调用模型，不消耗额度，约 0.6–0.8 秒。返回包含用户与项目 Skills、自定义命令、各插件的命令与 Skills（名称带 `插件名:` 前缀，部分带别名）和随 Claude Code 附带的 Skills；描述里的 `(user)` `(project)` `(插件名)` 来源标记由 `classifyCommands` 去掉并转成 `source`。`ClaudeCommands` 只用 3 秒缓存合并并发请求，同名请求共用一次读取；偶发失败沿用上次结果。SDK 缺失或读取失败返回 502，界面退回到只列自定义命令文件。

**Codex**：`CodexBridge.skills(cwd)` 通过常驻的 App Server 调用 `skills/list`（列表展示时 `forceReload`，新装的立刻可见），已停用的不列；`user` / `repo` / 插件 / `system` 分别对应我的、项目、插件、附带。Codex 的 Skill 用 `$名称` 触发，条目带 `trigger: "$"`；`/compact` 仍走原生压缩。发送时服务器识别正文里的 `$名称`，在 `turn/start` 的 input 里补一个 `{type:"skill", name, path}`：已用真实 Codex 对照确认，文字里的 `$名称` 本身就会让 Codex 注入 SKILL.md，加上结构化项也只注入一次，并能在同名 Skill 之间指明具体路径；读不到列表时只发文字。`~/.codex/prompts` 里的自定义 prompt 由 Codex 终端界面展开，App Server 没有对应接口，Relquay 只把它们作为条目列出。

## 服务器监测

`/api/status` 返回主机名、架构、运行时间、内存、CPU 负载（1 分钟负载 ÷ 核数）和磁盘。磁盘由 `diskVolumes` 对工作区（`STUDIO_BASE`）、服务器用户主目录和状态目录（`STUDIO_STATE`，附件、任务日志、Codex 会话记录）各取一次 `statfs`，按设备号合并同一分区，容量为 0 的虚拟文件系统和读不到的目录略过；状态目录与前两者同分区时不追加标签。`disks` 每项含 `label`、`total`、`used`（已占用的块）和 `free`（非特权用户可用，不含 root 预留）；原 `diskFree` / `diskTotal`（工作区所在盘）保留给旧版客户端，客户端在缺少 `disks` 时据此还原成一块。百分比与紧张级别由 `shared/disks.ts` 在客户端计算：已用 ÷（已用 + 可用）向上取整，与 `df` 一致；剩余 <10% 或 <5 GB 为紧张，<5% 或 <1 GB 为危急。当前只做界面提示，不进入通知收件箱：新增通知类型会改变通知 schema，旧版 App 解析未知类型会失败，需随新 APK 一起发布。

## 原生配置与扩展

配置和扩展按 provider 串行写入。固定用户配置文件、revision hash、no-store、512KB 上限、常规文件和最终符号链接检查、原子 mode600 替换；冲突返回 409。源码草稿不持久存储，保存不自动重启代理。

引导表单仅修改明确字段，未修改保留原文；修改会规范 JSON/TOML，保留其他配置值但可能去掉 TOML 注释。高级认证留给源码。地址/提供商 ID 改变清空密钥，官方模式不触碰账号授权；切源码只更新草稿。Codex 服务器默认模型/effort 传 null，显式选择才覆盖。

Skills 仅管理独立用户目录，限制名称/描述、256KB 文稿、20MB/2000 项目录导入，不接受链接/特殊文件。MCP 使用原生用户配置；Claude 全局停用归档到私有状态，活跃配置与归档的 revision 一起检查，崩溃遗留双份时活跃优先。插件使用固定 execFile 参数、用户 home、120 秒超时和有界输出，无 shell 插值、自动确认或项目级覆盖；不依赖未成熟的 Codex 插件 RPC。字段与操作细节见 [配置指南](configuration.md)。

配置编辑操作栏为普通文档流，不复用批准面板 sticky footer；文本框有输入法友好的最小高度和内部滚动。

## 接口索引

以下除登录/健康外均要求授权，具体 payload 以共享 schema 和路由为准。

| 接口 | 用途 |
| --- | --- |
| `/api/login`、`/api/logout`、`/api/me`、`/api/status`、`/api/health` | 登录与状态；`status` 含内存、CPU 与按分区的磁盘 `disks`（另保留 `diskFree` / `diskTotal`） |
| `/api/conversations`、`/:id` | POST 新建，GET 查询，PUT 重命名，DELETE 删除 |
| `/api/cloud/*` | 允许列表中的上游项目/代理/Git/命令接口，非任意管理代理 |
| `/api/file-modules`、`/api/roots`、`/api/directories` | 模块与目录 |
| `/api/files*`、`/api/chat/attachments` | 文件操作与附件 |
| `/api/agents/:provider/models`、`/config` | 模型目录与配置 |
| `/api/agents/:provider/skills`、`/mcp`、`/plugins` | 用户级扩展 |
| `/api/jobs`、`/:id`、`/:id/cancel`、`/:id/log` | 任务增查改删、取消、日志 |
| `/api/usage/accounts`、`/api/usage/sessions`、`/api/usage/sessions/:id` | 账号和会话用量；列表 provider/search/offset/limit，limit 1–100、offset 0–10000、search ≤200 字 |
| `/api/usage/stats`、`/api/usage/prices` | 用量汇总（`range` today/7d/30d/all、`provider`、`timeZone`）；单价读取与 PUT 保存 |
| `/api/conversations/:id/context`、`/context/summary` | 上下文组成；仅总量与窗口 |
| `/api/notifications`、`/:id`、`/:id/read`、`/read-all` | 提醒与读取状态 |
| `/api/conversations/:id/queue`、`/:item`、`/resume` | 排队消息查询、添加、取消、继续 |
| `/api/conversations/:id/commands` | 当前会话可用的命令与 Skills（Claude：向 Claude Code 实时读取；Codex：`skills/list`），no-store；读取失败 502 |
| `/api/socket-ticket`、`/ws/chat`、`/ws/terminal`、`/ws/events` | 短票据及实时连接；`events` 推送 `changed` 提示（jobs、notifications、running、sessions），客户端只重新读取变化的部分，连接时轮询降为 60 秒 |
| `/api/filebrowser-link`、`/preview/:capability/*` | 高级文件配对与受限预览 |

## 错误与验证要求

| 条件 | 结果 |
| --- | --- |
| 缺失/过期/撤销登录 | 401 |
| 非法来源 / 非允许上游管理接口 | 403 / 404 |
| 重用或错频道 ticket | 握手 401 |
| 路径/符号链接越界 | 400 / 403 |
| 同名上传、保存冲突、运行中删除 | 409，保留原对象 |
| 超出文件/编辑限制、二进制编辑 | 413 / 415 |
| 无效/过期预览能力 | 403 / 410 |
| 不可满足 Range | 416 与 Content-Range |
| 提醒目标不存在 / 上游暂时无法查询 | 410 / 502，保留收件箱提示 |

不在响应/日志泄露原始密钥。不得通过关闭 TLS、自动批准、重建 PTY 或按可见字符串过滤输出来掩盖问题。基础质量门、慢网协商回归、Android 实际 IME 与真实模型验收的区别见 [验证记录](validation.md)。
