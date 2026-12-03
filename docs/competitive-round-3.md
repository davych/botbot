# BotBot 竞品升级第三批

固定验收站为 [BotBot LAN](http://192.168.2.128:3000/)，工作分支为 `typescript-web-agent-mvp`。第三批功能来自 `b9666ef7313a40930f1a2f2585cd6b024e386663`。首次发布的 Web 构建为 `LSbJ8VMYRhXS_akL46-D1`，提交 `f4072d0e327ac867eaf46f1515598fc03366e511`。减少动态效果的补充构建为 `jKAYMZdPF8-ldP47KX4If`，提交 `70616f77de86efc38aecbdabfeaea1f49736c67b`。第三批的独立复测基线为 Web 提交 `1ffc26a6f52bd9dc68b817ec35b395477932cb39`，构建 `wKiqmx1hoEAFWbZ6gBKTE`。Worker 为 `9d731ff6ec3201a823b15a9ff53edf1aef3dcb5c`，沿用已迁移的数据库。该构建已通过固定地址 HTTP 响应和运行容器中的 Next.js 构建号交叉核对。

## COMP-49–72

| 编号 | 实施位置与开发验收 |
| --- | --- |
| COMP-49 | `chat/details.tsx` 的就绪卡显示业务标题、类型、版本与动作。真实 CSV 从频道的产物列表打开原请求，回复线程中的目标消息被定位并突出。 |
| COMP-50 | `artifacts/catalog.tsx` 使用标题、类型、来源 Bot 和更新日期过滤。私聊与频道均有入口。LAN 频道有三件产物，标题和类型各命中一件，所选 Bot 三件，未来起始日期零件。 [筛选记录](screenshots/comp3/catalog-filters.json) |
| COMP-51 | `chat/conversation.tsx` 在宽屏并行打开产物区，保留 Composer 和正在读的消息。长 Chat 真实滚轮定位后，面板打开、关闭时同一消息偏移均为 −362 px，草稿内容保留。桌面幻灯片可用方向键换页。独立验收后也在回复 Thread 接通了并排预览。 [私聊交互记录](screenshots/comp3/interaction-result.json) · [回复 Thread 并排补测](reply-preview-qa.md) |
| COMP-52 | `artifacts/pane.tsx` 窄屏采用独立视图。390 px 触控账号预览、比较、关闭，各自回到原触发按钮或同一回复线程。 [390 px 预览](screenshots/comp3/reading-390.png) |
| COMP-53 | `artifacts/version-comparison.tsx` 比较所选版本，各自可下载。实际读书会对照 300 与 350 元。隔离浏览器直接引用 Markdown 第 1 版生成第 3 版，验证结果只沿所选第 1 版。 [390 px 对比](screenshots/comp3/reading-version-compare-390.png) |
| COMP-54 | `shared/contracts/artifacts.ts` 保留业务标题、版本和扩展名。从产品下载并实开两版 Markdown、CSV 和三页 PPTX，逐文件核对名称、MIME 和内容。 |
| COMP-55 | `artifacts/preview.tsx` 和 `artifacts/download.tsx` 区分预览失败和下载未提交。浏览器各模拟一次 503，重试读取相同产物版本，下载内容与原版保持一致。 |
| COMP-56 | 经 `api/artifacts` 在每次预览或下载时重新鉴权。实测撤销浏览器临时下载链接，刷新选中第 1 版重新下载得到同一字节，再从原回复重新打开。 [重取记录](screenshots/comp3/download-again.json) |
| COMP-57 | `chat/thread.tsx` 显示保存中，真实对象持久化后才出现就绪卡。隔离 MinIO 的真实失败经一次恢复操作写入同一文件，另有下载未提交的错误入口。 [文件保存恢复](collaboration-receipts-qa.md) |
| COMP-58 | 第二普通账号加入前版本下载为 404，公开无登录请求为 401，接受邀请后从真实回复中打开四个版本。四个 MinIO 对象独立核对 MIME、大小及数据库 SHA-256。PPTX 跨账号导出的幻灯片 XML 一致，ZIP 时间戳可变。 [对象记录](screenshots/comp3/object-integrity.json) |
| COMP-59 | `chat/conversation-inputs.ts` 和 `chat/attachments.tsx` 隔离 Chat 草稿。窄屏同时粘贴一张可用图、一张瞬时失败的图和一张超大图，逐文件提示，重试仅发送失败项，两张有效图和原文刷新恢复。已有同浏览器跨账号隔离及切换模型后的合法图片回归。 [草稿补测](chat-navigation-fixes.md) |
| COMP-60 | 从频道真实调用 `create_document`、`create_table`、`create_presentation`，检查 15 个合成姓名、原预算 300 元、修订 350 元、跨格式引用和持久化版本。 [下载记录](screenshots/comp3/reading-acceptance.json) |
| COMP-61 | 工作区保留导航、标题、消息区、Composer 和侧面板。并排产物区较窄时，频道标题和动作分行。实测 1440、1280、390 和 320 CSS px。390 和 320 px 主页面没有横向溢出。 [桌面产物面板](screenshots/comp3/reading-artifact-catalog-desktop.png) |
| COMP-62 | 部分实证。Chromium 390、320 px 触控仿真缩短可视区至 545 px 后可访问发送、新建 Chat、Chat 列表并返回，中文 IME 组合键有浏览器事件回归。实体软键盘和中文输入法仍待设备验证。 [320 px 输入区](screenshots/comp3/compact-320-keyboard-height.png) |
| COMP-63 | Chromium 原生页面缩放 200%，1440 px 宽的标签回流到 720 CSS px。以键盘打开频道设置和编辑表单，名称、保存、发送均可触达。两次 Escape 将焦点逐层退回。 [原生缩放记录](screenshots/comp3/native-zoom.json) |
| COMP-64 | 浏览器键盘路径覆盖导航、发送、历史搜索、预览与幻灯片换页。真实审批从会话消息区按两次 Shift+Tab 到待审批入口，再按两次 Tab 选择拒绝。 [审批焦点](screenshots/comp3/keyboard-tool-approval-desktop.png) |
| COMP-65 | `workspace-sidebar.tsx`、`bot-chat-controls.tsx` 和 `composer-input.tsx` 提供 Bot、Chat 和提及候选的可访问名称。浏览器检查可访问性树、方向键确认、打开自动聚焦和 Escape 回触发位置。独立读屏器的语音输出仍待设备验证。 |
| COMP-66 | `chat/details.tsx` 和 `thread-list.tsx` 使用排队、进行、完成、失败和未读文本。已看过的 Chat 收到新消息后显示未读，重新进入清除，同一 Bot 列表不会引入其他会话。用运行、失败、成功及不同账号列表做浏览器检查。 [ISSUE-036 送达状态对比度回归](delivery-contrast-qa.md) |
| COMP-67 | 窄屏的常用发送、附件、Chat、预览与返回入口具命名和触控空间。测试对比弹框、工具审批及 390 px 两个同名长 Bot 的触控身份和独立点击目标。 [长名称修复](history-navigation-fixes.md) |
| COMP-68 | 复测无历史、无筛选结果、未配置及无权页面。无权 Chat 保留当前地址，提示不可用和返回入口；有权限的 Chat 步骤保持原名称与草稿。 [路由修复](chat-navigation-fixes.md) |
| COMP-69 | `bots.tsx` 当前配置显示可用模型、Skill 和同权限 MCP。390 px 实际保存失败时保留字段，改说明后成功关闭并回焦点。随后该 Bot 实际运行读取新指令，另一个 Bot 的配置保持原值。 [Bot 重试记录](screenshots/comp3/bot-config-retry.json) |
| COMP-70 | `chat/thread.tsx` 展示执行模型和已知用量，标签区分实际、估计与未记录。真实读书会第 2 版的已记录输入 34,607、输出 582，另外覆盖估计和缺失数据。 [用量检查](screenshots/comp3/usage-and-auth-check.json) |
| COMP-71 | 公开摘要、工具详情、加载占位及弹框根据系统减少动态效果设置控制动画。用展开详情、面板切换和同一消息锚点复测。 [动态效果记录](screenshots/comp3/reduced-motion.json) |
| COMP-72 | 112 条消息分页、长名称、混合文档与脱网都有实证。断网首发可恢复原草稿和发送目标，网络恢复后同一发送标识只创建一条 Chat。 [历史复测](history-navigation-fixes.md) · [离线草稿复测](chat-navigation-fixes.md) |

## 15 人读书会

普通账号甲在频道绑定独立的 Codex Local Bot，使用真实 `@` 选项在主对话发送。三个产物工具都通过原父消息的回复线程使用。预览原方案并按 **引用预览版本**，要求加入 50 元机动经费，下载的第 2 版引用了已就绪的名单和简报。第二普通账号乙先尝试下载，再接受频道邀请，用触控视图重新打开同一线程验证权限。 [读书会回复线程](http://192.168.2.128:3000/?thread=cd31e89e-00ed-4d62-b6ab-59d03d0fda86&reply=0102e7a5-a77d-4654-8b20-d38c04b46fe4)

| 实际下载名 | 结果 |
| --- | --- |
| 15 人读书会执行方案 - 第 1 版.md | 831 字节，有 15 个姓名与 300 元预算。[Markdown 第 1 版](screenshots/comp3/reading-v1.md) |
| 15 人读书会执行方案 - 第 2 版.md | 1,050 字节，有相同 15 个姓名，新增 50 元机动，合计 350 元，并引用 CSV、PPTX 第 1 版。[Markdown 第 2 版](screenshots/comp3/reading-v2.md) |
| 15 人读书会名单与预算 - 第 1 版.csv | 786 字节，含标题行共 20 行。15 个姓名分别列出，资料 15×12=180 元，茶水 15×3=45 元，场地 1×75=75 元，合计 300 元。[CSV 第 1 版](screenshots/comp3/reading-list.csv) |
| 15 人读书会现场简报 - 第 1 版.pptx | 71,224 字节，浏览器与 LibreOffice Impress 均打开了三页。独立渲染核对 15 个姓名及 300 元总计。[PPTX 第 1 版](screenshots/comp3/reading-brief.pptx) · [Impress 实际渲染](screenshots/comp3/reading-pptx-libreoffice.png) · [文件核对](screenshots/comp3/office-proof.json) |

首次 PPTX 生成遇到封面溢出和必需页标题不匹配，版面校验阻止了保存。调整为三个简洁的版式和一致的必需页标题后成功，列表里只保留一件简报。在隔离本机也分别实测了幻灯片修复和坏修订不得覆盖已发布版本。

- 桌面 [频道产物列表](screenshots/comp3/reading-artifact-catalog-desktop.png) · [并排标题修正前](screenshots/comp3/reading-catalog-before-header-desktop.png) · [私聊并排面板](screenshots/comp3/dock-reading-open-desktop.png) · [Markdown 预览](screenshots/comp3/file-reading-v2-md-desktop.png) · [CSV 预览](screenshots/comp3/file-reading-list-csv-desktop.png) · [PPTX 预览](screenshots/comp3/file-reading-brief-pptx-desktop.png)
- 窄屏 [390 px 预览](screenshots/comp3/reading-390.png) · [390 px 版本对比](screenshots/comp3/reading-version-compare-390.png) · [390 px 缩短可视区](screenshots/comp3/compact-390-keyboard-height.png) · [320 px 缩短可视区](screenshots/comp3/compact-320-keyboard-height.png)
- 可达性 [200% 缩放编辑](screenshots/comp3/reading-200-percent-chromium.png) · [实际工具审批焦点](screenshots/comp3/keyboard-tool-approval-desktop.png) · [390 px Bot 保存失败](screenshots/comp3/bot-config-retry-390.png)

## 从正常入口复测

1. 从安全交接渠道取得两个已授权普通测试账号，分别在两个浏览器上下文登录。甲通过 **频道 → 创建频道** 建立隔离频道，添加专用 Codex Local Bot，给乙发站内邀请。保留乙在接受前的下载权限负向结果。
2. 在主对话用 `@` 选择 Bot 后发送 15 人的合成名册和预算，打开该消息的回复。请 Bot 使用实际产物工具。依次请求方案、费用表和三页简报。简报页标题使用「读书会」「签到名单」「费用合计」，封面只保留短副标题，费用页保留跨文件引用。
3. 对方案点预览和 **引用预览版本** 再发送修订，要求增加 50 元机动和两个已交付产物引用。点 **对比版本**，分别下载两个版本。也可打开独立预览，选择第 1 版，刷新再下载。回原会话保留同一回复。甲与乙分别从该线程获取文件，乙也可从频道 **产物** 使用标题、类型、Bot 和时间筛选。
4. 在桌面以实际滚轮停在一条较长的消息内，输入草稿，再打开和关闭右侧产物区。390 px 或 320 px 通过独立视图的 **返回会话** 恢复。用 Chromium 浏览器缩放到 200% 核对发消息和编辑频道。打开系统减少动态效果后查看运行中摘要和工具。
5. 在两账号的隔离频道观察状态区的 `data-rtc-open`、`data-rtc-sent`、`data-rtc-received`。互发各一条后两端为 1/1/1。让乙离线，甲发另一条，乙重进的状态为 1/0/0，三条历史按发送顺序各出现一次。甲确认删除该测试频道后，两个在线成员均返回频道列表。乙手动重开旧链接时留在该地址，显示通用不可用状态。[DataChannel 和删除记录](screenshots/comp3/final-rtc.json)
6. 使用受控 HTTPS MCP 在普通账号测授权，给批准和拒绝使用独立合成记录 ID。现有记录使用 `lookup_round1_record` 回读。真实 GitHub 或 Linear 连接的令牌通过它们的权限通道处理。 [审批夹具和回读步骤](chat-navigation-fixes.md)

本机使用独立 PostgreSQL、MinIO、Web 与 Worker，初始环境见 [README](../README.md#复现测试与恢复演练)。AG-UI 和 MCP 回归使用受控 HTTPS 服务，`BOTBOT_AG_UI_FIXTURE_URL` 指向夹具，`BOTBOT_AI_MODEL_KEY_FILE` 指向权限限制的本机密钥文件。按环境提供 `CHROMIUM_PATH`。

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
BOTBOT_TEST_URL=http://127.0.0.1:5300 pnpm test:e2e \
  tests/e2e/bot-chat-workflow.spec.ts tests/e2e/composer-actions.spec.ts \
  tests/e2e/ag-ui-protocol.spec.ts tests/e2e/screenshots.spec.ts \
  tests/e2e/slides.spec.ts tests/e2e/channel-realtime.spec.ts \
  tests/e2e/private-chat-navigation.spec.ts tests/e2e/history-navigation.spec.ts
```

## 前序发布与独立验收

| 检查点 | 实际 Web 构建 | 版本与状态 |
| --- | --- | --- |
| ISSUE-027、029 | `JdpEZsvDLsFS02D4HRuSJ` | Web `c233e735301658c32de5e426879523bb27e2f792` 包含 `f3c177304454d099346ad1c25292ccf1f4aa568b`。两根 Orca Electron 会话的 ICE 中继、DTLS、SCTP 与真实收发，以及编辑分支 1/2、2/2、3/3 恢复已开发验证。ISSUE-028 已独立通过。 [第 3 轮验收](ai-lan-round-3.md) |
| COMP-01–24 | `t76PZG-1Swo5jN398g7Nc` | Web `b96c1bdf03d38a979b890ae5f82950d908ca58f1`。独测在后续 `aOgUIhNs9C5ha_Cs5jZhG` 得 13 通过、10 部分、1 失败；后续回归及修复单列。 [第一批验收](competitive-round-1.md) |
| COMP-25–48 | `aOgUIhNs9C5ha_Cs5jZhG` | Web 和 Worker `1531fe161f2d360adf0bda0c616b4c3c2f57cf78`。独测 11 通过、12 部分、1 未验证；COMP-35 夹具、历史和四 Bot 回执单列。 [第二批验收](competitive-round-2.md) |
| ISSUE-030、031、COMP-35 | `SswHacFZzM2dK-cVkVdPA` | Web `3e2e995afe03c445675bb1aefe10d5d2ce15a03c`，Worker 为 `1531fe1`。失效地址与真实滚轮读位均独立复验通过。受控 MCP 的批准、拒绝、回读、跨账号拒绝及第一批补测见记录。 [Chat 修复与审批](chat-navigation-fixes.md) |
| ISSUE-032、033、035 | `-_7g5g1t70WY96rFn7QoT` | Web `064db35ef0301bb3d62bd58f2519c1bb952a2b3f`，Worker 为 `1531fe1`。主频道与回复线程的八个焦点组合、112 条历史末页锚点、390 px 同名长 Bot 身份已开发验证。 [历史和触控修复](history-navigation-fixes.md) |
| ISSUE-034 | `aXyxk85K6-nuCQHUl9CQd` | Web 与 Worker `9d731ff6ec3201a823b15a9ff53edf1aef3dcb5c`。同一 20 人 1200 元→30 人 800 元任务每版三个中间回执、一件实文件；隔离 MinIO 故障恢复无需再次调用模型。 [四 Bot 回执](collaboration-receipts-qa.md) |

项目范围跟踪 27 项官方开发 Skills 和 `skills-lock.json`，包括 Assistant UI 17 项与 AG-UI 10 项。两个普通账号与独立管理员在固定站覆盖公开、撤下、所有权和已绑定的个人 Skill 运行。管理页编辑当前 Bot、Skill、MCP 配置。产物保留可打开、可引用的版本。 [项目 Skills 清单](ai-lan-round-3.md#项目级开发-skills) · [Skill 角色实测](screenshots/comp3/skill-roles.json)

## 验证结果与待验

Node.js 24、生产构建、类型和 lint 通过。Vitest 20 项通过，5 个 opt-in 项由专项开关跳过。14 条目标 Playwright 用例分组通过。密集注册触发 429 后按限流窗口分组重试，隔离环境使用其获准的 MCP 夹具。频道删除返回已在本机回归，私聊失效地址仍保持原 URL。实际 LAN 审批走受控 HTTPS MCP。实际 LAN 读书会走 Codex Local，PPTX 在浏览器预览并核对导出的 OpenXML。已测 Chromium 原生缩放、触控模拟和中文组合键事件。实体手机软键盘、中文输入法、读屏语音、设备朗读与麦克风、真实 GitHub／Linear 外部授权及跨网络 TURN 仍待相应设备或权限。修订后的第二批问题、首轮部分项目和第三批已附开发自测结果，等待独立 tester 的当前构建报告。 [环境与检查记录](screenshots/comp3/verification.json)

可传递压缩包及原始证据在部署主机 `/tmp/botbot-comp-49-72/`。压缩包包含本表、浏览器截图、独立检查结果和四个合成产物。账号和敏感调试数据通过既有安全渠道保管。
