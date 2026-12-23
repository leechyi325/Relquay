# 验证记录与复检入口

[返回首页](../README.md) · [架构合同](architecture.md) · [部署维护](deployment.md)

## 0.4.19 公式、图表与 Markdown 修正 · 2026-12-23

- 改动：`src/math.ts`（公式识别）、`src/markdown.ts`（中文加粗、网址截断、换行、提示块、标签处理）、`src/math-render.ts` / `src/diagram.ts` / `src/markdown-html.ts`（按需加载）、`src/markdown.css`。
- 依据：统计本机 188 个会话文件，回复中中文相邻加粗 57 处、网址紧跟中文 73 处，用户消息含单个换行 304 条。
- 验证：`npm test` 124/124（新增 `tests/markdown.test.ts` 8 项）；`test:ui` 通过（62 张截图、无页面错误），新增公式、图表、放大、复制表格与失败图表检查。另用样例页核对深浅主题下 10 余种 Mermaid 图与真实 README。
- 提交 `e0b8207`，标签 `v0.4.19`（versionCode 26）。CI 测试与 Android APK 构建成功（[打包记录](https://github.com/leechyi325/Relquay/actions/runs/51311676181)，产物 `relquay-debug-apk`）；APK 未下载，签名未独立核对。
- 2026-12-23 部署到运行实例：服务包 `relquay-server-0.4.19.tar.gz`（SHA-256 `b7588a805bfb9711dd6c85305e6f2fa134274471fbd96f664a2abaf29099eb70`）。运行依赖无变化；备用端口 3099 试运行与升级前空闲检查通过；只重启 `relquay-studio`，`relquay-cloudcli`（PID 1686476）未动；本机与公网健康均为 0.4.19，公网网页文件与服务包一致。备份 `~/relquay/backup-20261223-1040-pre-0.4.19`。
- 0.4.18 的文档提交 `e62d2a1` 曾在 CI 的 `npm test` 失败一次；代码与通过的 `2166c80` 相同，本地连跑 4 遍未复现，原因未查明。
- 未验证：真机界面。Mermaid 节点文字中的公式不支持。

## 0.4.18 上下文窗口按模型计算 · 2026-12-23

- 改动：`modelWindow` / `withWindow`（`shared/context.ts`）统一决定窗口；读取上下文时传入会话所选模型，缓存随模型与供应商窗口失效；供应商新增 `windows`；新增 `/api/agents/:provider/model-windows`；聊天页底部安全区只留一次；`.sheet-footer` 抵消面板内边距。
- 实测（Claude Code 2.1.354，只读、不调用模型）：Opus 5.6 / 5.5（含 `[1m]`）、Sonnet 5.6、Haiku 5.5、Fable 5.2 为 1,000,000，Haiku 4.5 为 200,000；不认识的模型默认报 1,000,000，设置 `CLAUDE_CODE_MAX_CONTEXT_TOKENS` 后按设置值，对官方模型无效。
- 验证：`npm test` 116/116；`test:ui` 通过（59 张截图、无页面错误），新增输入框与 24px 手势条的距离、底部按钮下方无内容、窗口标签右对齐。
- 提交 `2166c80`，标签 `v0.4.18`（versionCode 25）。CI 测试与 Android APK 构建成功（[打包记录](https://github.com/leechyi325/Relquay/actions/runs/51306050453)，产物 `relquay-debug-apk`）；APK 未下载，签名未独立核对。
- 2026-12-23 部署到运行实例：服务包 `relquay-server-0.4.18.tar.gz`（SHA-256 `ce2a836d7cd9238603b6f94ed9de2ef2aa9019e5ab13bb5adff8e6121ef93dbf`）。依赖无变化；备用端口 3099 试运行与升级前空闲检查通过；只重启 `relquay-studio`，`relquay-cloudcli`（PID 1686476）未动；本机与公网健康均为 0.4.18，未登录访问窗口接口返回 401。备份 `~/relquay/backup-20261223-1010-pre-0.4.18`。
- 未验证：真实第三方供应商接口返回的窗口字段、真机界面。

## 0.4.17 供应商按代理分开 · 2026-12-07

- 改动：`server/providers.ts` 按 claude / codex 各存一份（旧版数据自动归入 claude）；Codex 用文本编辑只改受管的两段并保留注释；入口移入各代理设置的“供应商”标签页；模型面板“确定”改为实色并置于不透明底栏。
- 验证：`tests/providers.test.ts` 9 项，新增：切 Claude Code 时 Codex 文件不变、切 Codex 时 Claude Code 配置不变、切回官方登录后 Codex 文件逐字还原、已有 Codex 自定义 provider 收编且官方登录真正关闭、Codex 测试走 `/v1/responses` 且固定 Bearer；`npm test` 111/111，`test:ui` 通过（59 张截图、无页面错误）。
- 提交 `01e7675`，标签 `v0.4.17`（versionCode 24）。CI 测试与 Android APK 构建成功（[打包记录](https://github.com/leechyi325/Relquay/actions/runs/47842375764)，产物 `relquay-debug-apk`）；APK 未下载，签名未独立核对。
- 2026-12-07 部署到运行实例：服务包 `relquay-server-0.4.17.tar.gz`（SHA-256 `aa76caeae9c714dbfed36b9c21c8214d3ed7e6ac54e3c2dfa1286392aff1772b`）。依赖无变化；备用端口 3099 试运行与升级前空闲检查通过；只重启 `relquay-studio`，`relquay-cloudcli`（PID 1686476）未动；本机与公网健康均为 0.4.17，未登录访问供应商接口返回 401。备份 `~/relquay/backup-20261207-1429-pre-0.4.17`。
- 未验证：运行中的 Codex 是否下一轮就读取新的 config.toml、真实供应商接口、真机界面（底栏下方露出内容当时疑为截图伪影，实为缺陷，0.4.18 修复）。

## 0.4.16 模型确认、会话记忆与 API 供应商 · 2026-12-07

- 改动：模型面板加“确定”（关闭即放弃）；模型与思考程度按会话存服务器；设置新增 API 供应商（`server/providers.ts`，`/api/providers*`），切换只改 Claude Code `settings.json` 的 `env` 中七个受管键，其余保留；获取模型、测试连接、余额均支持自定义接口。
- 验证：`tests/providers.test.ts` 6 项（受管键写入与官方登录还原、编辑保留密钥、已有自定义接口收编、默认与自定义的模型/测试/余额、会话偏好）；`npm test` 108/108，`test:ui` 通过（59 张截图、无页面错误，覆盖“关闭放弃、确定生效”和供应商添加/切换/删除）。
- 提交 `09b4345`，标签 `v0.4.16`（versionCode 23）。CI 测试与 Android APK 构建成功（[打包记录](https://github.com/leechyi325/Relquay/actions/runs/47838248872)，产物 `relquay-debug-apk`）；APK 未下载，签名未独立核对。
- 2026-12-07 部署到运行实例：服务包 `relquay-server-0.4.16.tar.gz`（SHA-256 `0c1283a7642b4f1cafecdd80ff7fad7aab6aa792d5df5df17fd77091eeb6ef66`）。备用端口 3099 试运行（健康 0.4.16、未登录 401）与升级前空闲检查通过；只重启 `relquay-studio`，`relquay-cloudcli`（PID 1686476）未动；本机与公网健康均为 0.4.16，未登录访问 `/api/providers` 返回 401，公网脚本含“API 供应商”。备份 `~/relquay/backup-20261207-1408-pre-0.4.16`。
- 未验证：真实供应商接口（只用模拟返回）、Claude Code 每轮读取 `settings.json` 的实际生效、真机界面。

## 0.4.15 完整模型列表与文件页逐级返回 · 2026-12-04

- 问题一：对话页"模型与思考程度"面板只看到默认、Best available、Fable、Sonnet。服务器（cloudcli 1.37.8）其实返回九个模型；旧样式 `.model-choices>div{max-height:36dvh;overflow:auto}` 把列表关进约三分之一屏高的内层滚动框，又套在本身可滚动的面板里，Opus、Opus 1M、Haiku、Opus Plan 藏在下面。修复：去掉内层高度限制（`src/workspace.css`），列表随面板整体滚动。
- 问题二：文件页用全面屏手势返回直接回首页。修复（`src/App.tsx` 的 Android 返回键处理）：文件页有面包屑时点倒数第二级，即逐级回上一层文件夹；多文件夹模块在根目录时回到文件夹列表；到顶后才回首页。
- 验证：`test:ui` 把夹具的模型目录补到十项，断言列表没有内层滚动（旧样式下有 300px 被截住，测试失败；修复后通过），并截图滚到 Opus Plan。`npm test` 102/102，`test:ui` 连续通过（57 张截图、无页面错误）。返回手势只在原生 App 触发，浏览器测不到。
- 提交 `c4b7f99`，标签 `v0.4.15`（versionCode 22）。CI 测试与 Android APK 构建成功（[打包记录](https://github.com/leechyi325/Relquay/actions/runs/47270070492)，产物 `relquay-debug-apk`）；APK 未下载，签名未独立核对。
- 2026-12-04 部署到运行实例：服务包 `relquay-server-0.4.15.tar.gz`（SHA-256 `0dfcab466398472a89f922bd5d6e52b97fa587883b320c4bc696a4ebb81d2be3`）。`server`、`shared`、依赖与 `upstream` 相对运行副本无变化。备用端口 3099 试运行与升级前空闲检查通过；只重启 `relquay-studio`，`relquay-cloudcli` 进程号未变；本机与公网 `/api/health` 为 0.4.15，未登录 401，公网首页引用的样式已是修复后的模型列表规则。备份在 `~/relquay/backup-20261204-0747-pre-0.4.15`。
- 未验证：真机上的返回手势与模型列表滚动、新 APK 覆盖安装。

## 0.4.14 状态栏避让 · 2026-12-04

- 问题：0.4.13 装到手机后，顶栏和对话页标题栏压在系统状态栏下。原因是 Android 15 起（本项目 `targetSdk 36`）应用强制画到状态栏下面，Capacitor 8 在 WebView 140 以上把安全区交给网页的 `env(safe-area-inset-top)`；旧样式在顶栏上让出了这段距离，0.4.13 的新样式把顶栏内边距清零，对话页在手机上又隐藏了顶栏。
- 修复（`src/ui.css`）：顶栏高度与上内边距加上 `env(safe-area-inset-top)`；屏宽 899px 以下的对话标题栏自己让出同样距离（900px 以上显示顶栏，不重复）。登录页、全屏终端、文件预览原本已处理，未改。
- 验证：Chromium 用 `Emulation.setSafeAreaInsetsOverride` 模拟 32px 状态栏，首页品牌标志上沿在 40px、对话返回按钮在约 40px，截图核对。`test:ui` 已改为全程模拟 32px 状态栏，并断言首页与对话标题都在状态栏之下。
- 提交 `fd17505`，标签 `v0.4.14`（versionCode 21）。CI 测试与 Android APK 构建成功（[打包记录](https://github.com/leechyi325/Relquay/actions/runs/47266749183)，产物 `relquay-debug-apk`）；APK 未下载，签名未独立核对。
- 同时修正 `test:ui` 的一处时序：选中快速命令后输入框下一帧才聚焦，测试改为等待聚焦（此前偶发失败）。`npm test` 102/102，`test:ui` 连续 3 次通过（56 张截图、无页面错误）。

2026-12-04 部署到运行实例（同时上线 0.4.13 的界面）：
- 服务包 `relquay-server-0.4.14.tar.gz`（SHA-256 `93e4c7306c82af782fecb9fcce449f4e7bf5ba4b43b9adb05e970712b24d0c7f`）。依赖、`upstream` 与服务端代码（`server`、`shared`）相对运行副本无变化，只替换网页源码与资源、脚本和文档。
- 备用端口 3099 临时状态目录试运行：健康检查 0.4.14，受保护接口未登录 401，页面引用新构建。
- 升级前任务队列、排队消息、Codex 会话全部空闲；只重启网关 `relquay-studio`，`relquay-cloudcli` 进程号未变；静态资源先放新资源再换 `index.html`。
- 部署后本机与公网 `/api/health` 均为 0.4.14，未登录 401，公网首页指向新构建（含状态栏避让样式），启动日志无报错。
- 备份在 `~/relquay/backup-20261204-0427-pre-0.4.14`，回滚时恢复并重启网关。
- 未验证：真机上的状态栏避让（含深色模式、横屏、刘海屏）和新 APK 覆盖安装。

## 0.4.13 界面整理 · 2026-12-04

- `tsc`、Vite 构建通过，`npm test` 102/102。
- `npm run test:ui` 全程通过（56 张截图、无页面错误、无横向溢出）；此前停在聊天渲染处的过时断言已按过程折叠界面更新。新增断言：首页两个代理入口同高且名称不截断、项目旁一步建会话、对话页只有一条不换行的标题栏。
- 360px 浅色、320px 与 393px 深色逐屏截图核对；320px 下代理名称、模型按钮不截断，文件预览操作不换行。
- 首页与登录页恢复标语，新增水纹装饰（`src/Tide.tsx`）；360px 浅色、320px 深色、平板宽度截图核对，无溢出、无页面错误。
- 提交 `5defab3`，标签 `v0.4.13`（versionCode 20）。CI 测试与 Android APK 构建成功（[打包记录](https://github.com/leechyi325/Relquay/actions/runs/47262674786)）。真机发现顶栏与状态栏重叠，见 0.4.14。网页界面未单独部署，随 0.4.14 一起上线。

## 0.4.12 命令面板、用量与金额、上下文占用 · 2026-12-04

- `npm test` 102/102，类型检查与 Vite 构建通过。
- 账本对本机真实记录（约 540MB）的结果，与独立脚本统计的三个 Claude 模型调用次数、输入、输出、缓存读取、缓存写入逐项一致；首次扫描 2.8 秒，无变化时 47 毫秒。
- 对两个真实 Claude 会话（85MB、19MB）读取上下文：约 1 秒返回，记录文件内容与修改时间未变，没有新增会话文件。Codex 线程读取正常。
- 浏览器模拟 393px 浅色与 320px 深色检查上下文页、命令面板、用量页，无横向溢出和页面错误。`test:ui` 通过快速命令与用量统计部分，之后停在既有的过时断言，见路线图。
- 提交 `6d58252`，标签 `v0.4.12`（versionCode 19）。CI 测试与 Android APK 构建成功（[打包记录](https://github.com/leechyi325/Relquay/actions/runs/47252819513)，产物 `relquay-debug-apk`）；APK 未下载，签名未独立核对。

2026-12-04 部署到运行实例：
- 服务包 `relquay-server-0.4.12.tar.gz`（SHA-256 `e79eb7c273b178aa285d92859c07ca7ca821af4222b7cd735931e4f58e12040d`），依赖与 `upstream` 相对运行副本无变化，只替换源码、文档和网页资源。
- 先在备用端口 3099 用临时状态目录试运行：健康检查返回 0.4.12，状态、用量、单价和上下文接口未登录返回 401，账本生成正常。
- 升级前确认任务队列、排队消息、Codex 会话全部空闲；只重启网关 `relquay-studio`，`relquay-cloudcli` 进程号未变。静态资源先放新资源再换 `index.html`，保留旧资源和 `downloads`。
- 部署后本机与公网 `/api/health` 均为 0.4.12，未登录访问新接口返回 401，公网首页指向新构建，启动日志无报错；`state/token-ledger.jsonl` 已生成（约 4991 条，权限 600）。
- 升级前备份在 `~/relquay/backup-20261204-0239-pre-0.4.12`（`dist`、`server`、`shared`、`src`、`scripts`、`docs`、`public`、`package.json`、`package-lock.json`、`README.md`），回滚时恢复并重启网关。
- 未验证：没有读取登录凭据，登录后的用量页、单价保存和上下文明细未在线上实测；真机与新 APK 覆盖安装待确认。

## 0.4.11 Skill 快速命令（Claude / Codex）与磁盘监测 · 2026-12-01

已于 2026-12-01 部署到运行实例（当时版本号仍为 0.4.10；随后升到 0.4.11，APK 由 CI 构建）：
- 升级前确认任务队列、排队消息、Codex 会话全部空闲；只重启网关 `relquay-studio`，**没有重启 `relquay-cloudcli`**（托管 Claude 会话的进程，重启会中断所有 Claude 会话）。静态资源先放新资源再换 `index.html`，保留旧资源和 `downloads`。升级前备份在 `~/relquay/backup-20261201-1537-pre-skills-disk`（`dist`、`server`、`shared`、`src`、`scripts`、`docs`、`package.json`、`README.md`），回滚时恢复这些目录并重启网关。
- 部署前在运行目录里用其自带依赖做了类型检查，并在 3099 端口、临时状态目录里冒烟启动：`/api/health` 正常，`/api/status` 与新接口未登录均为 401。
- 部署后：本机与公网 HTTPS 的 `/api/health` 均返回 0.4.10，受保护接口未登录为 401，页面引用新资源并包含新面板，网关日志无报错，两个服务 active。
- 因为没有读取登录凭据，登录后的真实数据（`/api/status` 的 `disks`、会话的 `/commands`）未在线上直接取样，由上面的测试与真实读取代替。

仅依据本机验证的部分：

- 类型检查通过，测试 94/94 通过（0.4.10 为 82 项），Vite 构建通过。
- **Claude 命令清单**：用 `upstream` 里的 Agent SDK 和 `~/relquay/claude-bin/claude` 调 `supportedCommands()`，约 0.6–0.8 秒返回 96–98 条，不发消息、不耗额度；读取后没有残留的 claude 进程。临时项目里的 `.claude/skills` 与 `.claude/commands` 随 `cwd` 出现并带 `(project)` 标记，用户 Skill 带 `(user)`，插件命令带 `插件名:` 前缀与别名（如 `ars-full`）。归类结果：用户 3、项目 2、插件 23、自带 57、附带 12。
- **Codex 技能清单**：真实 Codex 0.165.0 App Server 的 `skills/list`，常驻进程上 27 毫秒，连同启动 178 毫秒；仓库 `.agents/skills` 里的临时 Skill 作为「项目」读到，另有 5 个系统内置 Skill。
- **Codex 调用方式对照**（真实模型会话，起轮后立即中断以节省额度，读取会话记录里的 `<skill>` 注入）：文本 `$review-agent` + `skill` 输入项注入 1 次；只有文本 `$review-agent` 注入 1 次；文本不带 `$` 不注入。所以文字里的 `$名称` 就足以触发，结构化项不会造成重复，用来在同名 Skill 间指明路径。第一次对照因 1.5 秒中断早于冷启动而无效，已改为等待 4.5 秒重做。
- Codex 的 `~/.codex/prompts` 自定义 prompt 没有 App Server 接口，推断为终端界面自行展开；未用真实模型会话验证，Relquay 仅列出、不展开（该目录当前不存在）。
- **磁盘监测**：`/api/status` 新增 `disks`，旧字段不变；与同一目录的 `df -Pk` 对照，已用百分比相差不超过 1 个点、可用空间相差不到 64 MB（`df` 向上取整，代码与其一致）。手机视口（393×852）下对真实数据、紧张（91%）、危急（两个分区）和旧版服务器（无 `disks`，仅 `diskFree`/`diskTotal`）四种场景逐个检查了首页横幅与设置面板，浅色与深色均无横向溢出、对比度正常。紧张与危急场景由 Playwright 拦截 `/api/status` 改写数据模拟，没有真的写满磁盘。
- 发现并修正：手机宽度下首页「剩余空间」一格被 CSS 隐藏，磁盘情况此前在手机上看不到；状态目录原本不在监测内，已加入。
- 浏览器检查：`npm run test:ui` 中新增的快速命令与磁盘占用条断言通过；该脚本之后仍在 Markdown 任务列表复选框（`input[type=checkbox]:checked` 期望 1 得到 0）处失败，在改动前的 HEAD 上同样失败，与本次无关，仍待单独处理。Codex 对话面板用一次性脚本验证（4 次连续通过），未加入仓库。
- 排查到的测试时序：点选联想项后下一帧才聚焦并移动光标，测试里需等聚焦后再输入；真人操作不受影响。
- 待复核：真机快速命令面板（Claude / Codex）、新装 Skill 刷新后出现、磁盘横幅在真机上的显示；已确定不做磁盘紧张的系统通知（只在界面提示）。已安装的旧版 APK 带的是旧界面，要看到新面板和磁盘条需要新版 APK，服务器接口向前兼容。

## 0.4.10 思考过程折叠、历史缓存、复制与草稿 · 2026-11-28

- 类型检查通过，测试 82/82 通过，Vite 构建通过；Playwright 手机视口验证了折叠/展开、问答目录跳转、排队、历史缓存、消息/表格复制、图片放大、草稿和文字选择范围。
- 对照 Agents Anywhere 调研后新增：新增每会话草稿、消息复制、表格复制（制表符分隔）、图片点击放大，调研与路线见 [路线图](roadmap.md)。测试 73/73 通过（新增草稿存取与存储被禁用的用例），类型检查与构建通过；Playwright 手机视口验证：复制内容与剪贴板一致、表格为 `名称\t数量\n苹果\t3\n梨\t5`、图片放大后宽度 200→982px、草稿在返回、重载后保留且清空后删除。未在真机验证。
- 网关缓存 Claude 历史页（`server/history-cache.ts`）：以会话文件的修改时间与大小为凭据，文件不变就直接返回内存中的页，变化即重新解析。用服务器上最大的两个真实会话（85MB / 77MB）实测：首次 678ms / 655ms，之后 1–2ms；新增 3 个用例（命中与失效、无文件/空应答/失败不缓存、并发共用一次解析、容量淘汰）。
- 思考过程默认折叠（`shared/fold.ts`），每个问题只显示最后的回答；折叠、展开、问答目录跳转、排队消息的第二轮回答（无用户回显，靠 `runTurn` 切段）均在浏览器中验证。测试 82/82 通过。未在真机验证。
- 手机长按拖选会把对话框外的内容一起选中。现在 body 默认不可选，仅对话正文、代码、工具输出、文件预览等白名单区域可选，弹窗打开时底下的对话不可选（`src/style.css` 末尾）。桌面 Chromium 模拟验证：全选只得到消息正文，鼠标拖到底部不含标题栏、输入框和导航。未在真机验证长按手柄行为。
- 加载提示（`useChat` 的 `syncing`）：缓存页显示时顶部出现「正在同步最新消息…」，服务器应答后消失；无缓存时为「正在读取会话…」而不是欢迎页；本机快速应答（<0.35 秒）不闪现（CSS 延迟淡入）。界面统一：进度条、次要按钮、开关、任务操作网格、未读行、复制按钮位置，用修改前后 19 张手机视口截图逐张对照。
- 待复核：真机上的思考过程折叠、复制范围、消息/表格复制、图片放大、草稿；新 APK（versionCode 17）覆盖安装；以及 0.4.9 遗留的问答目录、手机缓存、排队消息和「加载更早」跳转。

## 0.4.9 长会话加载、问答目录与排队消息 · 2026-11-28

- 类型检查通过，测试 71/71 通过，Vite 构建通过。
- 用服务器上最大的两个真实 Claude 会话（约 56MB / 85MB）实测：CloudCLI 取最近 100 条仍需解析整个文件，约 0.5–0.7 秒；响应体 95% 是工具输出，网关裁剪后压缩体积 1.28MB → 89KB，另一会话 385KB → 184KB。CPU 降速 4 倍的 Chromium 中首批内容约 0.6 秒出现，DOM 节点约 1100 → 660。
- Playwright + 临时 fixture 验证：文件链接/代码路径打开与跳转、文件夹删除、11 秒静默刷新不出现加载动画且保留搜索、推送连接后 20 秒内轮询请求为 0、新建任务经推送即时出现、排队消息在本轮结束后自动发送、代码高亮、120 轮问答下「加载更早」后位置不变、问答目录搜索/展开/跳转并高亮、再次打开时缓存页约 10 毫秒显示并在服务器响应后原位替换。
- 实测发现并修复两处时序问题：会话尚未被标记为运行中就把排队消息先发出；服务器先于手机看到上一轮结束，导致下一轮回复被当作重复内容丢弃。
- 未能在测试中复现用户反馈的「加载更早」后偶发跳转，已关闭滚动锚定并改为同步还原位置；上一个已展开的工具组与新加载内容合并时仍会重建（折叠），待真机反馈。
- `npm run test:ui` 的 `check-ui.mjs` 仍期望旧的会话分组文案（「Claude Code · 手机项目」），为既有过期脚本，本次未修。
- 待复核：真机上的问答目录、缓存与排队消息；新 APK 的覆盖安装。

## 0.4.8 快速命令与 Claude Code 验证更新 · 2026-11-13

- 测试 61/61 通过，类型检查与 Vite 构建通过。
- 服务器上 `claude -p --resume` 实测：`/compact` 写入 compact_boundary，`/context`、`/cost` 返回文本；Codex App Server 0.164.0 实测 `thread/compact/start` 发出 turn/started → contextCompaction → turn/completed，会话不会卡在运行中。
- Claude Code 2.1.323 内置 `claude-fable-5-2`，模型名称从实际二进制读出 Fable 5.2。
- `scripts/update-claude.ts` 实跑：下载原生包、经 Agent SDK 0.3.310（当时部署版本）跑 Haiku 测试对话、切换软链接，约 8 秒；伪造的损坏二进制被拒绝。`relquay-claude-update.timer` 改为每周一运行。
- 待复核：真机快速命令面板、对话内 `/compact` 后的显示、Fable 5.2 实际调用。

## 0.4.7 定时刷新额度与固定签名 · 2026-10-30

- 提交 `8d4242b`，标签 `v0.4.7`（versionCode 14）。`tsc` 无报错，`npm test` 56/56 通过，`npm run build` 通过；新增 `tests/quota-refresh.test.ts` 覆盖定时点、窗口结束触发、最小间隔、失败记录与设置持久化。
- 服务端已同步到部署目录并重启，`/api/health` 返回 200。`claude -p 你好 --model haiku --no-session-persistence` 在服务器上实测可用（约 4 秒）。本机真实会话的累计统计可正常读出。
- GitHub Actions 首次构建失败：`KeytoolException … toDerInputStream rejects tag type 97`，原因是手工粘贴的 `RELQUAY_KEYSTORE_B64` 无效；用 `gh secret set` 从原文件重写后重跑成功（1 分 37 秒，含此前未编译过的 `StudioThemePlugin.java`）。产物 `relquay-0.4.7-debug.apk`，SHA-256 `ae7f3183fd14342f5f2cff59ab7997858b8acad364212d17e1818a7061726ba7`。
- 尚未完成：真机安装验收（外观、文件修改时间、登录页地址编辑、额度面板定时卡片、会话累计显示）；APK 是否使用固定密钥的证书比对。

## 0.4.6 公开仓库交付 · 2026-10-28

- 品牌更名、介绍视频、Android 图标修正及 README 文案已提交并推送至 `leechyi325/Relquay` 的 `main`。源码推送与服务器程序升级分别进行；本轮没有升级服务端程序。
- 原 Issue 草稿附件在源码推送后仍对匿名访问返回 404；通过 GitHub 的 README 编辑器重新上传、替换引用并正式保存后，新附件匿名请求返回 `206 video/mp4`、总长 4,114,159 字节，读取的前 65,536 字节与仓库内成片一致。正式上传提交为 `149afac`；内嵌播放器、动图和直接 MP4 入口同时保留。
- 下方“本地提交”“待公开验证”等描述记录当时的阶段状态，以本节为最新交付状态。公开视频没有更换内容或恢复署名。

## 0.4.6 Android 图标修订 · 2026-10-28

- 修复桌面图标外框被系统裁切：自适应前景改为 108×108 画布，将原图形居中置于 66dp 安全圆内。网页 Logo、旧版静态图标、包名、签名与数据保持不变；启动屏复用该前景，同步获得留白。
- 同一 Android 16/API36 模拟器覆盖安装前后，使用实际 `VectorDrawable`/`AdaptiveIconDrawable` 渲染并测量：安全圆外的非透明像素从 25,274 降为 0（4 倍采样）。圆形、圆角方形以及系统实际遮罩均保留完整外框；应用抽屉中的「云渡」图标已截图检查。
- Android 0.4.6/code13 重新构建、签名与覆盖安装通过。当前 APK SHA-256：`84d7fd04353546adf617cdc0651be4fd90b8081d2db57b880bc7b39c32d9da04`。本轮没有真实手机验收或服务端升级。

## 0.4.6 文档与演示交付复检 · 2026-10-28

- GitHub 仓库实际更名为 `leechyi325/Relquay`，本地 origin、首页徽章、安装、贡献和反馈链接同步更新；本轮仅提交本地代码，没有推送或生产部署。
- README 加入 GitHub 原生视频附件；官方 Markdown 渲染生成原生 video 控件，已核对。附件尚未被公开 README 引用，匿名访问当前返回 404；本次不推送，公开播放须在 README 推送后复查，保留仓库内 MP4 直接入口与动图作为回退。
- 最终 MP4、轻量 GIF、校验值和素材说明整理到 `docs/media/`。仅收录无署名产品演示，不包含制作工程、历史版本、原始素材或渲染工具。
- 类型检查、46 项行为测试、网页构建通过；51 个浏览器截图状态通过。新增旧版 Codex 服务商编号/凭据保留回归，新的自定义配置示例使用 `relquay_custom`。
- Android 0.4.6/code13 重新构建并通过既有签名验证。该次 APK SHA-256 为 `a41e254a4e857688204d0bdcaadd1e16443d765ea93a44dc2eb4e404367673c2`；覆盖升级与 Keystore 保留证据见下方 2026-10-27 记录，本轮没有重复手机验收。
- 网页和 APK 不包含 README 演示视频；服务端源码包包含文档副本。未调用真实模型，未将演示数据视为性能测试。

## 0.4.6 改名验证 · 2026-10-27

产品名现为 **Relquay · 云渡**，原名 RoamDeck · 随行台。本轮是本地源码与构建交付；生产部署仍保留原状；2026-10-28 GitHub 仓库更名为 `leechyi325/Relquay`。

- TypeScript、45 项既有行为测试、Vite 构建通过；51 个浏览器截图状态无页面异常或横向溢出。另重新截取并检查三张公开演示界面，全部使用虚构数据。
- Android 0.4.6 / versionCode 13 构建与签名校验通过。在专用 Android 16 ARM64 模拟器从 0.4.5/code12 覆盖升级，原服务器配置、提醒选项保留；升级前写入的虚构凭据仍能通过原 Keystore 解密。页面标题与系统测试通知显示新名称。
- Android 包名、原签名、浏览器存储键、Keystore alias、通知频道/标识和原生链接保持兼容。不要求清除数据或重新添加服务器。
- `server:package` 生成 `relquay-server-0.4.6.tar.gz` 与校验文件，包含新网页/源码/文档；依赖、账号、状态、APK 和视频项目不入包。
- 本轮没有在 Oracle 上重新安装或部署产品，没有调用模型，也没有真实手机验收。下面的 0.4.5 ARM/生产记录保留为历史证据。

## 0.4.5 验证基线 · 2026-10-27

对应源码提交 `f544cf8`，Android versionName 0.4.5 / versionCode 12。下表是该版本发布时已完成的验证记录；本轮文档整理没有重新运行产品测试或部署。

| 层次 | 已验证内容 | 范围 |
| --- | --- | --- |
| 本地 Node 26 | 42 项行为测试、TypeScript、Vite 构建通过 | 协议、文件、队列、用量、配置等；不调用模型 |
| Oracle Ubuntu ARM64 / Node 24 | 同样 42 项测试、类型检查与构建通过 | 实际目标架构 |
| 浏览器 | 51 个截图状态，无页面异常/横向溢出；已检查截图 | 临时 fixture；配置引导/遮蔽/源码、折叠与懒加载、会话统计/筛选/搜索、未知/零与不同统计口径 |
| Android 16 ARM64 模拟器 | 同签名升级保留登录；实际输入法下配置编辑、长草稿和明确保存通过；用量默认折叠和会话切换通过 | 该 WebView 的配置与用量接口被拦截为测试数据；未读写生产 AI 配置 |
| 输入法回归 | 0.4.4 光标对齐时未遮挡，向上滚动 100px 后出现 42.54 CSS px 遮挡；0.4.5 引导/源码/滚动后均为 0 | 测量实际软键盘和按钮/编辑区域矩形，最终操作栏为 static |
| 原生 Codex 配置 | 临时配置 home 中生成的自定义 TOML 可由 ARM Codex 0.164.0 `features list` 加载，之后清理 | 证明语法与原生加载兼容，不证明连接和模型权限 |
| 实际服务 | 公开 HTTPS 健康版本 0.4.5，未登录用量接口 401；会话列表与详情的 canonical 快照一致 | 只检查元数据，不输出用户正文 |
| APK | 4,520,767 字节，完整公网下载与本机/服务器摘要一致；签名与 0.4.4 一致 | SHA-256 见下方；debug 构建，不是商店发布 |

```text
3b9917b9d8d9a6fdb17a18096be32edbfff1abb1b0bf7eae9460e838350f6dad
```

验收产物保存在被 Git 忽略的 `artifacts/` / `.runtime/`，不随仓库分发。相关记录名为 `revision12-public-report.json`、`config-usage-native-report.json`、`config-usage-native-baseline-report.json`；报告、APK 和日志由实例维护者保管。模拟器测试恢复原键盘偏好、清理专用测试文件并停止模拟器。

## 基础质量门

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run test:ui
```

目前无独立 lint 脚本，使用严格 TypeScript 与行为测试。GitHub [CI](../.github/workflows/ci.yml) 在 Node 24 执行依赖安装、类型、测试和构建，**不包括浏览器、Android 或远程部署检查**。

`test:ui` 启动独立 fixture，默认需要本机 Chrome；其他位置用 `STUDIO_CHROME` 指定。UI 改动必须检查截图，不只统计返回码。Android 改动另需 APK 构建、签名检查和原生运行，真实手机与模拟器分别报告。

仅修改文档时检查相对链接/锚点、命令与源码一致性、版本和 `git diff --check`；不为文档改动重新构建或部署产品。

## 专项脚本

这些脚本不是全都由 `npm test` 自动执行。运行前阅读脚本、准备独立测试目录和模拟器，确认目标环境与清理逻辑；远程/原生脚本可能创建测试会话、任务或更改专用模拟器设置，不能盲目对用户现有会话操作。

| 脚本 | 用途与注意事项 |
| --- | --- |
| [check-ui.mjs](../scripts/check-ui.mjs) | 浏览器 fixture、截图和交互断言 |
| [check-extension-cli.mjs](../scripts/check-extension-cli.mjs) | 原生 CLI 扩展兼容性；临时配置 home 与空测试插件，执行方式 `node --import tsx scripts/check-extension-cli.mjs` |
| [check-terminal-negotiation.mjs](../scripts/check-terminal-negotiation.mjs) | 真实 ARM 延迟设备响应、旧客户端 init、shell PID/变量保留；需要 `STUDIO_SSH_TARGET=USER@HOST` |
| [check-terminal-replay.mjs](../scripts/check-terminal-replay.mjs) | 终端协商回归兼容入口，转到上项 |
| [check-terminal-native.mjs](../scripts/check-terminal-native.mjs) | 专用 Android 模拟器的终端复制、留白、触屏横移、列宽/旋转/全屏、菜单和重连；需远程目标 |
| [check-chat-native.mjs](../scripts/check-chat-native.mjs) | 两代理临时会话、重命名、键盘、返回和缺失目录恢复；不执行推理 |
| [check-chat-render-native.mjs](../scripts/check-chat-render-native.mjs) | 临时会话与拦截消息的 Markdown、思考折叠、历史；不当作模型输出验收 |
| [check-notifications-native.mjs](../scripts/check-notifications-native.mjs) | 实际后台测试任务、系统通知和点击导航、暂停与去重 |
| [check-notification-health-native.mjs](../scripts/check-notification-health-native.mjs) | 独立频道诊断/测试、重开恢复和首次同步窗口；仅专用模拟器 |
| [check-config-usage-native.mjs](../scripts/check-config-usage-native.mjs) | Android 实际 IME、配置 fixture 保存与用量选择；固定专用 `emulator-5554`，无生产配置写入 |
| [check-usage-remote.mjs](../scripts/check-usage-remote.mjs) | 实际 ARM 用量与失败提醒检查 |

例如，终端协商必须覆盖迟到 0 / 1800 / 5000ms 的响应，并验证手机不再收到该查询、没有可见污染、原 shell PID/变量保留。只测立即响应或重复连接不足以覆盖慢网问题。不要捕获用户已有窗格、清空历史或删除看起来相同的字面量。

## 历史验证与本次未覆盖

0.4.4 已在专用 Android 模拟器验证真实后台任务完成、冷启动通知跳转、频道关闭诊断及重开恢复；这不是 0.4.5 新做的完整通知验收。旧版测试数量/截图数量不能替代当前版本基线。

当前仍需用户在个人 Android 手机/平板复核输入法、显示、后台省电限制和真实工作流。没有把 fixture、模拟器、App Server 握手或原生配置加载当成完整模型推理；实际 Codex / Claude 回复、完整工具操作和真实批准链路须在账号本人授权后完成。显示的思考限于代理返回内容。

尚无独立 Git 图形界面、项目级扩展覆盖管理、FCM/Telegram 或浏览器后台推送。Git 和不支持的高级交互可通过终端完成。手动 DNS-01 证书不自动续签；安装脚本也不是通用安装器，详见部署文档。

## 服务端打包配套验证 · 2026-10-27

服务端轻量包使用 Git 已跟踪文件白名单和新生成的独立 Vite 输出，不复制运行目录、node_modules、AGENTS、用户数据或 dist/downloads。初始化账号 helper 支持新服务器目录和回环地址，保留旧路径兼容；回归覆盖凭据不打印、权限600、重复执行与拒绝覆盖。

该配套不改变0.4.5 Android UI或现有生产部署；新的打包/安装检查与上面的0.4.5发布基线分别记录。

配套检查结果：本地 Node26 类型检查与45项测试通过（原42项 + 3项初始化回归），独立 Vite 构建成功。Oracle ARM64 / Node24.22.1 在一次性HOME和回环13301/13380按README解压、全新安装两组锁定依赖、启动实际CloudCLI、首次/再次初始化账号、网关健康、未授权401、登录/文件与预构建网页检查通过；Codex0.164.0和Claude2.1.310版本/登录帮助可执行。无模型推理、AI账号登录或生产服务更新。测试进程和临时账号数据在验收后清理。

首个macOS包在GNU tar解压时出现扩展属性警告，打包现已关闭xattrs和Apple复制元数据；最终包另行检查GNU tar解压、清单和摘要。新服务的HTTPS/DNS/systemd仍由部署者配置，不将回环启动验收称为全新公网部署。
