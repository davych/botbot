# BotBot 自维护与聊天验收

固定 LAN 和原 Cloudflare HTTPS 均返回 HTTP 200，构建号为 `cjudVmswii4Wlm-peb8j1`。Web 和 Worker 镜像均标记源码提交 `8b0b78607c0ead3741b7dd77409ca97dc648ae5a`。两个入口的匿名工作区请求均返回 401，抽检的 CSS 和 JS 各自具有相同的 SHA-256，Cloudflare HTML 返回 `CF-Cache-Status: DYNAMIC`。原 Quick Tunnel 仍由 PID `1508360` 提供。 [固定 LAN](http://192.168.2.128:3000/) · [原 Cloudflare HTTPS](https://asin-card-lib-volume.trycloudflare.com/)

通过原 `botbot-codex-local` Compose 流程发布 `lan-web` 和 `worker`。先保存 PostgreSQL 快照并读取备份清单，再执行迁移 0019，新增初始为空的 `thread_reads` 表。发布前后的账户、会话、消息、素材、产物、Provider 和模型计数分别为 64、305、1254、46、53、1 和 1。验证继续使用发布前的 PostgreSQL、MinIO 和 LiteLLM 容器。共享站的验收请求均为只读。

## 隔离验收

| 场景 | 实测结果 |
| --- | --- |
| SOUL.md | 聊天中发送「补充一下 soul，每次说话完之后发个笑脸，每次都说嘿嘿」。Bot 通过工具保存后才确认，原文保留。重复发送后规则只有一条，Bot 版本 ID 一致。在线编辑保存后刷新，编辑器读取到最新文本。隔离的真实 LiteLLM 路由也完成写入，新会话回复带「嘿嘿」及笑脸。普通用户对共享 Bot 的写入被拒绝，访问另一个账号私有 Bot 的编辑 API 返回 404。 [SOUL.md 在线编辑](screenshots/bot-maintenance/soul-editor-desktop.png) · [LiteLLM 新会话](screenshots/bot-maintenance/litellm-new-chat.png) |
| MEMORY.md | 用户只陈述纸鸢项目的长期例会时间，Bot 自主写入记忆。另一段私聊可问出同一时间。另一个 Bot 及使用同一系统 Bot 的另一账号均看不到对应条目。含合成凭据的请求没有调用记忆工具，记忆文件中没有该值。 |
| 创建和头像 | 桌面直接填写 SOUL.md 并选择内置图标。390 px 下验证伪装为 PNG 的 SVG 被拒绝，随后上传真实 PNG 并保存。刷新后图标和图片均可见，图片已转换为 96 px 的 WebP。在 320 px 触控视口编辑已有 Bot，原 HTTPS 头像及原说明保留。 [桌面创建](screenshots/bot-maintenance/bot-create-desktop.png) · [移动上传](screenshots/bot-maintenance/bot-upload-390.png) · [刷新后的 Bot 列表](screenshots/bot-maintenance/bot-list-390.png) |
| 公开推理摘要 | 基线夹具在工具后的模型步骤发出了摘要，浏览器未收到，原因是旧 Worker 仅转发首个步骤。修复后先看到摘要增量，再看到未结束的正文，刷新后同一摘要仍展开显示。无摘要夹具只展示普通回复。另通过实际 LiteLLM 按 `codex-local` 发送合成请求，上游 SSE 探针收到正文和结束标记，公开摘要事件数为 0。隔离 BotBot 中的真实回复与刷新结果一致。结论适用于本次路由和请求，只处理 Provider 明确提供的公开摘要。 [流式摘要](screenshots/bot-maintenance/summary-after-tool-stream-390.png) · [刷新后的摘要](screenshots/bot-maintenance/summary-after-tool-history-390.png) · [公开摘要协议](https://developers.openai.com/api/docs/guides/reasoning#reasoning-summaries) |
| 展开与未读 | 展开的会话组在切换、收消息及刷新后保持展开。主动折叠后刷新保持折叠。测试覆盖两条连续频道消息、私聊 Bot 回复、频道回复线程、正在阅读及自己发送的消息。Chromium 155 与 Firefox 155 使用同一账号的独立会话，两个浏览器都看到同一私聊的未读点，Firefox 打开后，Chromium 的未读点随同步清除。 [桌面未读](screenshots/bot-maintenance/sidebar-unread-desktop.png) · [移动侧栏](screenshots/bot-maintenance/sidebar-390.png) |
| 导航和过渡 | 对 App Router 请求注入 350 ms 延迟做对照。桌面切频道和进入「我的 Bot」在基线用时 917 和 853 ms，发布镜像中为 552 和 621 ms。本次发布镜像的两次切换发出了 0 个 RSC 请求，侧栏 DOM 保持同一实例。实际检查了会话标题焦点、草稿恢复、创建弹窗焦点回退、390 px 无横向溢出和减少动态效果模式。 [Next.js 同页历史 API](https://nextjs.org/docs/app/getting-started/linking-and-navigating#native-history-api) |

隔离套件通过 24 项单元及集成测试和 6 项定向浏览器用例。发布镜像的并行复跑触发一次隔离登录限流，侧栏用例单独复跑通过。写入和流式证据来自隔离环境，固定站只验证构建交付和匿名访问边界。移动端使用浏览器视口和触控模拟。
