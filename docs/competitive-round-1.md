# BotBot 竞品升级第一批

发布分支为 `typescript-web-agent-mvp`。部署代码为 `b96c1bdf03d38a979b890ae5f82950d908ca58f1`，固定 LAN Web 构建为 `t76PZG-1Swo5jN398g7Nc`。功能提交为 `8a33af093cc0038ec9576ad09e49a565a48a911b`。对照构建为 `JdpEZsvDLsFS02D4HRuSJ`，已包含 WebRTC 与分支编号两个独立修复。 [BotBot 验收站](http://192.168.2.128:3000/)

## COMP-01–24

| 编号 | 实施与证据 |
| --- | --- |
| COMP-01 | 频道 Composer 仅在选择候选后才出现模型操作。使用同一频道和相同视口，依次加入 0、1、2 个 Bot，比较表单与发送按钮的位置和高度。见下面的 LAN 测量与截图。 |
| COMP-02 | `conversation.tsx` 保留同一标题区的真人、智能体及在线人数，成员对话框复用 `channels.tsx` 的权限和管理入口。 `channel-composer.spec.ts` 从标题打开并加入 Bot。 |
| COMP-03 | `composer-input.tsx` 按当前频道目录匹配候选并展示头像、说明。同名 Bot、无匹配提示和长名称由 `bot-chat-workflow.spec.ts` 覆盖。 |
| COMP-04 | `composer-input.tsx` 支持方向键、Enter、Esc 和点击，选择保留在草稿。浏览器用 Enter 选中，断言仍有草稿、发送后才产生任务。 |
| COMP-05 | `chat.ts` 保留单一频道父消息对应一条回复 Thread。实测普通文字、邮件、代码和未经选择的 @ 文本都没有任务；选中的同名 Bot 生成一条真实回复，刷新打开同一 Thread。 |
| COMP-06 | `composer-input.tsx` 共享一条外框，正文位于操作行上方，默认提供附件和发送。桌面和 390 px 实拍验证。 |
| COMP-07 | 有 Bot 目标时可查看完整模型名，图片与模型冲突在实际选图后显示。 `model-switcher.tsx` 与 `thread.tsx` 保留显式选择、回退和当前合法素材。 |
| COMP-08 | `composer-actions.spec.ts` 验证 Enter、Shift+Enter 与中文输入法组合键。正文随内容增长到约定上限，随后在输入框内滚动。 |
| COMP-09 | 拖放、粘贴和文件选择共用 `thread.tsx` 的上传队列。截图和浏览器检查窄屏的预览、移除与发送。 |
| COMP-10 | `bot-chat-workflow.spec.ts` 同时粘贴可用、超大及一次受控失败的文件。保留正文与已上传文件，重试只请求失败文件。 |
| COMP-11 | `conversation-inputs.ts` 按账号及会话标识保存正文、选图与显式模型，确认的提及随草稿恢复。新 Chat 在首发前可预览已上传的小图，持久 Chat 创建后继续显示。 |
| COMP-12 | `channel-composer.spec.ts` 复查忙碌时队列、停止与可发送草稿，`bot-chat-workflow.spec.ts` 并发重放同一真实 AG-UI 首发，返回同一个持久消息和任务。 |
| COMP-13 | `workspace-sidebar.tsx` 提供 Bots 一级导航，以可聊 Bot 为行。Chat 历史改从当前 Bot 打开。 |
| COMP-14 | `workspace.tsx` 用最近活动的 Chat 打开 Bot；空历史打开可输入的草稿。使用两个 Bot 各两条历史及第三个没有历史的 Bot 一步打开。 |
| COMP-15 | `bot-cards.tsx` 的共享头像在导航和会话头展示机器人身份，同名时补说明或同名序号，长名可换行和查看全名。 |
| COMP-16 | `thread.tsx` 保留当前浏览器标签的阅读位置；按 Bot、Chat 或频道切换后恢复独立草稿。浏览器回退与前进也维持选中项。 |
| COMP-17 | `workspace.tsx` 保留旧 `?thread=`，Bot 草稿发送成功后替换为有效深链；其他账号打开被拒绝，旧 Bot 停用时给出恢复提示。 |
| COMP-18 | `bots.tsx` 管理入口和现有卡片编辑继续保留。Chat 导航单独呈现，管理员可见平台管理。 `workspace-management.spec.ts` 验证普通账号修改 Bindings 和权限。 |
| COMP-19 | `bot-chat-controls.tsx` 在私聊 Composer 上方提供新建 Chat 和 Chat 列表。频道仍使用回复线程入口。 |
| COMP-20 | `chat.ts` 与 `threads.ts` 在同一事务创建 Chat、首条消息与运行。打开空白多次不会留下空历史；失败或重复首发不会创建第二条。 |
| COMP-21 | `conversation-inputs.ts` 的会话键隔离草稿和模型，素材迁移保持原标识，AG-UI 按 Thread 恢复运行。用独立草稿、文件和任务核对。 |
| COMP-22 | `bot-chat-controls.tsx` 按 Bot 请求近期历史，搜索只匹配标题。列表含时间、最后消息和适用的运行状态。 |
| COMP-23 | `thread-list.tsx` 继续使用 Assistant UI 线程动作，通过同一服务端入口改名、归档、恢复和删除，保留现有 Chat 深链和 Bot 记忆。 |
| COMP-24 | `bot-chat-controls.tsx` 处理加载、空白、无匹配、失败与重试。搜索打开自动聚焦，Esc 回触发处。桌面与 390 px 操作检查见实拍。 |

## 从正常入口复测

1. 在已授权的频道从标题打开成员面板，添加或移除本轮测试 Bot。关闭面板，核对空白输入区的摆放；输入 `@`，尝试方向键、Esc 和 Enter，然后发送真实提及。
2. 打开侧栏的 **Bots**。选择已有两条 Chat 的一个 Bot，确认默认最近一条。打开 **Chat 列表**，搜索另一条的标题，打开并刷新。选另一个 Bot，确认其列表独立。
3. 点击输入区上方的 **新建 Chat**，输入后刷新。打开列表确认空白未入历史，再发送第一条。确认 URL 成为持久 Chat 地址。在本次创建的 Chat 上复测改名与删除。
4. 在同一位置分别核对 1440 px 和 390 px。旧 Chat、运行、审批和 WebRTC 的环境条件见 [第 3 轮验收](ai-lan-round-3.md)。普通账号凭据沿用部署主机权限为 `0600` 的测试账号文件与已有安全交接方式。

本机可执行以下目标回归。需要隔离的 PostgreSQL、MinIO、Web 与 Worker，初始化流程见 [README](../README.md)。

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
BOTBOT_TEST_URL=http://127.0.0.1:5300 pnpm test:e2e \
  tests/e2e/bot-chat-workflow.spec.ts tests/e2e/channel-composer.spec.ts \
  tests/e2e/channel.spec.ts tests/e2e/composer-actions.spec.ts \
  tests/e2e/workspace-management.spec.ts
```

## LAN 证据

| 视口 | 旧表单高度，0／1／2 个 Bot | 新表单高度，0／1／2 个 Bot | 新表单顶边，0／1／2 个 Bot |
| --- | --- | --- | --- |
| 1440 × 901 | 110／158／158 px | 114／114／114 px | 767／767／767 px |
| 390 × 844 | 110.375／178／178 px | 114／114／114 px | 714／714／714 px |

发送按钮在同一视口的位置也完全相同。二次发布修正了 390 px 侧栏关闭时覆盖新 Chat 输入焦点的问题；最终构建在 LAN 验证首次打开和再次新建均聚焦输入。迁移 `0016` 应用前后用户、线程、消息及产物计数均为 29、139、497、27。测试使用隔离数据及两套普通账号。 [完整浏览器观测](screenshots/comp1/after-observations.json)

| 场景 | 桌面 | 390 px |
| --- | --- | --- |
| 同频道 Composer | [改前](screenshots/comp1/before-channel-2-desktop.png) · [改后](screenshots/comp1/after-channel-2-desktop.png) | [改前](screenshots/comp1/before-channel-2-390.png) · [改后](screenshots/comp1/after-channel-2-390.png) · [@候选](screenshots/comp1/after-channel-mention-390.png) |
| Bots 导航 | [改前](screenshots/comp1/before-bots-nav-desktop.png) · [改后](screenshots/comp1/after-bots-nav-desktop.png) | [改前](screenshots/comp1/before-bots-nav-390.png) · [改后](screenshots/comp1/after-bots-nav-390.png) |
| Chat 操作 | [改前](screenshots/comp1/before-chat-controls-desktop.png) · [改后](screenshots/comp1/after-chat-controls-desktop.png) · [历史](screenshots/comp1/after-history-desktop.png) | [改前](screenshots/comp1/before-chat-controls-390.png) · [改后](screenshots/comp1/after-chat-controls-390.png) · [新 Chat](screenshots/comp1/after-new-chat-390.png) · [历史](screenshots/comp1/after-history-390.png) |

在 LAN 通过真实 @ 提及打开回复面板，收到正文及可展开的公开推理摘要，刷新恢复同一回复。频道的非成员和 Chat 的其他普通账号都被服务端拒绝。基于最终代码构建的本地流程通过上传重试、并发首发、会话隔离及键盘操作。生产构建、类型检查、lint 已通过。Vitest 20 个用例通过，5 个专项用例由开关跳过。impeccable 对本轮三个主要界面组件的静态扫描无命中。实体手机软键盘以及第一批独立复测待验证。
