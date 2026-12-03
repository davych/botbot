# BotBot 第 3 轮验收

工作分支为 `typescript-web-agent-mvp`。回归基线为 `7c417422bc74dd9b1f5b913e6e6be54684216b87`，旧 LAN 构建为 `pS5c4QFU46LAjigciz1or`。在同一局域网使用 [BotBot 验收站](http://192.168.2.128:3000/)。

## 发布记录

| LAN 更新 | 代码提交 | Web 构建 |
| --- | --- | --- |
| Bot 卡片与工作区预览 | `81436a2cf8a4baa122e53583685eaec48946facb` | `7o8FdyxQG2zkxfrK1H9KH` |
| 频道主对话与 @Bot 回复 | `b5bae53f0f5c472a4e7e4d1a239d5cb51209f248` | `sOP1gGLcgLiu3MPZ8_pGh` |
| 第 3 轮交付 | `0ad16201e7336d837ef9f077af03f6a9e7a2a9b0` | `G4FLjVf70eJXQ4qniQDqv` |
| ISSUE-028 首答分支 | `8114b6aac5b11ce61120df7da139561e68e62432` | `xXiosbp_ttcFOR77wLPw5` |
| ISSUE-027 TCP TURN 与 ISSUE-029 分支顺序 | `c233e735301658c32de5e426879523bb27e2f792` | `JdpEZsvDLsFS02D4HRuSJ` |

各版本均接入现有 :3000 代理。应用 `0015` 迁移前保留 PostgreSQL 备份，迁移后 Web 与 Worker 健康检查通过。迁移前后都记录了 28 个账户、112 个线程、437 条消息和 27 件产物。隔离开发环境使用环回地址。

## 验收表

| 功能 | 浏览器或协议检查 | 证据 |
| --- | --- | --- |
| Bot | 普通用户用卡片创建、编辑并开始私聊。重开后保留配置。桌面多列、390 px 单列，覆盖长名称、有说明和无说明。系统 Bot 只在公开启用后可以使用。 | `workspace-management.spec.ts`，Bot 和创建弹框截图 |
| Skills | 普通用户创建并编辑自己的 Skill，一次绑定后实际运行读取当前内容。管理员创建平台 Skill，公开后普通用户可选，撤下后停止运行。另一用户不能读写或绑定我的 Skill。历史固定绑定仍可回放。 | `workspace-management.spec.ts`，AI LAN ISSUE-015 |
| MCP | 同一面板打开 GitHub、Linear 和自定义连接。受控服务覆盖保存、认证方式、发现工具、失败后重试、断开和重新连接，跨账号操作被拒绝。 | `mcp-management.spec.ts`，`ag-ui-protocol.spec.ts`。GitHub、Linear 的个人账号授权待独立复测 |
| 频道成员 | 创建者邀请真人，第二账户独立接受，添加 Bot 卡片。标题显示人数、智能体数、在线数。测试重复成员、双标签在线去重、删除频道和访问权收回。 | `channel-realtime.spec.ts`，`channel.spec.ts`，成员截图 |
| 频道回复 | 主对话保留父消息。普通消息和邮箱文本不触发 Bot。真实 @Bot 创建唯一回复线程，同一父消息重试和多个 Bot 共用该线程。打开、关闭、刷新和继续回复在同一地址恢复。 | `channel.spec.ts`，桌面与 390 px 回复截图 |
| 私聊历史 | 同一个 Bot 可新建独立私聊，空线程也进入历史。列表有参与者、摘要和时间。通过行菜单重命名、归档、恢复和删除，旧链接按服务端权限处理。 | `workspace-management.spec.ts` |
| WebRTC | 两个独立账号检查双向 DataChannel 确实打开并传输。断开全部访客标签后发消息，访客重连通过历史补齐，内容只出现一次。未授权用户连接信令和读历史均被拒绝。 | `channel-realtime.spec.ts`，两端发送/接收计数。实际 LAN 同时覆盖 Chromium 直连和 Orca Electron 的 TCP TURN |
| Composer 和消息 | 下表列明输入、附件、草稿、消息动作、排队与设备依赖。图片和产物结合真实存储检查。 | `composer-actions.spec.ts`，`channel-composer.spec.ts`，`ag-ui-protocol.spec.ts`，AI LAN ISSUE-019 |
| AG-UI | 通过真实 POST SSE 检查运行、正文、公开推理、工具调用、暂停、批准、拒绝、恢复、停止、断流重试和游标。审批绑定发起账号。重复提交和重放保留一条用户消息和一条最终 Bot 回复。 | `ag-ui-protocol.spec.ts`，回复与审批截图 |
| 管理弹框 | Bot、Skill、MCP、频道、成员、Thread、消息、Provider、模型和存储的管理表单使用 Dialog。删除、移除、断开使用 AlertDialog。 | 浏览器操作，`admin.spec.ts`、`providers.spec.ts`，impeccable 静态扫描 |
| 迁移 | 迁移前后核对账户、消息、会话、产物数量。既有频道保留原 ID，最早仍可用的时间线作为主对话。旧独立线程仍接受原链接并沿用渠道权限。 | LAN 发布记录，`0010` 至 `0015` 迁移 |
| 项目开发 Skills | 17 项 Assistant UI Skills 和 10 项 AG-UI Skills，随分支提交并锁定项目范围。 | 下方清单与 `skills-lock.json` |

## Composer 核对表

| 功能 | 复测入口和结果 |
| --- | --- |
| 输入和发送 | 同一真实私聊测试自适应文本框、Enter、Shift+Enter、中文 IME 阻止误发和按钮发送。移动端使用发送按钮，Enter 可以另起一行。总结建议产生可编辑草稿。 |
| @ 与斜杠 | 频道输入 `@` 从已加入的 Bot 里选择。输入 `/` 显示命令，方向键和 Enter 可选择。删除手输提及后，普通消息可以独立发送。 |
| 附件 | 添加素材可选择或上传，Composer 可粘贴和拖入 PNG、JPEG、WebP，发送前可预览和移除。实际图片模型测试包括两张同名 PNG 的不同像素，以及图片从父消息传入子线程。 |
| 草稿与模型 | 草稿按账号和 Thread 保存，刷新后保留文字、选图和模型选择。切换账号或 Thread 使用各自的草稿。模型能力决定能否发送图片和调用工具。 |
| 忙、停、排队和错误 | 任务运行时手动加入队列，停止后仍可恢复草稿；错误状态允许重试。等待审批时显示同一任务，刷新后可以处理。 |
| 引用与消息动作 | 选中符合条件的文本后点引用，已发送的引用跟随历史恢复。复制使用系统剪贴板，编辑用 Dialog，支持重新生成、分支切换和反馈。 |
| 产物 | 从消息或产物列表预览、选择产物版本、引用和下载，频道回复中也可发起审阅。产物自己的历史仍保留。 |
| 语音 | 支持浏览器可用的朗读和听写接口。LAN 使用 HTTP，听写需要 HTTPS 或浏览器受信任的本机环境，还需要设备麦克风授权。双向语音会话需要单独的实时语音服务。声音播放和实体麦克风需要设备验收。 |

## 从正常入口复测

1. 在 LAN 登录后打开 **我的 Bot**。在账号甲创建带名称和模型的 Bot。在 **Skills** 创建个人 Skill，进 Bot 的操作菜单绑定。重开确认仍勾选，开始私聊并发送一条消息。用账号乙核对个人 Skill 不在自己的列表。用管理员在 **平台管理 → 平台 Skills** 创建并公开一条测试 Skill，再到普通账号浏览、选择。验完撤下。
2. 在 **我的 Bot → MCP → 自定义 MCP** 点 GitHub 或 Linear 查看官方端点和 Bearer 凭据字段。需要外部服务权限的测试使用单独获准的账号凭据。受控夹具可用自定义连接 `https://botbot-ai-fixture.test:8443/mcp`，认证选择 **无**，保存后展开工具列表。临时填无效路径检查失败提示和保留的输入。保存正确路径后检查重新检测、断开及重新连接。 [Assistant UI MCP 配置](https://www.assistant-ui.com/elements/mcp-config) · [User-managed MCP](https://www.assistant-ui.com/docs/tools/user-managed-mcp) · [GitHub 官方集成](https://github.com/github/github-mcp-server/blob/main/docs/host-integration.md) · [Linear 官方集成](https://linear.app/docs/mcp)
3. 甲在 **频道** 创建本轮测试频道，点标题旁的 **邀请** 发送到乙的注册邮箱，乙在频道页 **站内邀请** 加入。甲经 **频道设置 → 添加 Bot** 用卡片加入 Bot。两个独立浏览器上下文打开同一频道，等显示 **WebRTC 已连接**，双方互发各一句。查看状态区的 `data-rtc-open`、`data-rtc-sent`、`data-rtc-received`，预期各是 1。乙开第二标签时甲应报告两条连接，在线人数保持 2。关闭乙两页，再发一条消息。乙重新进入会从历史看到它，接收计数仍是 0。 [WebRTC DataChannel](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels)
4. 甲在主对话输入 `@`，用方向键选中加入频道的 Bot 后发送。主时间线的父消息出现 **打开回复线程** 或回复数。桌面并排打开，390 px 显示独立回复视图。复制该地址刷新，保持同一个父消息。关掉回复后继续频道主对话。成员从未授权账号直接打开主对话或回复地址时由服务器拒绝。 [Assistant UI ThreadList](https://www.assistant-ui.com/docs/primitives/thread-list) · [Composer](https://www.assistant-ui.com/docs/primitives/composer)
5. 在普通账号的自定义 MCP 保存上面的 HTTPS 夹具。在测试 Bot 绑定它，模型选 **BotBot AI 验收夹具 · 公开摘要与远程工具协议长名称测试模型**。私聊发送 `/ai-fixture mcp-write round3-allow-你的唯一后缀`。出现 **批准执行** 后刷新，确认同一请求仍可批准。再用一个新后缀发 `/ai-fixture mcp-write round3-deny-你的唯一后缀` 并拒绝。对照工具结果，一个返回 `AI_R1_WRITE_OK_V1`，一个显示远程操作未执行。用 `/ai-fixture summary` 展开公开推理，用 `/ai-fixture slow` 测停止与断流恢复。 [AG-UI 架构](https://docs.ag-ui.com/spec/1.0/architecture) · [中断和恢复](https://docs.ag-ui.com/spec/1.0/basic/patterns/interrupt-resume)
6. 私聊侧栏点击 **新建线程** 两次，为同一个 Bot 创建两条私聊。两条空线程均可重开。通过行菜单改名、归档和恢复，再在本轮创建的数据上试删一条。点回旧链接检查回退。

独立 tester 的两套普通账号存放在部署主机的 `/run/user/1000/botbot-round3-tester.env`，文件权限为 `0600`。管理员沿用主机上单独保管的环境文件。协调者通过已有安全渠道提供登录信息。真实外部 MCP 服务的令牌只填入连接表单。

## 本机执行

使用 [README 的初始化步骤](../README.md#从空环境启动) 准备隔离 PostgreSQL、MinIO、普通账号注册和管理员环境。用同一个 `BOTBOT_TEST_URL` 指向隔离 Web。协议夹具可以用现有 [HTTPS 夹具流程](ai-lan-round-2.md)；本机受控运行也可为 `scripts/ai-fixture/server.mjs` 设置 `BOTBOT_AI_FIXTURE_LOOPBACK`、`BOTBOT_AI_FIXTURE_DIR` 和 `PORT`。Web 与 Worker 使用相同授权环境，测试端通过私有文件读取模型凭据。

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
BOTBOT_TEST_URL=http://localhost:5300 pnpm test:e2e \
  tests/e2e/channel.spec.ts tests/e2e/channel-realtime.spec.ts \
  tests/e2e/workspace-management.spec.ts tests/e2e/composer-actions.spec.ts
BOTBOT_TEST_URL=http://localhost:5300 pnpm test:e2e \
  tests/e2e/ag-ui-protocol.spec.ts tests/e2e/mcp-management.spec.ts
```

后两条协议用例需要 `BOTBOT_AG_UI_FIXTURE_URL` 和 `BOTBOT_AI_MODEL_KEY_FILE`。没有安装 Playwright 锁定浏览器时，用 `CHROMIUM_PATH` 指向已安装的 Chromium。真实 LAN 图像和旧 Skill 回归使用 `BOTBOT_AI_LAN=true` 和单独的测试管理员配置。平台模型的测试使用 [README 中的受控 Provider 路由](../README.md#复现测试与恢复演练)。

## 实测记录

- Node.js 24.23.0 环境通过 lint、类型检查和生产构建。Vitest 9 个文件通过，20 个用例通过。3 个文件中的 5 个用例由其专项演练开关跳过。浏览器分批运行，覆盖 Bot 与 Skills、私聊线程、频道管理、WebRTC、Composer、MCP、Provider、AG-UI、存储和窄屏导航。
- 实际 LAN 上的两个 Chromium 上下文通过正常登录。双方各建立了一条 DataChannel，发送和接收计数分别为 1。选用的 ICE 候选对是 host/host。乙离线时的消息由服务端历史补齐，实时接收计数保持 0。开启触控仿真的 390 px 视图验证了 Enter 换行和触控发送。[LAN 双账号与协议记录](screenshots/round3/lan-observations.json)
- LAN 的受控 HTTPS 模型实测了公开推理、正文、工具审批通过与拒绝，捕获相同 Thread 恢复的两种审批决定。另在 LAN 通过 ISSUE-015 的旧 Skill 固定绑定和 ISSUE-019 的同名 PNG 像素回归。
- 流式停止、断流、重放、审批的负向权限检查、子线程 DataChannel、双标签在线去重、移除成员后的旧链接权限、产物跨回复线程修订和旧版下载在隔离生产构建通过。GitHub、Linear 的真实外部账号授权、跨不同网络的 TURN 接入、设备音频和 botbot-tester 独立验收待复测。

## ISSUE-027 和 ISSUE-029

| 问题 | 复测结果 | 证据 |
| --- | --- | --- |
| ISSUE-027 | Orca Chromium 156／Electron 45 的两个独立登录原先交换了 SDP，ICE gathering 已完成，但各自产生零候选。更新后两端各接收并接受一个 relay 候选，选中 relay/relay 对，ICE、DTLS、SCTP 都已连接。发送方向 A→B 和 B→A 的应用及 DataChannel 计数均各增加 1。乙离线期间的消息重进后只出现一次，接收计数为 0；新连接再发送时甲接收计数增加。 | [更新前 A](screenshots/round3/rtc-orca-a-before.json)，[更新前 B](screenshots/round3/rtc-orca-b-before.json)，[更新后 A](screenshots/round3/rtc-orca-a-after-transfer.json)，[更新后 B](screenshots/round3/rtc-orca-b-after-transfer.json)，[离线与重连](screenshots/round3/rtc-orca-app-result.json) |
| ISSUE-028 | tester 在 `xXiosbp_ttcFOR77wLPw5` 独立确认有／无公开摘要的首次流式回复到刷新始终只有一个分支。当前构建用真实私聊重测首答、编辑和刷新。 | `composer-actions.spec.ts`，[LAN 构建记录](screenshots/round3/issue-029-lan-result.json) |
| ISSUE-029 | `f3c177304454d099346ad1c25292ccf1f4aa568b` 按持久化消息序号恢复同级分支。原文 / 编辑在刷新后仍按 1/2 和 2/2 切换。再次编辑后 3/3 持久化，能回到 2/3 和 1/3 并重新生成真实 Bot 回复。 | [LAN 记录](screenshots/round3/issue-029-lan-result.json)，[桌面刷新](screenshots/round3/issue-029-edited-reload-desktop.png)，[390 px 刷新](screenshots/round3/issue-029-third-branch-reload-390.png) |

Orca 的代理网络策略禁用非代理 UDP，直接发送 TURN/TCP 到 LAN IP 的实际浏览器尝试也失败。与代理同主机的浏览器使用通过代理可信远端地址识别的环回 TCP TURN；其他 LAN 客户端获得 LAN TCP TURN，并可直接协商。应用的信令 join 先验证频道成员，才签发约一小时有效的 TURN 凭据。中继在配置的 LAN 地址监听，许可的目标限定 LAN 范围。为新环境生成配置见 `scripts/rtc/lan-turn.mjs`，启用 `compose.turn-lan.yaml`。当前验证覆盖部署主机上的独立 Orca 根与同机独立 Chromium 会话，独立 tester 和远端手机的中继仍以其网络实测为准。

## 浏览器截图

| 场景 | 截图 |
| --- | --- |
| Bot 工作区 | [桌面卡片](screenshots/round3/round3-lan-bots-desktop.png) · [390 px 卡片](screenshots/round3/round3-lan-bots-390.png) · [手机创建](screenshots/round3/round3-lan-create-bot-390.png) · [桌面编辑](screenshots/round3/round3-lan-edit-bot-desktop.png) |
| 频道与回复 | [桌面主对话与回复](screenshots/round3/round3-lan-reply-desktop.png) · [390 px 回复](screenshots/round3/round3-lan-reply-390.png) · [频道成员](screenshots/round3/round3-lan-channel-members.png) · [触控发送](screenshots/round3/round3-lan-channel-touch-390.png) |
| Skills 和 MCP | [Skills 卡片](screenshots/round3/round3-lan-skills-desktop.png) · [MCP 面板](screenshots/round3/round3-lan-mcp-390.png) |
| WebRTC | [Orca 桌面实拍](screenshots/round3/rtc-orca-lan-desktop.png) · [Orca 390 px 实拍](screenshots/round3/rtc-orca-lan-390.png) |
| 人工审批 | [390 px AG-UI 工具审批](screenshots/round3/round3-lan-ag-ui-approval-390.png) |

截图原件和上传包在部署主机的 `/tmp/botbot-round3-evidence`。ZIP 只包含上述图片、可分享的运行记录和验收指南。

## 项目级开发 Skills

Node.js `24.23.0`、pnpm `12.25.1`、官方 Skills CLI `1.10.0`。实际 `SKILL.md` 在 `.agents/skills`，条目、来源与内容哈希见 [skills-lock.json](../skills-lock.json)。项目内已有 `.codex/config.toml` 负责 Assistant UI 文档 MCP。这是开发文档连接。

- Assistant UI `53b2631fa16d2904e10d7cb9382bda4bec04649e`。实际文件共 17 个，目录为 `assistant-ui`、`cloud`、`copilots`、`elements`、`generative-ui`、`ink`、`markdown`、`observability`、`primitives`、`react-mcp`、`react-native`、`runtime`、`setup`、`streaming`、`thread-list`、`tools`、`update`。 [官方清单](https://github.com/assistant-ui/skills) · [Assistant UI LLM 指南](https://www.assistant-ui.com/docs/llm)
- AG-UI `327b88c55a59f1e74fb72f0ed446ab2e0161cf4b`。安装面向项目开发的 `ag-ui-a2ui-integration`（`1.1.1`）以及 `agui-dotnet-client-tools`、`agui-dotnet-human-in-the-loop`、`agui-dotnet-multimodal`、`agui-dotnet-protobuf`、`agui-dotnet-reasoning`、`agui-dotnet-server-tools`、`agui-dotnet-shared-state`、`agui-dotnet-streaming-chat`、`agui-dotnet-troubleshoot`。.NET Skills 为项目提供开发参考。 [AG-UI 官方 Skills](https://github.com/ag-ui-protocol/ag-ui/tree/main/skills) · [Skills CLI 项目安装说明](https://github.com/vercel-labs/skills/blob/main/docs/commands.md#skills-add)
