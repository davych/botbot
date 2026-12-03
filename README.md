# botbot

botbot 是一个多用户 Web Agent 工作区。普通账号可以创建私有 Bot、绑定个人或平台 Skill、继续私聊或邀请同事进入频道。频道成员在主对话中 @Bot 后，从该消息打开回复线程。聊天支持切换已开放的模型，并预览或下载有权限查看的文档、表格和演示文稿。管理员独立管理模型连接、系统 Bot、平台 Skills 和私有对象存储。

**桌面并排预览**

![私聊和活动预算表并排显示，左边仍可继续发消息，右边可以选版本并下载 CSV](docs/screenshots/workspace-desktop.png)

**手机全屏预览**

<img src="docs/screenshots/workspace-mobile-preview.png" width="390" alt="手机端活动通知的正文与版本选择，顶部可返回会话或独立打开">

截图采集自本地生产构建，使用演示账号和确定性模型。管理页截图中的连接使用合成凭据。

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

在 botbot 中选择已初始化的 **Codex Local** 私有 Bot，开始私聊并提出普通问题。再要求生成一份可下载的 Markdown 活动通知，从聊天卡片打开预览和下载。这个部署为 OpenAI 兼容连接授权了内网地址 `http://litellm:4000/v1`，Web 和 Worker 以 `http://minio:9000` 访问默认存储。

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

![平台管理页的 Provider 连接、API Base URL、模型和探测结果](docs/screenshots/providers-admin.png)

Provider 部分的截图使用隔离演示环境里的合成连接和凭据。

