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
| A20 | 浏览器主流程以网页预览、缩略图、键盘分页、全屏与版本切换完成。路由和依赖树无下载、格式导出或转码入口 | 本机 |

## P8 发布准备

安装使用冻结锁文件。全新本机数据库与私有桶经过迁移、管理员初始化和分别启动 Web 与 Worker。负载用例同时打开 20 条 SSE 并观测到 5 个运行中的后台作业，所有订阅收到持久终态。联合恢复将 PostgreSQL 与 MinIO 对象还原到独立目标，通过授权服务以原资源所有者读取预览并校验素材 hash。强制发布事务回滚与孤立对象回收分别用真实数据库和 MinIO 复现。

- 冻结安装、lint、TypeScript 检查、生产构建均已完成。浏览器主流程使用独立的 Web 与 Worker 进程。
- Vitest 的 9 项常规验证、3 项 Worker 故障注入和 1 项独立恢复验证均已实测。在容器使用 PostgreSQL 16 工具的恢复演练中，恢复并核对了 11 个对象和 4 个产物。重建 MinIO 容器并重启 PostgreSQL 后，再次授权读取历史版和配图，hash 一致。
- Playwright 分批验证私聊、取消与重连、双账号频道、私有 MinIO 版本、幻灯片检查、平台管理、并发和文档采集。实际查看了 1366×900 与 390×844 的布局，并检查键盘翻页与全屏。

生产目标、真实 OpenAI 和 DeepSeek 账户、实际腾讯云 COS 桶以及独立外部 MCP 服务均需要配置环境再核验。GitHub Actions 提交流程凭本地同类命令校验，远端运行与真实部署回滚尚待目标环境提供。

### 版本与命令

| 部件 | 实装版本 |
| --- | --- |
| Node.js / pnpm | 24.23.0 / 12.25.1 |
| Next.js / React | 16.4.6 / 19.3.1 |
| assistant-ui / AG-UI 适配器 / AG-UI | 0.15.38 / 0.1.13 / 1.0.5 |
| AI SDK / OpenAI / DeepSeek / MCP | 7.0.187 / 4.0.127 / 3.0.93 / 2.0.108 |
| Drizzle / pg / pg-boss / Better Auth | 0.45.4 / 8.23.1 / 12.40.1 / 1.7.29 |
| S3 SDK / Chromium 本机 | 3.1183.0 / 155.0.8059.84 |

本机的完整启动、浏览器、负载、故障注入和联合恢复命令见 [README](../README.md)。通过 `BOTBOT_CAPTURE_DIR=docs/screenshots pnpm test:e2e tests/e2e/screenshots.spec.ts` 可重新采集正在运行的界面。
