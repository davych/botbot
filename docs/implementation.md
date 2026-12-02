# 实施记录

## 代码上下文预检

本工作分支从 `a6416a9` 开始，检出内容仅有初始 README。检查范围内没有仓库级 `AGENTS.md`，应用上级用户约定。会话无 DeepWiki MCP，直接请求 `deepwiki.com/davych/botbot` 两次得到 HTTP 429，因此根据附件、仓库及官方资料继续。

主要参考资料：[assistant-ui AG-UI](https://www.assistant-ui.com/docs/runtimes/ag-ui/overview)、[AG-UI SSE](https://docs.ag-ui.com/spec/1.0/basic/transports/http-sse)、[pg-boss 事务](https://pgboss.io/api/adapters)、[Better Auth Next.js](https://better-auth.com/docs/integrations/next)、[Drizzle PostgreSQL](https://orm.drizzle.team/docs/get-started-postgresql)、[AI SDK 工具调用](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling)。SDK 的兼容范围以锁文件、包声明和实际验证为准。

## P0–P2 集成、身份和预览

- Node.js `24.23.0` 与 pnpm `12.25.1` 安装冻结依赖。AG-UI 客户端和官方适配器共享 RxJS `7.8.1`，协议校验来自 `@ag-ui/core/schemas`。历史通过 assistant-ui 的 history adapter 从 PostgreSQL 快照恢复。
- PostgreSQL `16.16` 上实测 Drizzle 事务撤回消息、任务和 pg-boss 作业。Chromium 实测官方适配器渲染独立 Worker 持久化的文本与工具结果，刷新恢复单份历史。
- MinIO 镜像源在本机返回 401 或拉取拒绝，旧二进制路径返回 410，使用官方 `RELEASE.2025-09-07T16-13-09Z` 标签构建本地运行镜像。MinIO 读写、校验、删除和带图片的旧版本网页预览已跑通。COS 预设尚需实际服务凭据。
