# 自托管部署与维护

适用版本：**0.4.19 / Android versionCode 26**。[返回首页](../README.md) · [使用指南](user-guide.md) · [验证记录](validation.md)

0.4.6 产品名改为 Relquay · 云渡。已有安装保留原目录、服务名、状态与环境变量值；无需重装服务器或清除 App 数据。新安装示例使用 `relquay` 目录，新构建 APK/服务端包使用同名前缀。GitHub 仓库现为 `leechyi325/Relquay`；已有本地 clone 可更新 origin，实例路径不随仓库名自动迁移。

## 部署拓扑与前提

当前部署路径经过 Ubuntu ARM64 + systemd 验证；服务器运行代理与任务，Android 打包可在另一台电脑完成。需要 Node.js ≥24、npm、tmux、构建工具、自己的域名和系统 CA 信任的 TLS 证书。上游版本由 [upstream/package.json](../upstream/package.json) 和锁文件固定：CloudCLI 1.37.8、Codex 0.164.0、Claude Code 2.1.323。模型选择里 `fable`/`opus` 等别名对应的具体型号（如 Fable 5.2）从实际使用的 Claude Code 中读取。

**Claude Code 自动更新。** 锁定版本的 Claude Code 只作兜底：`env.sh` 的 PATH 最前面是 `~/relquay/claude-bin`，里面只有一个 `claude` 软链接，指向 `~/relquay/claude-versions/<版本>/claude`。systemd 定时器 `relquay-claude-update.timer` 每周一 04:30（随机延后 30 分钟内）以 `ubuntu` 用户运行 `scripts/update-claude.ts`：

1. 查询 npm 上 `@anthropic-ai/claude-code` 的最新版本，与当前版本相同则结束。
2. 用 `npm pack` 下载当前平台的原生包（按注册表 integrity 校验）到独立目录，不动正在使用的版本，也不动终端里的原生安装 `~/.local/bin/claude`。
3. 验证：`--version` 号一致；再用**运行目录里 CloudCLI 实际使用的 Agent SDK**，以与 CloudCLI 相同的流式输入方式跑一轮 Haiku 对话（不保留会话），要求返回成功且初始化信息里有 `/compact`。
4. 通过才原子切换软链接，保留最近 3 个版本；新会话和模型名称自动用上新版本，CloudCLI 与网关都不需要重启，正在运行的会话不受影响。未通过则继续用原版本，删掉候选版本，并把原因记入 `state/claude-update.json` 的 `rejected`，之后不再重复尝试该版本（等 Claude Code 出下一个版本，或升级 CloudCLI 后用 `--force` 重试）。

快速命令面板依赖运行目录里的 `upstream/node_modules/@anthropic-ai/claude-agent-sdk`（随 CloudCLI 安装，`npm ci --prefix upstream` 已包含）和网关进程 PATH 上的 `claude`（`env.sh` 把 `claude-bin` 放在最前，即自动更新选定的版本）。两者读不到时面板只显示自定义命令，不影响对话。读取只启动一个短命进程，不消耗额度；Codex 的 Skill 清单走已常驻的 App Server，不需要额外配置。

手动检查：`sudo systemctl start relquay-claude-update.service`，日志用 `journalctl -u relquay-claude-update`，结果在 `state/claude-update.json`。验证测不到的问题（例如审批交互的细节变化）出现后，回退到上一版本：`source ~/relquay/env.sh && cd "$RELQUAY_APP" && ./node_modules/.bin/tsx scripts/update-claude.ts --rollback`，被回退的版本同样记入 `rejected`。`claude-bin/claude` 软链接缺失时自动回退到 `upstream` 锁定版本。

```text
手机 / 浏览器 → HTTPS :28443 → Caddy
                                → 网关 127.0.0.1:3080
                                → CloudCLI 127.0.0.1:3001
                                → 可选 FileBrowser 127.0.0.1:3081
网关 → 本机 Codex App Server / 文件 / 队列 / tmux
```

HTTP 28080 用于跳转；Caddy 管理接口默认回环 2019。OCI 安全列表/NSG 和主机防火墙需要分别放行实际选择的公网端口；3001、3080、3081、2019 不对公网开放。AI 账号由本人完成授权，首次工作台账号私下创建，不提供公共注册入口。

## 新服务器安装入口

[安装与首次连接](getting-started.md) 提供两条路线：Git 源码安装，或 `npm run server:package` 生成预构建网页 + 服务端源码的轻量 tar.gz。两者都在目标机安装锁定依赖，使用普通用户 home 下的独立程序/数据/账号目录；包不自带账号、node_modules、APK 或项目。

