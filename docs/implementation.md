# 实施记录

## 代码上下文预检

本工作分支从 `a6416a9` 开始，检出内容仅有初始 README。检查范围内没有仓库级 `AGENTS.md`，应用上级用户约定。会话无 DeepWiki MCP，直接请求 `deepwiki.com/davych/botbot` 两次得到 HTTP 429，因此根据附件、仓库及官方资料继续。

主要参考资料：[assistant-ui AG-UI](https://www.assistant-ui.com/docs/runtimes/ag-ui/overview)、[AG-UI SSE](https://docs.ag-ui.com/spec/1.0/basic/transports/http-sse)、[pg-boss 事务](https://pgboss.io/api/adapters)、[Better Auth Next.js](https://better-auth.com/docs/integrations/next)、[Drizzle PostgreSQL](https://orm.drizzle.team/docs/get-started-postgresql)、[AI SDK 工具调用](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling)。SDK 的兼容范围以锁文件、包声明和实际验证为准。

## P0–P2 集成、身份和预览

- Node.js `24.23.0` 与 pnpm `12.25.1` 安装冻结依赖。AG-UI 客户端和官方适配器共享 RxJS `7.8.1`，协议校验来自 `@ag-ui/core/schemas`。历史通过 assistant-ui 的 history adapter 从 PostgreSQL 快照恢复。
- PostgreSQL `16.16` 上实测 Drizzle 事务撤回消息、任务和 pg-boss 作业。Chromium 实测官方适配器渲染独立 Worker 持久化的文本与工具结果，刷新恢复单份历史。
- MinIO 镜像源在本机返回 401 或拉取拒绝，旧二进制路径返回 410，使用官方 `RELEASE.2025-09-07T16-13-09Z` 标签构建本地运行镜像。MinIO 读写、校验、删除和带图片的旧版本网页预览已跑通。COS 预设尚需实际服务凭据。

## P3–P7 功能与验证

| 阶段 | 交付 | 验证入口 |
| --- | --- | --- |
| P3 | 两个 Provider 各自直连、版本化模型和 Bot、Skill 与工具绑定、系统 Bot 发布 | `tests/providers.test.ts` 使用本机 HTTP 流。管理员配置和普通账号自建 Bot 走实际页面 |
| P4 | 按步检查点、工具账本、租约恢复、持久 SSE 和取消 | `tests/e2e/durable.spec.ts` 与 `tests/recovery.test.ts` |
| P5 | 私聊与频道权限、站内邀请、多人同步、多目标 @Bot 和撤销 | `tests/e2e/channel.spec.ts` 两个独立浏览器会话 |
| P6 | 固定作用域 MCP、人工审批、私有记忆、按 Token 预算触发的线程摘要 | `tests/mcp.test.ts` 使用受控 Streamable HTTP 服务和真实 PostgreSQL |
| P7 | 结构化生成子作业、素材验证、Chromium 检查与有限修复、网页版本化 | `tests/e2e/slides.spec.ts`、`tests/storage.test.ts` |

保存模型工具定义时忽略远程任意脚本、重定向和网络资源。MCP 出站在实际连接时校验 DNS 结果和目标，作用域授权在每次调用前复查。外部写在回执丢失时进入需调整状态，等待远程结果确认。线程摘要保存覆盖序号、来源 ID、明确约束、待办与关键数字。恢复时，当前任务的模型工具调用与结果按模型 ID 配对。

模型以受控 SlideSpec 生成候选。Worker 唤起实际 Chromium，检查与预览共用的 React renderer，并记录一张抽检截图的 hash。通过的正文和图片保存在私有桶，数据库存版本引用与检查结果。无效稿保留诊断，校验上限为初次尝试加两轮修复。

## A01–A20 实测记录

「本机」指真实 PostgreSQL、MinIO、Chromium 或独立 Node.js 进程。「受控」指模型或 MCP 的确定性测试服务。对外服务测试需要部署方提供目标和凭据。

| 编号 | 证据 | 状态 |
| --- | --- | --- |
| A01 | 两个独立 Better Auth 会话，跨账号线程、素材、产物和记忆授权检查。SSE 与 JSON 均按请求角色校验作用域 | 本机 |
| A02 | 双账号频道成员可 @ 私有 Bot，另一账号请求 Bot 版本、私聊、转绑定返回 404 | 本机与受控模型 |
| A03 | 普通账号创建频道，绑定自有 Bot 和已发布系统 Bot。第二个账号从站内邀请加入 | 本机 |
| A04 | 频道运行中监测个人记忆读函数调用为零，频道来源写入请求返回 403。线程摘要来源只取本频道 | 本机与受控模型 |
| A05 | 两次并发提交同一客户端消息 ID 时返回相同消息与任务 ID。重复 @ 只生成每目标一个任务 | 本机 |
| A06 | 独立浏览器看到相同消息作者、消息 ID、任务状态和产物版本链接 | 本机与受控模型 |
| A07 | 移除后旧订阅闭合，新线程、任务事件和产物请求均返回 404。撤销成员资格后，已等待审批的远程写拒绝继续 | 本机与受控 MCP |
| A08 | 刷新已接受的任务后只发 GET 订阅，未再次发 AG-UI POST，最后恢复一条持久回复 | 本机与受控模型 |
| A09 | 独立 Worker 在模型、工具和上传阶段遭 SIGKILL。重启后检查 run、工具账本、回复和对象版本数 | 本机与受控模型 |
| A10 | HTTP 200 的任务事件页重放未完成流的 RUN_ERROR，缺少结束信号的模型流进入失败状态 | 本机与受控模型 |
| A11 | 明确停止接口终止运行中任务，刷新和切换页面不触发取消 | 本机与受控模型 |
| A12 | 两个官方 SDK 的本机 HTTP 端点分别核对 Authorization 与模型 ID。切换同一个 Bot 的模型后保留既有会话和产物 | 受控；真实 OpenAI、DeepSeek 待验 |
| A13 | MinIO 完成 put、get、head、delete 与 hash 核对，更换默认位置后能用原位置访问旧版。COS 区域预设和 APPID 桶名检查有测试 | MinIO 本机；COS 真实桶契约待验 |
| A14 | 旧版素材经鉴权代理读取，Spec 使用稳定 asset ID。联合恢复重开包含图片的原有版本 | 本机 |
| A15 | 人为制造 DOM 溢出，修复后发布。连续三次失败保留诊断与当前成功版。页数、关键数字、素材与 DOM 分别检查 | 本机与受控模型 |
| A16 | 并发修改同一基准版只有一条提交成功。模拟事务失败后当前版未改变，工具清除对应孤立对象 | 本机 |
| A17 | 长频道对话触发摘要，检查覆盖序号和来源 ID，约束与待办仍可用。审批恢复后检查模型步骤和工具结果账本 | 本机与受控 MCP |
| A18 | 频道批准后只使用明确授权的频道连接。受控服务观测到一次写，未调用 Bot 创建者的私有连接 | 本机与受控 MCP |
| A19 | 管理列表与前端构建扫描未发现测试凭据值。受控 MCP 服务故意回传合成凭据，工具结果只保留脱敏文本 | 本机与受控服务 |
| A20 | 原验收仅涵盖网页预览、缩略图、键盘分页、全屏和版本切换。本轮范围改为从会话产物卡片打开独立预览，并下载选中版本对应的 Markdown、CSV 或 PowerPoint | 原范围本机完成，现行证据见下文 |

## P8 发布准备

安装使用冻结锁文件。全新本机数据库与私有桶经过迁移、管理员初始化和分别启动 Web 与 Worker。负载用例同时打开 20 条 SSE 并观测到 5 个运行中的后台作业，所有订阅收到持久终态。联合恢复将 PostgreSQL 与 MinIO 对象还原到独立目标，通过授权服务以原资源所有者读取预览并校验素材 hash。强制发布事务回滚与孤立对象回收分别用真实数据库和 MinIO 复现。

- 冻结安装、lint、TypeScript 检查、生产构建均已完成。浏览器主流程使用独立的 Web 与 Worker 进程。
- Vitest 的 9 项常规验证、3 项 Worker 故障注入和 1 项独立恢复验证均已实测。在容器使用 PostgreSQL 16 工具的恢复演练中，恢复并核对了 11 个对象和 4 个产物。重建 MinIO 容器并重启 PostgreSQL 后，再次授权读取历史版和配图，hash 一致。
- Playwright 分批验证私聊、取消与重连、双账号频道、私有 MinIO 版本、幻灯片检查、平台管理、并发和文档采集。实际查看了 1366×900 与 390×844 的布局，并检查键盘翻页与全屏。

### 容器交付与联合恢复复验

Web 和 Worker 使用可独立构建的发布目标。Web 运行 Next.js 生产构建，Worker 运行队列和浏览器校验，两者均以 UID 1000 运行。一次性运维镜像包含 Node.js 和 PostgreSQL 16.16 客户端，在相同的容器网络执行迁移、初始化及联合备份。宿主机仍可照原流程启动。

- 使用 Docker Engine 29.9.2、Compose 5.6.1 与隔离的 `botbot-release-check` 项目，完成 PostgreSQL 与 MinIO 启动、一次性迁移、私有桶和管理员初始化。候选镜像上通过 2 项 Playwright 端到端测试，覆盖 Chromium 版面溢出后修复、失败修订保留成功版、默认存储切换后读取旧版与跨账号拒绝。模型使用确定性演示配置。
- 用相同容器构建方案打包上一个提交 `9dca4d1` 的源码作为 `p8-baseline`，在共享同一测试数据库和私有桶的条件下切到 `p8-candidate`，再切回 `p8-baseline`。本次发布沿用兼容的数据库结构。回滚后两个原账号分别打开在基线和候选镜像上生成的预览，图片均可解码，SHA-256 与原上传一致。
- 容器 Worker 的 Playwright Chromium 为 `159.0.8154.6`。`fc-match` 为简体中文选出 Noto Sans CJK SC，Chromium DevTools 协议确认同一字体实际渲染「社区共创活动」的 6 个字形。
- 将合成的根目录及嵌套目录 `.env` 文件、`.npmrc`、私钥文件和凭据 JSON 放入测试构建上下文，确认只有普通的源文件进入镜像。运行时密钥通过 Compose 环境变量提供。
- 用运维镜像真实执行联合备份，在同一 PostgreSQL 实例的空恢复库及另一私有 MinIO 桶还原 10 个对象和 4 个产物。Web 与 Worker 切换到恢复库后，两个原账号在实际浏览器重新登录，打开相同版本并取得相同 SHA-256 的配图，未登录的对象请求返回 401。
- 使用真实 PostgreSQL 16 和 MinIO 运行 `tests/backup.test.ts`。打开导出快照后，测试在独立事务切换默认存储位置并发布第二版和第二张图片，再调用真实 `pg_dump --snapshot`。运行中的源库可见这些新增内容，恢复库只含原版与原素材。旧版网页预览及其移至新私有桶的图片通过原账号访问，图片 SHA-256 一致。
- 回归还验证备份期间应用延后孤立对象清理，已有存储版本的凭据轮换返回 409，清理可在备份后重试。注入 dump 失败后没有可恢复清单，后续备份能拿到锁。数据库 dump 和对象内容各自校验，目标库的引用须与清单一致。已发布对象需由桶保留策略维持不可变和可读，桶服务外部删除或撤销授权会使备份失败。
- 本轮通过 lint、TypeScript 检查、发布镜像冻结依赖安装与 Next.js 构建、9 项默认 Vitest 检查、1 项真实数据库和对象存储的一致性回归，以及上述 2 项浏览器测试。

生产目标、真实 OpenAI 和 DeepSeek 账户、实际腾讯云 COS 桶、独立外部 MCP 服务、GitHub Actions 远端运行与目标环境部署及回滚均待验证。

在已完成初始化的隔离容器演示环境，可从宿主机重跑容器浏览器场景。测试读取 `.env` 中的管理员及测试桶凭据。

```sh
BOTBOT_TEST_URL=http://localhost:5377 MINIO_ENDPOINT=http://minio:9000 \
  pnpm test:e2e tests/e2e/preview.spec.ts tests/e2e/slides.spec.ts
```

### 本地界面复验

现有 Next.js 项目接入了 shadcn/ui 的 `new-york` 组件、Tailwind CSS 4 和默认 `neutral` 变量。工作区用 Sidebar 区分私聊、频道和管理入口。窄屏用抽屉显示侧栏，键盘关闭时恢复焦点，独立会话链接可用浏览器返回。频道设置和任务详情按需打开，已发布幻灯片沿用各自的 SlideSpec 主题。 [shadcn/ui 现有 Next.js 项目安装](https://ui.shadcn.com/docs/installation/next) · [默认主题变量](https://ui.shadcn.com/docs/theming)

上一轮本地界面验收使用隔离 Compose 项目 `botbot-release-check` 和镜像 `ui-shadcn-r3`。用确定性模型和演示账号实际查看了 1366×900 和 390×844 布局。本轮镜像及恢复记录见下文。

本轮通过 lint、TypeScript 检查、Next.js 生产构建及 9 项常规 Vitest 检查。七项 Playwright 场景分批通过，覆盖注册与重新登录、聊天流与刷新恢复、通过界面停止任务、两账号邀请与键盘多选 @Bot、MinIO 读写与旧版授权、幻灯片溢出修复与失败修订、窄屏导航与焦点。窄屏增加长输入可滚动且发送按钮仍可见的断言，桌面收起侧栏时验证了键盘焦点不会进入屏幕外的链接。

上一轮采集用例验证了 16∶9 画布、旧版本切换、窄屏宽度、键盘分页和全屏。README 保留上一轮的管理页实拍。

验收可使用已初始化的隔离演示项目，从宿主机运行 Playwright。

```sh
BOTBOT_TEST_URL=http://localhost:5377 MINIO_ENDPOINT=http://minio:9000 \
  pnpm test:e2e tests/e2e/{admin,channel,chat,durable,navigation,preview,slides}.spec.ts
BOTBOT_TEST_URL=http://localhost:5377 MINIO_ENDPOINT=http://minio:9000 BOTBOT_CAPTURE_DIR=docs/screenshots \
  pnpm test:e2e tests/e2e/screenshots.spec.ts
```

### 聊天产物与版本下载

工作区以原消息框为入口。模型选择 `create_document`、`create_table` 或 `create_presentation`，工具调用纳入现有持久化任务与事件流。演示模型发出同样的工具调用。普通问答直接回复，每个 Bot 的一次回复可发布一件产物。

文档使用受控 Markdown。服务端拒绝 HTML 和图片语法，网页将链接显示为普通文本。表格保存真实列和行，CSV 包含 UTF-8 BOM、双引号转义与公式前缀防护。演示文稿沿用 SlideSpec 和 Chromium 检查，通过 PptxGenJS 4.0.1 打包 PPTX。每个文件请求都重新校验会话及所选版本，并以私有、不缓存的附件返回。 [PptxGenJS 写入说明](https://gitbrent.github.io/PptxGenJS/docs/usage-saving/) · [会话产物工作流参考](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them)

修订时可以在聊天中显式引用当前或历史版本。任务入队时记录当时的当前版，发布时在同一事务验证版本并追加新版本。排队后出现更新会阻止旧任务覆盖它。原 SlideSpec 版本继续使用相同链接与素材授权。

测试服务分别模拟 OpenAI 和 DeepSeek 的流协议。两个正式适配器通过分片工具调用产出文档版本并走相同持久化路径。Vitest 默认运行有 11 项通过、5 项按环境开关跳过，涵盖 CSV 转义和 Markdown 规则。

迁移 `0007_typed_artifacts` 给存量产物设置演示文稿类型默认值。升级前将隔离环境备份为一套联合快照，并在独立空数据库和私有桶试恢复 28 个对象、12 个预览。旧 Web 镜像 `ui-shadcn-r3` 从恢复库启动后，原账号登录并读取同一版本及配图。现有演示持续可用。新版本另通过了实际 PostgreSQL 与 MinIO 的快照一致性回归。回退到旧镜像时使用升级前的数据库和对象快照。

隔离项目 `botbot-release-check` 仍在 <http://localhost:5377>，Web 和 Worker 使用 `artifact-chat-r3`。Web 使用 Next.js 生产构建，Worker 沿用已验收的 Playwright Chromium 和中文字体层，并安装冻结的依赖及本轮源码。旧镜像与升级前的联合快照保留。升级后原账号通过旧幻灯片链接打开预览，重新解码图片并核对 SHA-256。未登录读取被拒绝。

浏览器主流程用同一个消息框生成三类产物。实际下载 Markdown（`.md`）、CSV（`.csv`）和 PowerPoint（`.pptx`），验证刷新仍可打开卡片、切换历史版本时 Markdown 字节与原版一致，以及跨账号读取被拒。用 LibreOffice Calc 打开下载的 CSV，确认中文表头与三项预算。用 Impress 打开下载的演示文稿，核对三张幻灯片的顺序、配图及第三页的「28人」「90分钟」。另用六种 SlideSpec 布局生成演示文稿并用 Impress 读取，验证包括表格、图表和图片。

相关 Playwright 回归覆盖管理页存储探针、两账号受邀入频道和 @Bot、成员移除后旧下载地址返回 404、流式聊天和刷新、幂等和取消、窄屏侧栏、旧幻灯片和 MinIO 权限，以及版面修复失败时保留成功版本。lint、TypeScript 检查及 Next.js 生产构建通过。

本轮实拍采用纯演示数据。手机聊天和文档为 390×844，表格、演示文稿和既有管理图为 1366×900。采集路径见 [README](../README.md)。

仍待验证真实 OpenAI、DeepSeek、COS、独立外部 MCP、GitHub Actions 远端运行、目标部署与回滚。

### 版本与命令

| 部件 | 实装版本 |
| --- | --- |
| Node.js / pnpm | 24.23.0 / 12.25.1 |
| Next.js / React | 16.4.6 / 19.3.1 |
| shadcn CLI / Tailwind CSS / Radix UI | 4.23.1 / 4.3.5 / 1.8.1 |
| PptxGenJS / react-markdown / remark-gfm | 4.0.1 / 10.1.0 / 4.0.1 |
| assistant-ui / AG-UI 适配器 / AG-UI | 0.15.38 / 0.1.13 / 1.0.5 |
| AI SDK / OpenAI / DeepSeek / MCP | 7.0.187 / 4.0.127 / 3.0.93 / 2.0.108 |
| Drizzle / pg / pg-boss / Better Auth | 0.45.4 / 8.23.1 / 12.40.1 / 1.7.29 |
| S3 SDK / Chromium 本机 | 3.1183.0 / 155.0.8059.84 |

本机的完整启动、浏览器、负载、故障注入和联合恢复命令见 [README](../README.md)。通过 `BOTBOT_CAPTURE_DIR=docs/screenshots pnpm test:e2e tests/e2e/screenshots.spec.ts` 可重新采集正在运行的界面。
