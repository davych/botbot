# botbot

BotBot 是一个多用户聊天工作区。登录后，可以选择 Bot 继续私聊、新建对话，或进入频道和成员一起讨论。通过 `@Bot` 发起回复，在标题栏打开当前 Bot 的内容。管理员管理账号、模型、系统 Bot、平台 Skills 和私有对象存储。

![桌面频道与并排回复线程，自己的消息位于右侧](docs/screenshots/rainbow-chat/channel-thread-desktop.png)

<img src="docs/screenshots/rainbow-chat/thread-mobile-390.png" width="390" alt="390 像素触屏视口中的全屏回复线程">

截图来自固定 LAN，使用合成账号和频道。默认彩虹主题贯穿导航、选中项、标题和发送操作。 [消息与线程验收](docs/rainbow-chat-qa.md) · [Bot 内容验收](docs/bot-content-qa.md)

## 从空环境启动

需要 Node.js 24、pnpm、Docker Compose、Chromium 和中文字体。已锁定 Node.js `24.23.0`、pnpm `12.25.1`、PostgreSQL `16.16` 与 MinIO `RELEASE.2025-09-07T16-13-09Z`。Linux 容器提供 PostgreSQL 和 MinIO，Web 与 Worker 分别运行在 Node.js 进程中。浏览器依赖可以由 Playwright 安装，也可以用 `CHROMIUM_PATH` 指向系统 Chromium。本机使用 Noto Sans CJK。

在检出的项目目录执行：

```sh
node --version
pnpm --version
pnpm install --frozen-lockfile
cp .env.example .env
chmod 600 .env
pnpm exec playwright install chromium
```

本机没有 pnpm 时，可以用 `npm exec --yes --package=node@24.23.0 --package=pnpm@12.25.1 -- pnpm <命令>`运行下文的 pnpm 命令。Linux 首次安装浏览器系统依赖时可使用 `pnpm exec playwright install --with-deps chromium`。

在 `.env` 填写以下字段。使用 `openssl rand -hex 48` 和 `openssl rand -base64 32` 分别生成会话签名和加密密钥。备份恢复需要同一份加密密钥。

| 配置 | 本地运行值和用途 |
| --- | --- |
| `DATABASE_URL` | 示例文件已配置到本项目的 PostgreSQL 端口 `56432` |
| `BETTER_AUTH_URL` | 浏览器使用的外部地址，例如 `http://localhost:5300` |
| `BOTBOT_WEB_URL` | Worker 能访问的 Web 地址，本机与上项相同 |
| `BETTER_AUTH_SECRET` | Better Auth 会话签名随机值 |
| `BOTBOT_ENCRYPTION_KEY` | 32 字节的 Base64 随机值，保护 Provider、存储和 MCP 凭据 |
| `BOTBOT_ADMIN_EMAIL` 和 `BOTBOT_ADMIN_PASSWORD` | 初始化管理员使用的账号，密码至少 12 字符 |
| `MINIO_ROOT_USER` 和 `MINIO_ROOT_PASSWORD` | 本地 MinIO 初始化凭据。部署时为应用配置专用桶的服务账号 |
| `MINIO_ENDPOINT`、`MINIO_REGION` 和 `MINIO_BUCKET` | 本地 API 地址 `http://127.0.0.1:59000`、区域 `us-east-1` 和私有桶名 |
| `BOTBOT_ALLOW_INSECURE_STORAGE` | 本地 HTTP MinIO 使用 `true`，HTTPS 环境使用 `false` |
| `BOTBOT_DEMO` | 走完整演示流程时设为 `true`，接入真实模型的环境可设为 `false` |
| `BOTBOT_MCP_ALLOWED_ORIGINS` | 可留空。接入远程 MCP 时以逗号分隔列出获准的 HTTPS 源 |
| `BOTBOT_RTC_ICE_SERVERS` | WebRTC 的 ICE 服务器 JSON 数组，默认 `[]`。跨网络验收可通过部署环境配置 STUN 或 TURN |

启动 PostgreSQL 与 MinIO。旧 MinIO 镜像源在当前主机无法匿名拉取，本机验证使用同一标签的官方源码构建镜像。Linux x86-64 下的构建脚本会校验源档案和 Go 工具链，需有 `curl`、`tar` 与 Docker。