初始化脚本支持 `STUDIO_ACCESS_FILE`、`STUDIO_OWNER_USERNAME`、`STUDIO_ORIGIN` 与回环 `CLOUDCLI_URL`。未设置时保留旧实例的账号名和文件路径。首次初始化不覆盖既有凭据，注册请求前先写权限 600 文件，网络异常时保留以便核对；旧账号缺少原凭据时不会自动重置。

轻量包不是离线镜像、一键安装器或 systemd/TLS 自动化工具。源码构建需完整 Git checkout；从包运行服务不用 Git，但需 Node、npm、tmux 与联网安装依赖。包内保留源码供检查，测试/Android/CI 开发工作请使用完整仓库。

## 通用 systemd 用户服务

以下适用于安装指南中 `$HOME/relquay/app` 与 `$HOME/relquay/env.sh` 的新服务器路线，不改变现有 compileverse 服务。先确认两个前台进程已通过首次验证，退出它们再启动服务。

```bash
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/relquay/run-cloudcli.sh" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
source "$HOME/relquay/env.sh"
cd "$RELQUAY_APP"
export HOST=127.0.0.1 SERVER_PORT=3001 NODE_ENV=production
exec cloudcli
SH
cat > "$HOME/relquay/run-studio.sh" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
source "$HOME/relquay/env.sh"
cd "$RELQUAY_APP"
exec ./node_modules/.bin/tsx server/index.ts
SH
chmod 700 "$HOME/relquay/run-cloudcli.sh" "$HOME/relquay/run-studio.sh"
cat > "$HOME/.config/systemd/user/relquay-cloudcli.service" <<'UNIT'
[Unit]
Description=Relquay CloudCLI
[Service]
ExecStart=%h/relquay/run-cloudcli.sh
Restart=on-failure
RestartSec=5
UMask=0077
[Install]
WantedBy=default.target
UNIT
cat > "$HOME/.config/systemd/user/relquay-studio.service" <<'UNIT'
[Unit]
Description=Relquay gateway
After=relquay-cloudcli.service
Wants=relquay-cloudcli.service
[Service]
ExecStart=%h/relquay/run-studio.sh
Restart=on-failure
RestartSec=5
UMask=0077
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now relquay-cloudcli relquay-studio
sudo loginctl enable-linger "$USER"
systemctl --user status relquay-cloudcli relquay-studio
```

`enable-linger` 让该用户的服务在退出 SSH 后及开机时由用户管理器维持；需要系统管理员权限。使用 `journalctl --user -u relquay-studio -n 80 --no-pager` 排查，不把输出中的用户数据公开。Node 应来自登录 shell 可用的稳定路径，更新 Node 后检查两个服务的 PATH。TLS 反代独立管理；FileBrowser 高级入口可选，未配置时基本文件管理照常使用。

## 新服务器的 HTTPS 反向代理

如已有 Caddy、Nginx 或其他代理，可复用。下面是已有 Caddy 上的站点片段，替换域名、证书路径，并让 Caddy 运行用户能读取证书：

```caddyfile
https://workspace.example.com:28443 {
  tls /path/to/fullchain.pem /path/to/privkey.pem
  request_body {
    max_size 520MB
  }
  reverse_proxy 127.0.0.1:3080
}
```

Caddy 的 [reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) 支持 WebSocket。使用独立配置验证 `caddy validate --config /path/to/Caddyfile --adapter caddyfile`，通过后合并/加载到自己的代理；不要直接替换其他业务站点。放行实际 HTTPS 端口，在 `STUDIO_ORIGIN` 中使用完全一致的 origin，然后从公网用正常 CA 验证健康接口。

