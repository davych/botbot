# botbot

botbot 是一个多用户 Web Agent 工作区。普通账号可以创建私有 Bot、继续私聊或邀请同事进入频道，频道成员可以显式 @Bot 并查看共享的幻灯片网页预览。管理员独立管理 OpenAI、DeepSeek、模型、系统 Bot 和私有对象存储。

| 私聊 | 频道协作 |
| --- | --- |
| ![项目助手在林晨的私人会话中显示已完成的整理需求工具和文字回复](docs/screenshots/chat.png) | ![余笙加入社区工作坊筹备频道后看到林晨的消息、项目助手回复和共享网页预览](docs/screenshots/channel.png) |

![社区共创活动的第三页展示参与人数、讨论主题数和活动时长，左侧有四页缩略图，右上可切换版本](docs/screenshots/slides.png)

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

## 管理员配置

![平台管理页展示 OpenAI 连接和模型配置，API Key 字段留空](docs/screenshots/admin.png)

1. 用引导账号登录，打开 **平台管理**。在 **Provider 与模型** 中添加 OpenAI 或 DeepSeek 连接。分别填写各自的 API Key，留空 API 地址会使用官方地址。保存后添加模型，填入该账户实际可调用的 API 模型 ID。
2. 按模型支持情况开放文本、流式、工具调用和结构化输出。**探测模型** 发送固定测试提示验证文本流。幻灯片生成需要声明结构化输出能力，使用 Skill 之外的执行工具时需要工具调用能力。
3. 在 **对象存储** 添加 MinIO，使用 API 端口 `59000`、区域、私有桶名和访问凭据，勾选路径式寻址及默认写入。**测试读写** 会分别显示 put、get、head、hash 和 delete。腾讯云 COS 使用对应区域和含 APPID 的完整桶名，默认按虚拟主机方式寻址。
4. 需要公开 Bot 时进入 **我的 Bot**，类型选 **系统 Bot**，保存时勾选 **启用** 和 **发布到系统 Bot 目录**。普通账号可从系统目录开始私聊或将开放 Bot 加入自己管理的频道。

演示环境可跳过添加 Provider 和模型，用 **确定性演示模型** 创建 Bot。生成和打开幻灯片仍需要配置真实运行的本地 MinIO。切换默认存储后，新版本写入新位置，旧版本继续读取自己的位置引用。

## 普通账号操作

1. 在登录页点 **创建账号**，填写姓名、邮箱和密码。已有账号可直接登录。到 **我的 Bot** 填写名称、说明和 Soul，选模型后点 **创建 Bot**。可选绑定 Skill、内置工具或自己授权的 MCP。
2. 在 Bot 对应行点 **开始私聊**。发送一条需求，可看到流式回复和工具进度。已配置 Bot 的私聊可在 **个人记忆** 手动添加、编辑或忘记稳定偏好。
3. 到 **频道** 创建频道。打开 **频道设置**，选自己的 Bot 或已发布的系统 Bot 后点 **加入 Bot**。输入对方已注册邮箱，点 **发送邀请**。
4. 在另一个浏览器配置文件或隐身窗口登录第二个账号。进入 **频道**，在 **站内邀请** 点 **加入频道**。两人打开同一频道，可看到同一份消息、状态和产物。在消息框上方选择一个或多个 **@Bot**，然后发送任务。同一个 Bot 每条消息触发一次。只和成员讨论时直接发送文字。
5. 点击 **生成幻灯片**，填页数、语言或需校对的数字和章节。可上传图片，并在 **可引用素材** 中选中它。点 **应用到下一条消息**，在消息框描述主题并发送。频道生成需同时选择要调用的 **@Bot**。
6. 检查通过后，从回复卡片或 **网页预览** 打开产物。可以按页导航、使用左右键、全屏或切换版本。修订时回到同一会话，选当前基准版本，再发送如“修改第三页的分组安排”。旧版本仍可在预览页切换查看。
7. 任务执行时可点 **停止任务**。关闭页面或切换会话会结束当前订阅，后台已接收的任务继续执行。再次打开原会话会读已保存的快照和后续事件。需要确认的远程操作由任务发起者在 **工具审批** 处理。

## 进程与数据

```mermaid
flowchart LR
    UI["浏览器 · assistant-ui"] <-->|"AG-UI 与持久 SSE"| Web["Next.js · Better Auth"]
    Web <-->|"授权、消息、状态和事件"| DB[("PostgreSQL")]
    DB <-->|"事务内入队 · pg-boss"| Worker["Node.js Worker"]
    Worker --> Models["OpenAI / DeepSeek"]
    Worker --> MCP["白名单内的远程 MCP"]
    Worker --> Chromium["Chromium 版面检查"]
    Chromium --> Web
    Worker --> Objects[("私有 MinIO / COS")]
    Web -->|"鉴权预览代理"| Objects
```

Web 在同一 PostgreSQL 事务中提交消息、任务和 pg-boss 作业。Worker 使用心跳和 fencing token，持久化模型检查点、工具账本和 AG-UI 事件。频道使用独立业务事件订阅，个人记忆只在私聊上下文读取。已发布 SlideSpec 和素材保存为带 hash 的私有对象，数据库记录版本引用。MVP 只提供网页预览。

## 复现测试与恢复演练

在已初始化的本地演示环境运行：

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
BOTBOT_TEST_URL=http://localhost:5300 pnpm test:e2e
```

负载场景需要单独用 `BOTBOT_TEST_MODEL_DELAY=900 pnpm worker` 启动 Worker，然后运行：

```sh
BOTBOT_TEST_LOAD=true pnpm test:e2e tests/e2e/load.spec.ts
```

Worker 故障演练由测试启动自己管理的 Worker。先结束常规 Worker，保持 Web 和对象存储运行，再执行：

```sh
BOTBOT_TEST_RECOVERY=true BOTBOT_TEST_UPLOAD_RECOVERY=true pnpm exec vitest run tests/recovery.test.ts
```

运行 `pnpm storage:clean` 可以重试清理已超过保留期的未引用对象。联合备份以 PostgreSQL dump 与对象 hash 清单为一组保存，`pnpm data restore` 需要空的目标库。本地演练使用 PostgreSQL 容器中同版本的客户端。源库连接来自 `.env`：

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

逐项验收结果、部署环境差异和实测命令见 [实施与验收记录](docs/implementation.md)。方案参考官方的 [assistant-ui AG-UI](https://www.assistant-ui.com/docs/runtimes/ag-ui/overview)、[AG-UI SSE](https://docs.ag-ui.com/spec/1.0/basic/transports/http-sse)、[pg-boss 事务适配器](https://pgboss.io/api/adapters)、[Better Auth](https://better-auth.com/docs/integrations/next)、[AI SDK DeepSeek](https://ai-sdk.dev/providers/ai-sdk-providers/deepseek) 和 [COS 访问域名](https://www.tencentcloud.com/document/product/436/6224)。
