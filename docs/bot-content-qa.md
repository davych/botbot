# BotBot 对话与 Bot 内容验收

固定站为 [BotBot LAN](http://192.168.2.128:3000/)。

| 固定站版本 | Next.js 构建 | Web 源提交 | Worker 源提交 |
| --- | --- | --- | --- |
| 改动前 | `cyTLKZUN6WvvqR-E2MLJH` | `4ada984fdc37a374911c6fc67169b9550b1a7f93` | `9d731ff6ec3201a823b15a9ff53edf1aef3dcb5c` |
| 本轮 | `LQxSHnxrCJLtK101QGq6j` | `05a6b5c6f87a9de5249422c651b3415b8b18fde9` | `05a6b5c6f87a9de5249422c651b3415b8b18fde9` |

发布使用现有 PostgreSQL、MinIO、Codex 桥和频道网络。固定地址 HTTP 和容器的 `.next/BUILD_ID` 一致，Web 和 Worker 镜像标签为 `owner-content-05a6b5c`。Web 运行依赖和 Worker 的 Chromium 层复用前一版本的已装依赖，应用代码由表中的提交构建。本次上线无需迁移数据库。

## 对话路径

桌面左栏直接进入 Bot、该 Bot 的旧对话、新对话和频道。窄屏先看列表，进入会话后可用标题返回或浏览器返回。账号菜单提供 Bot 管理、频道邀请和管理员权限入口。频道设置中的添加 Bot、邀请和移除成员沿用服务端现有权限。

聊天内显示消息、交付结果、发送状态和必要的工具确认。阅读文件走当前 Bot 的「查看内容」。已有历史可以翻页，回复和原消息链接继续定位到对应会话。历史搜索、待处理、协作任务、个人记忆和草稿诊断入口已移除。Agent 的生成、取消、工具批准和拒绝继续使用 AG-UI。

## 内容范围

| 场景 | 文件的可读范围 | MEMORY.md | SOUL.md |
| --- | --- | --- | --- |
| 私聊 | 登录账号、Bot、当前私聊三者一致 | 当前私聊成功发布的文件和版本 | 当前 Bot 配置及私聊说明 |
| 频道及其回复 | 有效频道成员、已启用且绑定的 Bot | 按当前频道角色，显示创建者或普通成员发起的交付 | 共享基础人格，加上创建者或普通成员实际用于 Agent 的场景说明 |

角色由数据库中的频道创建者和成员关系解析。私聊的同一个 Bot 可有多个独立的工作记录。新对话可以预读 Soul，发送第一条消息后创建持久会话。MEMORY.md 从本场景的真实交付版本生成，包含最近 20 条标题、日期和版本。已有个人长期记忆行仍保存在数据库，新运行只读取本次对话的上下文和授权的工作记录。Bot 的工作记录只含文件元数据，Agent 使用创建本次请求时固定的 Bot 配置。

新对象写入私有桶的 `bots/<Bot>/private/<账号摘要>/<会话>/…` 或 `bots/<Bot>/channels/<频道>/…`。Worker 依据已持久化的请求来源归档，切换浏览器会话不影响写入位置。列表、版本、预览、下载和 Agent 的文件引用共用 Bot 与会话关系。版本读取保留旧对象键。移除成员后撤销频道读权，移除 Bot 后暂停其在该频道的内容访问。旧产物版本可凭来源会话和执行记录归到有明确来源的 Bot。授权旧链接会回到对应的聊天内容页。无法归到 Bot 的旧演示文件依其原私聊链接读取。

## 既有数据与预览

固定站发版前有 31 个账号、227 段会话、1091 条消息、60 个文件版本和 1 条历史个人偏好。新版读取上一版验收留存的四个读书会文件版本，Markdown 第 1、2 版、CSV 和 PPTX 的对象字节数与 SHA-256 均和旧记录一致。 [四个旧对象的核对基线](screenshots/comp51/object-integrity-original.json)

同构建的隔离演示环境实测 320 × 620 和 390 × 844 的登录、返回历史、内容浏览及恢复草稿。演示 Worker 实际生成了 CSV 和 PowerPoint，浏览器打开表格与幻灯片，下载的数据分别核对数值和文件签名。另用演示 Worker 从保留的文件结果重试保存，核对 Bot 与频道私有路径。该组证据使用确定性模型。

本轮验收后的固定站有 48 个账号、256 段会话、1121 条消息、66 个文件版本和 1 条历史个人偏好。验收产生的六个新文件版本中，四个位于各自的 Bot 频道路径，两个位于各自的 Bot 私聊路径。

## 固定站实测

| 验收 | 结果 | 浏览器实拍 |
| --- | --- | --- |
| 登录、切换两个 Bot 与私聊、继续聊天、新对话 | Codex Local 完成普通中文回复。实际文件请求收到 AG-UI 开始、文本和结束事件。 | [桌面登录](screenshots/bot-content/login-1440.png) · [桌面对话](screenshots/bot-content/private-desktop.png) · [Bot 设置](screenshots/bot-content/bot-settings-desktop.png) |
| 多 Bot 频道与回复 | 草稿中唯一有效的 @ 提及定位到对应 Bot。无提及时由用户选择。生成中切到另一个频道，文件仍留在发起频道。 | [桌面内容](screenshots/bot-content/content-desktop.png) · [回复与文件并排](screenshots/bot-content/reply-file-desktop.png) |
| 角色、文档和私有文件 | 三账号、两个 Bot、两个频道和多段私聊均实测。频道成员共享获准文件。创建者与成员各得自己的频道记录。伪造身份参数无法提升权限。跨 Bot、跨频道、另一个私聊及撤销成员权限后的直接预览和下载均返回 404。 | [成员工作记录](screenshots/bot-content/member-memory-desktop.png) · [桌面 SOUL.md](screenshots/bot-content/soul-desktop.png) |
| 持久化与版本 | Codex Local 由自然语言生成 Markdown，浏览器通过同一入口预览、下载，刷新后保持同一版本并取得相同字节。CSV 和 PowerPoint 的生成、预览与下载用隔离演示环境补测。 | [CSV 演示](screenshots/bot-content/fixture-table.png) · [PowerPoint 演示](screenshots/bot-content/fixture-slides.png) |
| AG-UI 工具批准、拒绝、取消 | 通过受控 HTTPS MCP，在 @Bot 回复中批准或拒绝。远端合成记录只在批准后更新。同频道另一成员无法代批。生成中可停止。 | [390px 工具确认](screenshots/bot-content/approval-390.png) · [320px 工具确认](screenshots/bot-content/approval-320.png) |
| 320 / 390px | 两个视口都验证登录、进入会话、浏览器返回、打开内容、返回恢复草稿并发送。发送按钮宽度内可达，高度达到 44 CSS px。 | [320px 会话](screenshots/bot-content/channel-320.png) · [390px 导航](screenshots/bot-content/navigation-390.png) · [390px MEMORY.md](screenshots/bot-content/memory-390.png) · [390px SOUL.md](screenshots/bot-content/soul-390.png) |

生产构建、ESLint、TypeScript 和 Impeccable 检测通过。Vitest 共 20 项通过，5 项依赖额外配置的用例按现有条件跳过。固定站的在线模型和工具确认用例通过，演示格式用例在同构建的隔离实例通过。实际手机软键盘与返回手势、Safari、跨网段 TURN、外部 GitHub／Linear 的账户授权以及整套历史浏览器用例未在本轮复测。依赖已退役搜索、任务和独立产物入口的旧浏览器脚本只对应它们的历史版本。

## 复现

先按 README 启动与初始化隔离 PostgreSQL、私有 MinIO 和 Worker。对固定站执行以下命令会创建合成账号、频道和文件。线上模型保留实际路由，HTTPS MCP 测试只改受控夹具内的合成记录。

```sh
BOTBOT_TEST_URL=http://192.168.2.128:3000 \
  BOTBOT_CONTENT_MODEL="Codex Local" \
  BOTBOT_CONTENT_APPROVAL_ORIGIN=https://botbot-ai-fixture.test:8443 \
  BOTBOT_CONTENT_EVIDENCE=/tmp/botbot-owner-turn/final \
  pnpm test:e2e tests/e2e/bot-content.spec.ts
```

进程故障或回滚时，用本次发布前的 Web 和 Worker 标签分别重建容器。原镜像使用同一个数据卷，文件与会话历史仍从同一私有桶和数据库读取。 [原发布记录](reply-preview-qa.md)