若标准 80/443 可用且满足域名解析、可写持久数据等条件，可选择 Caddy [自动 HTTPS](https://caddyserver.com/docs/automatic-https)。上面显式加载证书的片段不代你签发或续签；非标准公网端口通常另配 DNS-01 并负责续签。不能将当前实例的手动 Spaceship TXT 验证等同于自动续签。

## 安装脚本的适用范围

**旧 `install-server.sh` / `publish-https.sh` 是既有实例的部署脚本，尚不是通用安装器。** 新服务器优先使用 安装指南的手动安装路线。 运行前阅读 [install-server.sh](../scripts/install-server.sh)、[bootstrap-owner.mjs](../scripts/bootstrap-owner.mjs)、[publish-https.sh](../scripts/publish-https.sh)，按目标机器调整并复核：

| 假设 | 当前实现 |
| --- | --- |
| 用户和目录 | systemd 用户与初始账号为 `ubuntu`，多个生成脚本和 HTTPS 路径写死 `/home/ubuntu/compileverse/` |
| 根目录变量 | 安装入口接受 `COMPILEVERSE_ROOT`，但它不会改写全部硬编码路径；仅设置该变量不足以迁移部署 |
| 环境 | 需要既有根目录中的 `env.sh` 和相应 runtime；生成的启动脚本会引用它们 |
| 下载架构 | HTTPS / FileBrowser 安装使用固定版本和摘要的 ARM64 二进制 |
| 账号 | 引导账号凭据保存在私有 `studio/access.json`；不是任意用户的通用注册器 |
| 防火墙 | HTTPS 脚本会增补配置端口，并移除历史 80/443 的指定 ACCEPT 规则；应先确认目标主机现有规则 |
| TLS | 找到 `state/tls/fullchain.pem` 和 `privkey.pem` 时使用它们；缺失时回退 Caddy 内部证书，Android 默认不会信任 |

脚本会写配置/服务并启停服务，不应用作常规升级命令。自托管时先完成用户、目录、运行环境、架构、证书和防火墙适配，在隔离机器验证，再安装；不要在其他业务主机上直接照搬执行。

既有部署保留服务名 `compileverse-studio`、`compileverse-cloudcli`、`compileverse-filebrowser`、`compileverse-https`，用于升级兼容。产品名称现为 Relquay · 云渡；既有安装保留原路径、服务名和数据。

## 网关运行环境

变量示例见 [.env.example](../.env.example)。网关不自动加载 dotenv，需由 shell、systemd 或启动脚本导出。下面是运行时变量；它们不保证自动替换安装脚本中的固定路径。

| 变量 | 作用与默认值 |
| --- | --- |
| `STUDIO_BASE` | 初始项目/输入/输出/日志父目录；回退旧 `COMPILEVERSE_ROOT`，再回退 `/home/ubuntu/compileverse` |
| `STUDIO_STATE` | 私有状态目录；默认应用目录 `.state`，生产建议独立设置 |
| `STUDIO_HOST` / `STUDIO_PORT` | 默认 `127.0.0.1` / `3080` |
| `STUDIO_ORIGIN` | 公网精确 origin；默认来自 `shared/config.json` |
| `CLOUDCLI_URL` | 默认 `http://127.0.0.1:3001` |
| `FILEBROWSER_URL` | 可选回环 FileBrowser 地址 |
| `STUDIO_ENV_FILE` | 可选后台任务 shell 环境文件 |
| `STUDIO_BROWSE_ROOTS` | 允许绑定的绝对目录，Linux 使用冒号分隔；默认运行用户 home 和 `STUDIO_BASE` |
| `STUDIO_CLIENT_ORIGINS` | 其他工作台网页的精确来源，逗号分隔，含协议/域名/端口 |

创建 `STUDIO_BASE` 下的 `project`、`inputs`、`outputs`、`logs`，确保运行用户有相应权限。模块修改后保存在状态文件中，升级应保留它。浏览器在 A 工作台连接 B 时由 B 允许 A 的网页来源；Android 固定应用来源已内置，无需通配 CORS。

部署源码只传工具仓库。保留实例 `shared/config.json`，不要用仓库里的 `workspace.example.com` 覆盖实际域名。首次安装需要分别安装应用与上游锁定依赖，将上游 CLI 加入服务 PATH，并私下建立 CloudCLI 所有者；网关启动不等于已配置上游或登录 AI。

## 升级既有实例

1. 核对当前提交、应用版本、服务用户、路径、证书、签名和状态位置。将源码/静态文件及私有状态备份到 Web 根目录之外，备份限制为所有者可读写；保留旧 APK。
2. 在独立 staging 目录安装锁定依赖、类型检查、测试并构建。前后端按同一版本发布；若修改原生或内置 UI，重新构建同签名 APK。
3. 检查后台队列中排队/运行/取消中的任务、CloudCLI 运行会话及网关 Codex processing。确认全部空闲再重启网关；不要为发布强行打断用户任务。
4. 分别发布服务源码和检查过的静态文件，保留私有状态、账号、TLS、实例配置及下载目录。复制时不要对整个运行目录执行 `--delete`；不要覆盖生产用户配置。
5. 重启需要更新的服务；纯静态更新无需重启网关，文档改动无需重启或构建 APK。验证 HTTPS、版本、未登录受保护接口的 401、登录后基本功能及 APK 摘要。

Vite 默认构建会清空 `dist`，其中若有发布的 `dist/downloads/` 会被一起删除。**不要在运行中的应用目录直接执行默认构建。** 在 staging 目录可使用独立输出：

```bash
npm ci
npm run typecheck
npm test
npm exec vite -- build --outDir .runtime/release-dist
```

此目录应先检查，再发布 `index.html` 和资源，保留运行目录的 downloads。不是完整通用部署命令；实际路径/服务按目标实例处理。依赖版本不随例行发布任意升级。

```bash
sudo systemctl status compileverse-studio compileverse-cloudcli compileverse-filebrowser compileverse-https
journalctl -u compileverse-studio -n 80 --no-pager
```

上述服务名针对现有部署。查看日志应避免将用户消息、命令、凭据或认证响应复制到公开问题中。

## 备份与回滚

至少备份私有 `state/`、用户项目数据、原生 AI 用户配置/授权目录、必要的 CloudCLI 状态、部署环境、TLS 和原 APK 签名材料。`state/` 包括登录、模块、任务日志、Codex 会话、通知、Token 快照、用量账本与单价（`token-ledger*`、`token-prices.json`；账本丢失后只能重建代理尚未清理的记录）、附件及 Claude 停用 MCP 暂存；配置/暂存文件也可能含密钥。`access.json` 权限为 600，不放进 Git、APK 或静态下载目录。

回滚源码和静态资源到匹配版本后，再在空闲窗口重启网关。状态兼容性单独检查，不把旧备份直接覆盖到含新任务/文件的状态目录。tmux 可以保留断线会话，不保证主机重启后进程存活；网关重启会将原运行任务标记中断。

停止新增 systemd 服务可停用工作台，保留工程和状态。不要以清空账号目录、删除 shell 历史或重建 Keystore 作为常规升级步骤。

## TLS 与 DNS-01 维护

公开入口使用浏览器和 Android 系统 CA 信任的证书；Android 不随仓库分发实例专用 CA 或私钥。仅改用不常见端口不会完成证书签发，也不会替代登录与 HTTPS。

既有实例通过 Spaceship 手动添加 DNS-01 TXT 记录完成签发，**当前不是自动续签**。续签时需读取 ACME 客户端给出的新挑战值，在域名 DNS 面板更新 `_acme-challenge` TXT，确认公开权威解析返回新值，再按客户端流程完成签发、安装完整链/私钥并重载 Caddy。旧 TXT 不代表下一次挑战已完成。若要自动续签，需另行验证 DNS API 集成与受限凭据管理。

现有路径为 `studio/state/tls/fullchain.pem` 与 `privkey.pem`。更新前保留可回退副本，校验域名、证书链、有效期及私钥权限，重载后从公网用正常 CA 验证。不要只检查磁盘文件或加 `-k` 便声称证书可用。到期时间与维护责任应保存在实例交付记录，并提前安排续签。

## Android 构建

需要 JDK 21、Android SDK 36、Gradle 8.14.3；脚本默认使用本机 Android Studio JDK 和 `.runtime/android-sdk`，可设置 `STUDIO_JAVA_HOME`、`STUDIO_ANDROID_SDK`，必要时用 `STUDIO_GRADLE` 指定 Gradle。

```bash
VITE_STUDIO_ORIGIN=https://workspace.example.com:28443 npm run android:build
```

脚本执行构建、Capacitor 同步和 `assembleDebug`，输出 `artifacts/relquay-<版本>-debug.apk`，并验证签名和 SHA-256。`VITE_STUDIO_ORIGIN` 仅设置新安装的初始入口，已保存的服务器优先。APK 和生成的 Android assets 不提交 Git。

0.4.19 使用 versionCode 26，包名继续为 `xyz.leechyi.compileverse`。升级需同包名同签名以保留 Keystore、服务器列表和提醒状态；备份签名材料并验证覆盖安装。当前交付是 debug APK，正式签名与商店发布另行配置。

**CI 签名。** GitHub Actions 构建（`v*` 标签或手动运行）从仓库 Secrets 读取固定密钥：`RELQUAY_KEYSTORE_B64`（密钥库文件的 base64，用 `base64 -w0` 生成，不要手工复制）和 `RELQUAY_KEYSTORE_PASSWORD`；密钥别名为 `relquay`，可用 `RELQUAY_KEY_ALIAS` 覆盖。`android/app/build.gradle` 仅在设置了环境变量 `RELQUAY_KEYSTORE` 时用它签 debug 包，否则回退到本机默认 debug 签名。密钥库不进 Git，需单独备份（当前保存在构建服务器 `~/.relquay-signing/`）；丢失后新包无法覆盖安装。0.4.7 之前的包用的是各次构建的临时签名，所以升级到 0.4.7 需先卸载一次。通知采用用户主动开启的 `specialUse` 前台服务，商店分发仍需按相应审核要求申报。

## 升级后的重点复核

- 0.4.19：只改网页界面，运行依赖与服务端接口不变；公式、Mermaid 与 HTML 解析库是开发依赖，只参与构建。装新 APK 后在手机上确认公式、图表、中文加粗，以及图片放大后按返回先关闭图片。Mermaid 图的部分配色使用较新的 CSS，建议 WebView/浏览器为 Chromium 119 以上。
- 0.4.18：先部署服务包再装 APK。在对话里换模型后圆环应随窗口变化；使用第三方供应商时重新“获取模型”或手动填写窗口，否则显示“窗口未知”。真机确认输入框紧贴手势条、弹出键盘时位置正常。
- 0.4.17：先部署服务包再装 APK。在“Codex 设置 → 供应商”切换后新开一轮对话，确认 Codex 读取了新的 config.toml（未在真机验证，不生效则需重启 Codex）；Claude Code 与 Codex 的供应商互不影响。
- 0.4.16：先部署服务包再装 APK。切一次 API 供应商，发一条消息确认走了新接口，再切回官方登录；模型面板需按“确定”才生效，重新打开对话应保持所选模型。
- 0.4.15：模型列表不再有内层滚动框（Opus、Opus Plan 可见）；文件页返回手势逐级回到上一层文件夹。只改网页界面，装新 APK 后在手机上确认。
- 0.4.14：修复 Android 15 起顶栏、对话标题栏与状态栏重叠（`env(safe-area-inset-top)`），只改网页界面；装新 APK 后在主页和对话页确认标题不压在状态栏下。
- 0.4.13：只改网页界面，服务端接口与 0.4.12 相同；样式依赖 CSS `@layer`，WebView/浏览器需 Chromium 99 以上。
- 0.4.12：网关新增 `/api/usage/stats`、`/api/usage/prices` 与 `/api/conversations/:id/context`，先升级服务器再装新 APK。首次启动会整理历史会话记录生成 `state/token-ledger.jsonl`（本机约 540MB 记录用时 3 秒）；上下文读取依赖运行目录里的 Agent SDK、PATH 上的 `claude`，以及 CloudCLI 数据库里的记录路径（`CLOUDCLI_DB`）。升级后确认用量页有数据、对话里的上下文百分比与点开后的明细一致。
- 0.4.11：快速命令面板读取 Claude Code 的命令清单依赖运行目录里的 Agent SDK 与 PATH 上的 `claude`，磁盘占用条读取工作区、主目录和状态目录所在分区；二者都只在网关（无需配置），APK 里的新界面需要安装新版 APK。升级后在设置面板确认出现磁盘条，在对话里打开快速命令确认能看到自己的 Skills。
- 前后端和 Android 版本匹配；0.4.10 的思考过程折叠、草稿、消息/表格复制、图片放大与复制范围限制同样随 APK 内的网页发布，历史缓存只在网关（无需配置，查不到会话文件时自动不缓存；可用 `CLOUDCLI_DB` 指定 CloudCLI 数据库路径）；0.4.9 的问答目录、手机缓存、排队消息、文件跳转与删除需要新版 APK（网页界面打包在 APK 内），服务端新增 `/ws/events` 推送频道和 `state/message-queue.json`（排队消息，所有者可读写），升级前确认没有需要保留的排队内容；0.4.8 新增对话快速命令（需新版 APK），Claude Code 改由 `relquay-claude-update.timer` 验证后更新（运行目录需有 `claude-bin`、`claude-versions` 并更新 `env.sh` 的 PATH）；0.4.7 新增定时刷新 Claude 额度（默认关闭，状态保存在 `state/quota-refresh.json`），0.4.6 新增按会话统计与配置字段引导，旧 UI 不会因服务端升级自动替换。
- 保留账号、模块、会话、Token 快照、通知游标和停用 MCP 暂存；旧会话没有用量快照时显示未知，不需要重建会话或重新授权全部账号。
- 0.4.2 的终端协商主要在网关修复，旧 0.4.1 客户端也受益，升级后重连；0.4.4 的原生频道诊断和通知恢复需要安装新版 APK。
- 新版配置保存栏随页面滚动；个人手机上复核输入法。布局验收使用临时 fixture，不向正式 AI 配置写测试密钥。
- 检查通知权限、独立任务提醒频道和最近同步状态；常驻通知不能代替完成提醒验证。

可重复运行的验收脚本及其操作边界见 [验证记录](validation.md)。