1. 用管理员账号登录，从侧栏进入 **平台管理 → Provider 与模型**，也可以直接打开 `/admin#providers`。选择 **OpenAI / 兼容接口** 后，填写服务的 HTTPS **API Base URL** 和 API Key，例如 `https://gateway.example.com/v1`。基础地址填到 API 前缀。留空使用官方地址。部署明示的内网连接仍可使用，更换已配置地址时要重新填写 Key。
2. 使用 **DeepSeek** 类型时，默认地址是 `https://api.deepseek.com`。保存连接后添加模型，点 `deepseek-flash` 或 `deepseek-v4-pro` 可填入预设，也可以手动填写账户可调用的 API 模型 ID。勾选 **启用连接**、**开放给用户**、**文本** 和 **流式** 后，模型会出现在聊天选择器中。点已保存模型旁的 **探测模型** 验证文本流。产物和 MCP 等工具需要模型支持并开启 **工具调用**。 [DeepSeek 官方 API 文档](https://api-docs.deepseek.com/)
3. 在 **对象存储** 添加 MinIO。宿主机使用 `http://127.0.0.1:59000`，容器使用 `http://minio:9000`。填写区域、私有桶名和访问凭据，勾选路径式寻址及默认写入。**测试读写** 会分别显示 put、get、head、hash 和 delete。腾讯云 COS 使用对应区域和含 APPID 的完整桶名，默认按虚拟主机方式寻址。
4. 需要公开 Bot 时进入 **我的 Bot**，类型选 **系统 Bot**，保存时勾选 **启用** 和 **发布到系统 Bot 目录**。普通账号可从系统目录开始私聊或将开放 Bot 加入自己管理的频道。

演示环境可跳过添加 Provider 和模型，用 **确定性演示模型** 创建 Bot。生成和打开幻灯片仍需要配置真实运行的本地 MinIO。切换默认存储后，新版本写入新位置，旧版本继续读取自己的位置引用。

## 普通账号操作

1. 在登录页点 **创建账号**，填写姓名、邮箱和密码。已有账号可直接登录。点侧栏私聊旁的 **新建 Bot**，或在 **我的 Bot** 填写名称、说明和 Soul，选模型后点 **创建 Bot**。可选绑定 Skill、内置工具或自己授权的 MCP。
2. 在 Bot 对应行或 **系统 Bot** 目录点 **开始私聊**。会话会出现在左侧，之后可以直接打开。发消息前点输入框旁的模型名可切换，也可在列表里选 **Bot 默认**。同名模型会附上配置的服务名。选择用于当前会话接下来的 Bot 消息，任务入队时会保存本次选择。带 Bot 的私聊可用标题旁的 **个人记忆** 管理偏好。
3. 点侧栏频道旁的 **新建频道**。打开 **频道设置**，选择自己的 Bot 或已发布的系统 Bot 后点 **加入 Bot**。输入对方已注册邮箱，点 **发送邀请**。
4. 在另一个浏览器配置文件或隐身窗口登录第二个账号。进入侧栏 **频道**，在 **站内邀请** 点 **加入频道**。两人可看到同一份消息、状态和产物。用鼠标点击或按 `Tab`、`Space` 在消息框上方选择一个或多个 **@Bot**，再发送任务。同一个 Bot 每条消息触发一次。模型选择适用于这条消息调用的 Bot。只和成员讨论时直接发送文字。
5. 用同一个消息框描述想要的成果，例如「周六 14:00 在社区教室集合，整理一份通知发给同事」「把场地 320 元、宣传 180 元、材料 240 元做成一个表格」或「做三页活动提案，保留 28 人和 90 分钟」。要随消息发送图片时，点输入框旁的 **添加素材**，上传或勾选图片后关闭面板。频道中同时选择 **@Bot**。普通问答保持在会话里，产物准备好后才出现预览卡片。
6. 在聊天卡片点 **预览**，也可以从标题栏的 **产物** 找回当前会话已经生成的内容。空间充足时，预览和聊天并排，可各自滚动并继续写消息。窄屏会全屏预览，点 **返回会话** 回到原来的聊天位置和输入内容。并排时点关闭按钮，或在预览中按 `Escape`。
7. 预览根据内容提供 Markdown（`.md`）、CSV（`.csv`）或 PowerPoint（`.pptx`）下载。选择历史版本时，正文和下载一起切换。点 **独立打开** 可在新标签页访问所选版本。幻灯片支持目录、聚焦画布后的左右键及全屏。修订时点卡片上的 **引用此版本** 或预览中的 **引用预览版本**，再在消息框描述修改。
8. 消息框上方会显示任务排队、运行、检查预览或待审批等实际状态。任务运行时可点 **停止任务**。切换会话或关闭页面时，已接收的任务继续执行。打开原会话或使用浏览器返回键可继续查看。任务详情和草稿检查在 **会话详情**，请求确认时由发起者打开 **待审批** 处理。

窄屏用标题旁的 **切换会话侧栏** 找到私聊、频道和管理入口。选择会话后侧栏自动收起，按 `Escape` 可关闭设置或侧栏。

<img src="docs/screenshots/providers-chat-mobile.png" width="390" alt="手机聊天中展开的模型菜单，当前选择 DeepSeek Flash，同名选项下方显示服务名">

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

Web 在同一 PostgreSQL 事务中提交消息、任务和 pg-boss 作业。Worker 使用心跳和 fencing token，持久化模型检查点、工具账本和 AG-UI 事件。频道浏览器经服务端鉴权和信令协商 WebRTC DataChannel，用户消息由数据库排序并签名。业务事件订阅补齐离线或无法建立 DataChannel 的会话。频道主消息可关联一个回复线程，Bot 的 AG-UI 运行与后续回复都保存在该线程。个人记忆只在私聊上下文读取。文档、表格、SlideSpec 和素材保存为带 hash 的私有对象，预览和下载共用会话授权。

## 复现测试与恢复演练

在已初始化的本地演示环境运行：

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
BOTBOT_TEST_URL=http://localhost:5300 pnpm test:e2e
```

模型切换浏览器用例在演示环境启动两个受控路由。启动本机 Web、Worker 和 Playwright 时均设置 `BOTBOT_TEST_PROVIDER_ORIGIN=http://127.0.0.1:5344`，然后运行 `pnpm test:e2e tests/e2e/providers.spec.ts`。截图可通过 `BOTBOT_CAPTURE_DIR` 保存。

现有 Codex LAN 站可用独立的 Responses 模型和 HTTPS MCP 夹具复测流式回复、任务重试、工具审批及 Skill 版本。[AI 回复与工具 LAN 验收指南](docs/ai-lan-check.md)

第 2 轮指南覆盖 Assistant UI 的推理和工具审批、会话草稿、实际模型路由，以及两张同名 PNG 的像素验收。也可在项目内复用官方 Assistant UI Skills 和文档 MCP。[第 2 轮 LAN 复测指南](docs/ai-lan-round-2.md)

第 3 轮覆盖 Bot 卡片和配置弹框、Skill 编辑与绑定、MCP、频道邀请、WebRTC、@Bot 回复线程及 AG-UI 批准和拒绝。查看该轮验收表、可重复的浏览器步骤、项目 Skills 清单和实测截图。[第 3 轮验收指南](docs/ai-lan-round-3.md)

竞品升级第一批发布了频道 Composer、Bots 导航和首发后保存的 Chat。[第一批验收与 LAN 实拍](docs/competitive-round-1.md)

竞品升级第二批发布了频道历史搜索、发送回执和 Bot 协作任务。[第二批验收、对照案例与实拍](docs/competitive-round-2.md)

私聊读位与失效链接、历史搜索与分页、窄屏 Bot 身份和四 Bot 文件交付分别有固定 LAN 回归记录。[私聊导航与受控审批](docs/chat-navigation-fixes.md) · [频道历史与窄屏 Bot](docs/history-navigation-fixes.md) · [四 Bot 回执与文件恢复](docs/collaboration-receipts-qa.md)

竞品升级第三批覆盖产物列表、版本比较、原请求定位和按权限取回文件。用 15 人读书会案例核对实际下载、金额和权限。[第三批验收、实拍与复测步骤](docs/competitive-round-3.md)

第 2 轮 LAN 实测截图来自 `pS5c4QFU46LAjigciz1or` 构建。新建隔离 Bot 私聊后选公开摘要模型，发送 `/ai-fixture summary`，可复测 390 px 的流式正文和可展开摘要。审批图来自同一构建的真实 HTTPS MCP。

<img src="docs/screenshots/ai-r2-summary-390.png" width="300" alt="390 px 私聊中，公开推理摘要和正文首段正在输出">
<img src="docs/screenshots/ai-r2-mcp-approval.png" width="760" alt="桌面工具审批卡显示 HTTPS MCP 连接、实际目标和 marked 字段变化">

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