```sh
pnpm minio:build
MINIO_IMAGE=botbot-minio:RELEASE.2025-09-07T16-13-09Z docker compose -p botbot-mvp up -d --wait
curl --fail --retry 15 --retry-all-errors http://127.0.0.1:59000/minio/health/ready
pnpm migrate
pnpm init-minio
pnpm init-admin
```

使用 `.env` 中的同一端口分别启动两个进程：

```sh
# 终端 1
pnpm build
pnpm start --hostname 127.0.0.1 --port 5300

# 终端 2
pnpm worker
```

开发时可在终端 1 用 `pnpm dev --hostname 127.0.0.1 --port 5300`。打开 `http://localhost:5300`。构建产物启动、数据库迁移和管理员初始化可以独立执行。

## 使用容器运行发布构建

需要 Docker Engine 和 Compose，及可用的 PostgreSQL、MinIO 镜像。沿用上文的 `.env` 模板和随机密钥生成步骤。为容器设置 `BETTER_AUTH_URL=http://localhost:5377`，其余数据库、Worker 和 MinIO 的内部连接由 Compose 提供。以下命令使用独立的项目和端口，可与宿主机开发方式共存。若默认 MinIO 镜像无法拉取，按上文构建同版本镜像并设置 `MINIO_IMAGE`。

```sh
export BOTBOT_WEB_PORT=5377 BOTBOT_POSTGRES_PORT=57432
export BOTBOT_MINIO_PORT=57900 BOTBOT_MINIO_CONSOLE_PORT=57901
export BOTBOT_RELEASE_TAG=release-1
compose_release() {
  docker compose -p botbot-release -f compose.yaml -f compose.release.yaml "$@"
}

compose_release build web worker bootstrap
compose_release up -d --wait postgres minio
curl --fail --retry 15 --retry-all-errors http://127.0.0.1:57900/minio/health/ready
compose_release run --rm bootstrap
compose_release run --rm bootstrap scripts/init-minio.ts
compose_release run --rm bootstrap scripts/init-admin.ts
compose_release up -d --wait --no-build web worker
```

打开 `http://localhost:5377`。在平台管理中设置 MinIO API 地址 `http://minio:9000`，这是容器网络的服务地址。浏览器通过 Web 鉴权代理预览素材。仅本地 HTTP 演示使用 `BOTBOT_ALLOW_INSECURE_STORAGE=true`。连接已有 PostgreSQL 时通过 `BOTBOT_CONTAINER_DATABASE_URL` 提供应用容器可访问的地址。

也可独立构建 `docker build --target web -t botbot-web:release-1 .` 或 `docker build --target worker -t botbot-worker:release-1 .`。两个目标均以非 root 用户运行。Worker 自带锁定版本 Playwright 对应的 Chromium 和 Noto CJK 字体。一次性 `ops` 目标提供匹配 PostgreSQL 主版本的工具，负责迁移、初始化和联合备份。构建上下文排除 `.env*`、私钥和常见凭据文件，环境变量在运行时传入。 [Docker 多阶段构建](https://docs.docker.com/build/building/multi-stage/) · [Playwright 容器文档](https://playwright.dev/docs/docker)

更新前保留已验证的旧镜像标签和一次联合备份。为新版本构建新的 `BOTBOT_RELEASE_TAG`，停止 Worker，让正在执行的任务进入可恢复状态。若有迁移，执行一次 `compose_release run --rm bootstrap`，再执行 `compose_release up -d --wait --no-build web worker`。数据库兼容新旧镜像时，用旧标签重启两个服务即可回滚。对于不兼容迁移，先停 Web 与 Worker，保留迁移前备份。需要回滚时，在独立库与桶恢复并验证备份，再用旧镜像及恢复库启动。

```sh
compose_release stop worker
BOTBOT_RELEASE_TAG=release-1 compose_release up -d --wait --no-build web worker
```

## 本机 LiteLLM、Codex CLI 与 MinIO

这套环境使用 Compose 项目 `botbot-codex-local`。Web 和单个 Worker 通过 Docker 内网访问 LiteLLM 和同一个私有 MinIO 桶。LiteLLM 调用宿主机上的桥接服务，由当前用户的 ChatGPT 登录执行 `codex exec`。原开发和发布实例可以同时运行。

需要 Linux x86-64、Docker Compose、systemd 用户管理器、Node.js 24、`curl`、`openssl` 和已登录 ChatGPT 的 Codex CLI。桥接启动参数已用 Codex CLI `0.173.0` 验证。LiteLLM 镜像固定为 `1.111.1` 及其摘要，初始化 MinIO 使用带 SHA-256 校验的 MinIO Client `RELEASE.2025-08-13T08-35-41Z`。 [LiteLLM 版本](https://github.com/BerriAI/litellm/releases/tag/v1.111.1) · [OpenAI 兼容端点配置](https://docs.litellm.ai/docs/providers/openai_compatible) · [MinIO Client 版本](https://github.com/minio/mc/releases/tag/RELEASE.2025-08-13T08-35-41Z)

可以用 `BOTBOT_CODEX_NODE_BIN` 指定宿主机 Node.js 24 的绝对路径。

```sh
codex login status
docker image inspect botbot-minio:RELEASE.2025-09-07T16-13-09Z >/dev/null 2>&1 || pnpm minio:build
bash scripts/codex-local.sh up
bash scripts/codex-local.sh status
```

首次启动生成仅当前用户可读写的 `.env.codex-local`。在本机打开该文件查看 `BOTBOT_ADMIN_EMAIL` 和 `BOTBOT_ADMIN_PASSWORD`，用它们登录 Web。LiteLLM REST 客户端使用同一文件中的 `LITELLM_MASTER_KEY` 作为 Bearer 凭据。MinIO 控制台使用 `MINIO_ROOT_USER` 和 `MINIO_ROOT_PASSWORD`。应用通过平台配置保存加密后的 MinIO 专用凭据，权限覆盖桶内 `botbot/` 前缀的对象读、写和删除。原有 `.env` 用于原开发环境。

| 服务 | 地址 |
| --- | --- |
| botbot Web | `http://127.0.0.1:5387` |
| LiteLLM REST | `http://127.0.0.1:4400/v1`，模型 ID 为 `codex-local` |
| MinIO API 与控制台 | `http://127.0.0.1:58900` 和 `http://127.0.0.1:58901`，私有桶为 `botbot-codex-local` |
| PostgreSQL | `127.0.0.1:58432` |

在 botbot 中选择已初始化的 **Codex Local** 私有 Bot，开始私聊并提出普通问题。再要求生成一份可下载的 Markdown 活动通知，从会话标题的「查看内容」打开文件并下载。这个部署为 OpenAI 兼容连接授权了内网地址 `http://litellm:4000/v1`，Web 和 Worker 以 `http://minio:9000` 访问默认存储。

宿主机桥接只监听用户运行目录中的私有 Unix socket。Docker 内网中的转发容器通过只读挂载连接此 socket，桥接用独立 Bearer 凭据认证。每次请求以 stdin 将聊天与应用函数声明交给只读、禁审批的临时 Codex 会话。CLI 禁用 shell、Web 搜索、插件、MCP 等本机工具，产物等应用函数由 botbot Worker 执行。Codex CLI 的 JSONL 在消息完成时给出正文，桥接在等候期间维持 SSE 连接，并在结果就绪时发送正文或函数调用及结束事件。

```sh
curl --fail http://127.0.0.1:58900/minio/health/ready
bash scripts/codex-local.sh check
journalctl --user -u botbot-codex-bridge -n 20 --no-pager
```

`check` 验证 LiteLLM 鉴权、`/v1/models`、普通和 SSE 聊天、管理员登录、MinIO 读写探测，并创建一段真实 botbot 会话及一份 Markdown 产物，核对同版本预览和下载。桥接日志中的请求 ID、子进程 PID 和完成状态可用于对照请求。

```sh
bash scripts/codex-local.sh stop
```

Compose 服务和 systemd 用户桥接在启动终端退出后继续运行。停止命令保留 PostgreSQL 和 MinIO 的命名卷以及本地密钥。重新运行 `up` 即可恢复服务。

### 局域网 Web 入口

在已有本机测试环境的 `.env.codex-local` 中设置 `BOTBOT_CODEX_LAN_IP=192.168.2.128`。当前主机的 `enp3s0` 使用 `192.168.2.0/24`，已有入站规则允许该网段访问这个地址的 TCP 3000。启动前确认该地址仍在网卡上，且端口可用。

```sh
bash scripts/codex-local.sh lan-up
systemctl --user is-active botbot-codex-lan
curl --fail --output /dev/null http://192.168.2.128:3000/
```

从同一局域网打开 `http://192.168.2.128:3000`，使用本机测试环境初始化的账号登录。宿主机用户服务只监听该局域网 IP 的 TCP 3000，按 TCP 对端地址限制来源到同一个 `/24`，并转发到 Docker Web 的 `http://127.0.0.1:5387`。两个 Web 地址都可以登录，各自使用当前主机范围内的 HTTP 会话 Cookie。

```sh
bash scripts/codex-local.sh lan-stop
```

`lan-stop` 关闭局域网代理，环回 Web 仍可用。完整的 `up` 根据 `BOTBOT_CODEX_LAN_IP` 决定是否启动代理，`stop` 会同时关闭代理。若 DHCP 更换地址，先停止代理，在 `.env.codex-local` 填入新地址并确认现有入站规则仍覆盖目标 IP，再运行 `lan-up` 并通过新 URL 登录。

## 管理员配置

用管理员账号登录，在工作区侧栏的 **账号和设置 → 平台管理** 打开后台。左侧导航一次切换一个模块。手机上用顶部按钮打开导航，点资源行进入全宽配置面板。

![平台管理的 Provider 列表及会话模型网关的详情面板](docs/screenshots/admin-platform/provider-panel-desktop.png)

1. 在 **Provider 与模型**（`/admin#providers`）添加连接。OpenAI 兼容服务的 **API Base URL** 填到 HTTPS API 前缀，例如 `https://gateway.example.com/v1`。留空使用所选接口的官方地址。内网地址由部署授权，更换已配置地址时要重新填写 API Key。保存后点开该 Provider，添加或编辑模型并使用 **探测模型** 验证已保存的文本流配置。DeepSeek 可用 `deepseek-flash` 或 `deepseek-v4-pro` 预设。启用连接并勾选 **开放给用户**、**文本** 和 **流式**，模型即可出现在聊天选择器中。产物和 MCP 等工具需要模型支持并开启 **工具调用**。 [DeepSeek 官方 API 文档](https://api-docs.deepseek.com/)
2. 在 **对象存储**（`/admin#storage`）添加 MinIO。宿主机使用 `http://127.0.0.1:59000`，容器使用 `http://minio:9000`。填写区域、私有桶名和凭据，勾选路径式寻址及默认写入。保存后点开该存储，**测试读写** 分别显示 put、get、head、hash 和 delete 的结果。腾讯云 COS 使用对应区域和含 APPID 的完整桶名，默认按虚拟主机方式寻址。
3. 在 **账号与能力**（`/admin#accounts`）点开账号查看角色、访问范围和当前权限。停用普通账号会结束其会话。要发布系统 Bot，从 **管理系统 Bot** 进入 **我的 Bot**，保存时勾选 **启用** 和 **发布到系统 Bot 目录**。普通账号可从系统目录开始私聊或将开放 Bot 加入自己管理的频道。
4. 在 **平台 Skills**（`/admin#skills`）创建或编辑指令。开启 **公开给所有用户** 后，普通用户可以在配置 Bot 时选用该 Skill。
5. 在 **系统 MCP**（`/admin#connections`）添加连接。选用 GitHub、Linear 预设，或填写获准的自定义 Streamable HTTP 地址和认证。**保存并发现** 会读取工具列表。点开连接可重新检测、断开或测试已授权的只读工具。其他工具执行前需要批准。

<img src="docs/screenshots/admin-platform/mcp-edit-390.png" width="390" alt="390 像素触屏视口中的 MCP 认证配置，已保存的 API Key 保持遮蔽">

截图来自隔离实例中的合成账号和连接。 [后台浏览器验收与截图](docs/admin-platform-qa.md)

演示环境可跳过添加 Provider 和模型，用 **确定性演示模型** 创建 Bot。生成和打开幻灯片仍需要配置真实运行的本地 MinIO。切换默认存储后，新版本写入新位置，旧版本继续读取自己的位置引用。

## 对话和 Bot 内容

1. 登录后从侧栏选 Bot。已有对话时会继续最近一段，也可以展开该 Bot 的对话并切换。用 Bot 名旁的 **新建对话** 开始，第一条消息发送后会话才写入历史。在窄屏选择 Bot 或频道后进入会话，用左上角返回或浏览器返回回到列表。
2. 用 Bots 栏旁的加号创建私有 Bot。填写名称、模型和 Soul，可按需绑定工具与 Skill。在账号菜单的 **我的 Bot** 更新配置。对话中可以用 Composer 中的模型菜单切换已经开放的模型。
3. 用频道栏旁的加号建频道。创建者从会话标题的 **频道设置** 添加 Bot、邀请成员及管理权限。被邀请的账号从 **频道邀请** 接受。自己发的消息和头像靠右，成员与 Bot 的消息和头像靠左。频道中可以直接聊天，或输入 `@` 并从列表选择要回复的 Bot。
4. 在频道消息上悬停，或用 Tab 聚焦 **在回复线程中回复**。触屏上可直接点该按钮。已有回复时，点头像旁的 **N 条回复** 打开原消息和跟帖。用线程输入框发送跟帖，频道输入框继续保留原草稿。在线程中也可输入 `@` 选择 Bot。
5. 桌面可拖动中间的分隔线。聚焦分隔线后，左箭头加宽回复栏，右箭头缩窄，Shift 加快调整，Home 和 End 跳到最窄与当前可用的最宽。窄屏打开全屏线程，用左上角返回频道。
6. 可以请 Bot 生成文件，例如「整理一份题为周六读书会通知的 Markdown，写明下午三点在社区阅览室集合」。Bot 的文件卡片可直接打开对应版本。生成时可使用 **停止生成**。需要工具确认时，请发起者选择 **批准执行** 或 **拒绝**。
7. 从会话或回复标题打开 **查看内容**。私聊直接显示当前 Bot，多 Bot 频道会使用草稿中唯一的有效提及、当前回复的 Bot，或让你明确选择。用 **MEMORY.md** 看当前场景的交付记录，用 **SOUL.md** 看 Bot 当前的人格配置和场景说明。随后列出这个 Bot 在当前场景的文件。
8. 选择文件读取资料，切换历史版本，或下载 Markdown、CSV 和 PowerPoint。**引用预览版本** 会把当前版本放入 Composer，可在同一 Bot 的上下文发送修订要求。宽屏同时保留对话和内容，窄屏使用全屏预览。**返回会话** 和浏览器返回保留草稿。

私聊内容按登录账号、Bot 和具体对话隔离。频道文件按 Bot 和频道共享给有效成员，频道创建者与普通成员分别查看由对应角色发起的交付记录。已绑定 Bot 的配置提供共同的基础人格，服务端根据频道角色追加实际使用的场景说明。旧个人偏好数据保存在数据库，聊天运行时使用本次对话的历史和本场景的文件记录。

## 进程与数据

```mermaid
flowchart LR
    UI["浏览器 · assistant-ui"] <-->|"AG-UI 与持久 SSE"| Web["Next.js · Better Auth"]
    Web <-->|"授权、消息、状态和事件"| DB[("PostgreSQL")]
    DB <-->|"事务内入队 · pg-boss"| Worker["Node.js Worker"]
    Worker --> Models["OpenAI 兼容 / DeepSeek"]
    Worker --> MCP["白名单内的远程 MCP"]
    Worker --> Chromium["Chromium 版面检查"]
    Chromium --> Web
    Worker --> Objects[("私有 MinIO / COS")]
    Web -->|"鉴权预览和下载"| Objects
```

Web 在同一 PostgreSQL 事务中提交消息、任务和 pg-boss 作业。Worker 使用心跳和 fencing token，持久化模型检查点、工具账本和 AG-UI 事件。频道浏览器经服务端鉴权和信令协商 WebRTC DataChannel，用户消息由数据库排序并签名。业务事件订阅补齐离线或无法建立 DataChannel 的会话。频道主消息可关联一个回复线程，Bot 的 AG-UI 运行与后续回复都保存在该线程。新文件写入私有对象存储中该 Bot 的会话或频道路径。发布来源、任务执行和版本保存在 PostgreSQL。应用先检查登录身份、会话权限和 Bot 对应关系，再取对象并校验 hash。

## 复现测试与恢复演练

在已初始化的本地演示环境运行：

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
BOTBOT_TEST_URL=http://localhost:5300 BOTBOT_CONTENT_FORMAT_FIXTURE=1 \
  pnpm test:e2e tests/e2e/bot-content.spec.ts
```

消息与线程的用例会新建两个合成账号和频道，验证收发、头像、拖动及 320 和 390 像素触屏视口。配置现有的受控模型后，另验收真实 Worker 的流式回复和文件预览。

```sh
BOTBOT_TEST_URL=http://192.168.2.128:3000 \
  BOTBOT_RAINBOW_STREAM_MODEL='BotBot AI 验收夹具 · 公开摘要与远程工具协议长名称测试模型' \
  pnpm test:e2e tests/e2e/rainbow-chat.spec.ts
```

固定 LAN 同一用例使用站内现有模型。该用例只创建合成账号、Bot、频道和文件，可用 `BOTBOT_CONTENT_EVIDENCE` 保存运行截图。

```sh
BOTBOT_TEST_URL=http://192.168.2.128:3000 BOTBOT_CONTENT_MODEL="Codex Local" \
  BOTBOT_CONTENT_EVIDENCE=/tmp/botbot-content-screenshots pnpm test:e2e tests/e2e/bot-content.spec.ts
```

工具批准、拒绝、取消和事件重放通过受控 HTTPS MCP 复测。历史批次的验收记录按当时的构建存档。 [当前验证矩阵](docs/bot-content-qa.md) · [HTTPS 夹具配置](docs/ai-lan-check.md)

负载场景需要单独用 `BOTBOT_TEST_MODEL_DELAY=900 pnpm worker` 启动 Worker，然后运行：

```sh
BOTBOT_TEST_LOAD=true pnpm test:e2e tests/e2e/load.spec.ts
```

Worker 故障演练由测试启动自己管理的 Worker。先结束常规 Worker，保持 Web 和对象存储运行，再执行：

```sh
BOTBOT_TEST_RECOVERY=true BOTBOT_TEST_UPLOAD_RECOVERY=true pnpm exec vitest run tests/recovery.test.ts
```

### PostgreSQL 与 MinIO 联合备份

一次备份将数据库 dump、对象内容和 SHA-256 清单写入同一新目录。dump 与产物、素材、存储配置及凭据引用使用 PostgreSQL 同一个导出快照。备份期间仍可写入新产物和切换默认写入配置。应用内过期对象清理会跳过当次执行，存储凭据轮换返回 409。若清理或轮换已经开始，备份会提示重试。源桶需保留已引用对象和读取权限，避免独立的生命周期规则删除或覆盖这些对象。 [PostgreSQL 快照导出](https://www.postgresql.org/docs/16/functions-admin.html#FUNCTIONS-SNAPSHOT-SYNCHRONIZATION) · [pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html)

未完成的目录不会发布 `manifest.json`，应排查后使用新目录重试。备份文件包含账户和会话数据，目录须按私有数据保管。将加密密钥另行备份。恢复使用空库与专用私有桶，在校验全部对象前保持目标 Web 和 Worker 离线。恢复中途失败时，保留原备份，在新的空目标库重试，并确认目标桶中残留对象的来源。

使用发布容器时，沿用上文的 `compose_release` 和环境变量。示例将同一 MinIO 实例上的恢复对象写入另一个私有桶，源库和源桶保留。目标 MinIO 仍使用数据库中记录的 API 地址和凭据。

```sh
install -d -m 700 backups
compose_release run --rm --no-deps --user "$(id -u):$(id -g)" \
  -v "$PWD/backups:/archives" bootstrap scripts/backup.ts backup /archives/local-release
compose_release exec -T postgres createdb -U botbot botbot_restore
MINIO_BUCKET=botbot-restore compose_release run --rm --no-deps bootstrap scripts/init-minio.ts
BOTBOT_CONTAINER_DATABASE_URL=postgres://botbot:botbot@postgres:5432/botbot_restore \
  compose_release run --rm --no-deps --user "$(id -u):$(id -g)" \
  -v "$PWD/backups:/archives:ro" -e BOTBOT_RESTORE_MINIO_BUCKET=botbot-restore \
  bootstrap scripts/backup.ts restore /archives/local-release
```

在隔离演练项目切换到恢复库，登录原账号并打开原预览及配图。

```sh
compose_release stop worker
BOTBOT_CONTAINER_DATABASE_URL=postgres://botbot:botbot@postgres:5432/botbot_restore \
  compose_release up -d --wait --no-build web worker
```

宿主机方式可用下面的命令。源库连接来自 `.env`，MinIO API 需能从宿主机访问。运行 `pnpm storage:clean` 可重试清理已超过保留期的未引用对象。

```sh
mkdir -p backups
BOTBOT_PG_TOOLS_CONTAINER=botbot-mvp-postgres-1 pnpm data backup backups/local-demo
docker compose -p botbot-mvp exec -T postgres createdb -U botbot botbot_restore
MINIO_BUCKET=botbot-restore pnpm init-minio
DATABASE_URL=postgres://botbot:botbot@127.0.0.1:56432/botbot_restore \
  BOTBOT_PG_TOOLS_CONTAINER=botbot-mvp-postgres-1 BOTBOT_RESTORE_MINIO_BUCKET=botbot-restore \
  pnpm data restore backups/local-demo
DATABASE_URL=postgres://botbot:botbot@127.0.0.1:56432/botbot_restore \
  BOTBOT_TEST_RESTORE=true pnpm exec vitest run tests/restore.test.ts
```

最后一条命令需要备份中有带图片的私人预览。也可以用恢复库的 `DATABASE_URL` 启动 Web，登录原账号并打开原预览。恢复需要原有加密密钥和目标私有桶的访问权限。使用系统的 `pg_dump` 和 `pg_restore` 时，与数据库保持主版本一致，并省略容器选项。

### 复现并发发布的一致性回归

在上文宿主机演示环境创建两个新数据库、两个专用私有桶。测试在快照导出后才提交第二个存储配置版本、第二张图片与第二版幻灯片，随后调用实际的 `pg_dump`。恢复后验证数据库、预览和素材均对应原版本。

```sh
docker compose -p botbot-mvp exec -T postgres createdb -U botbot botbot_snapshot_source
docker compose -p botbot-mvp exec -T postgres createdb -U botbot botbot_snapshot_target
MINIO_BUCKET=botbot-snapshot-source pnpm init-minio
MINIO_BUCKET=botbot-snapshot-target pnpm init-minio
export BOTBOT_SNAPSHOT_SOURCE=postgres://botbot:botbot@127.0.0.1:56432/botbot_snapshot_source
DATABASE_URL="$BOTBOT_SNAPSHOT_SOURCE" pnpm migrate
DATABASE_URL="$BOTBOT_SNAPSHOT_SOURCE" MINIO_BUCKET=botbot-snapshot-source \
  BOTBOT_BACKUP_TEST_RESTORE_URL=postgres://botbot:botbot@127.0.0.1:56432/botbot_snapshot_target \
  BOTBOT_RESTORE_MINIO_BUCKET=botbot-snapshot-target BOTBOT_PG_TOOLS_CONTAINER=botbot-mvp-postgres-1 \
  BOTBOT_TEST_BACKUP=true pnpm exec vitest run tests/backup.test.ts
```

逐项验收结果、部署环境差异和实测命令见 [实施与验收记录](docs/implementation.md)。方案参考官方的 [assistant-ui AG-UI](https://www.assistant-ui.com/docs/runtimes/ag-ui/overview)、[AG-UI SSE](https://docs.ag-ui.com/spec/1.0/basic/transports/http-sse)、[pg-boss 事务适配器](https://pgboss.io/api/adapters)、[Better Auth](https://better-auth.com/docs/integrations/next)、[AI SDK DeepSeek](https://ai-sdk.dev/providers/ai-sdk-providers/deepseek) 和 [COS 访问域名](https://www.tencentcloud.com/document/product/436/6224)。
