# BotBot 竞品升级第二批

本轮使用 `typescript-web-agent-mvp`。第一批对照构建为 `t76PZG-1Swo5jN398g7Nc`。第二批 Web 与 Worker 的部署提交均为 `1531fe161f2d360adf0bda0c616b4c3c2f57cf78`，固定 LAN 构建为 `aOgUIhNs9C5ha_Cs5jZhG`。 [BotBot LAN 验收站](http://192.168.2.128:3000/)

## COMP-25–48

| 编号 | 实施与检查 |
| --- | --- |
| COMP-25 | `chat.ts` 用服务端顺序分段读取。 `conversation-history.ts` 合并稳定消息 ID。浏览器在 115 条消息上连续加载，核对锚点和无重复。 |
| COMP-26 | `thread.tsx` 在阅读旧消息时保留位置，显示新增数量和回到最新按钮。相同测试在浏览器读历史时通过真实 API 发送新消息。 |
| COMP-27 | `message-search.ts` 从当前 Chat 或频道范围查标题和命中片段。打开结果按消息 ID 读取实际页面，聚焦并短暂突出。 |
| COMP-28 | `message-search.tsx` 保留原范围和搜索词。 `workspace.tsx` 处理旧链接缺失，服务端重新校验访问。 |
| COMP-29 | `delivery.tsx` 显示发送中、已确认、失败和结果待确认。发出消息与 Bot 任务状态分别显示。 |
| COMP-30 | `delivery.tsx` 与 `conversation-inputs.ts` 保留失败请求，刷新后可恢复或以原标识重试。实际浏览器核对请求 ID 相同，确认后只显示一条。 |
| COMP-31 | `thread.tsx` 继续使用 Assistant UI 的公开推理和工具折叠控件，显示步骤、状态、正文，待审批时可展开目标。 |
| COMP-32 | `executions.ts` 按源消息整理运行、等待、完成、失败和停止。AG-UI 回放恢复对应任务；有已发起的远程写入且无结果时提示待核对。 |
| COMP-33 | 回复框适用于继续说明。协作面板的更新当前任务创建新的执行输入版本，带原文与回执。验证 20→30 人和 1200→800 元。 |
| COMP-34 | `collaborations.ts` 停止、重试和重新指派均绑定任务 ID。并行两频道检查，独立任务可完成。 |
| COMP-35 | 既有 AG-UI 审批行保留 Bot 和工具身份，对已知操作展示目标和字段，并显示批准或拒绝。受控 MCP 使用真实授权流程。 |
| COMP-36 | 协作面板单独记录交付的业务决定。服务端事务保证重复提交同一决定只返回原记录，反向覆盖和待处理版本的早期确认被拒绝。 |
| COMP-37 | `work.ts` 从服务端按权限汇总待处理，导航显示归属，点进同一 Chat 或频道回复及源消息。 |
| COMP-38 | `channels.tsx` 从频道标题列出真人及在线状态、Bot 及忙碌状态。邀请和添加沿用原鉴权，双标签按账号去重。 |
| COMP-39 | 频道父消息保留回复入口和当前协作版本，回复标题显示参与者。关闭移动端面板恢复主对话。 |
| COMP-40 | 提及失效时 `chat.ts` 拒收并说明可重新选择，Composer 保留原输入，失败记录可恢复。 |
| COMP-41 | `collaboration.tsx` 的交付负责人、方案、预算和审阅对应真实 Bot。仅交付负责人产出最终文件，协作者提供结构化回执。 |
| COMP-42 | 每一步保留具体角色、接收者、当前要求、状态和结果，同一个执行版本可回到源消息及各交接回复。 |
| COMP-43 | `collaborations.ts` 只把当前接受者的已完成步骤提供给后续执行。AG-UI 流记录稳定回执 ID，核对每个角色恰一条。 |
| COMP-44 | 重新指派保留原步骤和已完成回执；重复提交返回同一个替代任务。停止只作用于目标，未关联的频道继续工作。 |
| COMP-45 | 新版要求重新分发当前角色，旧版未完成任务结束或撤销。最终回复展示当前实际执行版本，保留旧版结果。 |
| COMP-46 | `state.ts` 按顺序查前置任务，审阅及负责人等待必要回执。被阻塞时显示原因和原步骤，可重新指派或重试，一版只调度明确选择的角色。 |
| COMP-47 | 交付面板显示每步分工、审阅及最终结果。真实应用对照检查最终文件如何采用审阅修正。 |
| COMP-48 | `conversation.tsx` 区分成员在线、WebRTC 和服务器历史同步。重连用稳定消息 ID 恢复原顺序。见实测和第 3 轮 DataChannel 记录。 |

## 复测

1. 在合成测试频道用标题边的 **搜索历史** 查任一旧消息，打开结果，再选择 **回到最新**。往上滚动读取更早消息。记录正在阅读时另一账户发送消息的顺序和锚点。
2. 在频道标题按 **分配任务**。先只选择交付负责人，再用相同输入创建一组方案、预算、审阅与交付负责人。父消息保留在主对话。
3. 在回复中打开 **协作任务** 查看各步骤、切到新版或旧版、回到原消息。更新参与人数及总预算。独立审批属于工具操作，业务决定在协作面板确认。
4. 在本轮创建的数据中停止一个待处理步骤并重新指派，用第二频道验证无关任务继续。用未加入的测试账号尝试打开协作、历史及搜索链接。测试账号走已有安全交接。

本机复测使用独立数据库、对象存储和 Worker。先从 README 初始化，再执行：

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
BOTBOT_TEST_URL=http://127.0.0.1:5300 pnpm test:e2e \
  tests/e2e/channel-collaboration.spec.ts tests/e2e/channel-realtime.spec.ts \
  tests/e2e/ag-ui-protocol.spec.ts tests/e2e/bot-chat-workflow.spec.ts
```

## 实际 LAN 对照

两个场景从普通账号在同一 LAN 部署中发起，均使用已配置的 Codex Local。浏览器从提交开始观察首次可见模型正文与可下载交付。表内是单次跑数，采样间隔约 0.25–2.2 秒。相同输入从 20 人、1200 元更新到 30 人、800 元。

| 场景 | 版本 | 首次正文 | 可下载交付 | Bot 步骤 | 模型调用 | 系统记录的输入／输出 tokens |
| --- | --- | --- | --- | --- | --- | --- |
| 单 Bot | 20 人 | 30.3 秒 | 30.3 秒 | 1 | 1 | 15,405／706 |
| 单 Bot | 30 人 | 35.0 秒 | 35.0 秒 | 1 | 2 | 32,164／800 |
| 四 Bot | 20 人 | 24.7 秒 | 101.2 秒 | 4 | 4 | 60,369／3,100 |
| 四 Bot | 30 人 | 26.7 秒 | 100.5 秒 | 4 | 5 | 91,869／3,152 |

两个场景各提交两次要求，无须手工在 Bot 间搬运，源页面和同一回复线程保留。单 Bot 完成独立算术自查。四 Bot 每版向负责人回交三个不同的 AG-UI 回执，最终文件明确采用了场地全时段、分组及兼岗等审阅意见。核对资料、茶水、场地和预留后，20 人已分配 480 元、剩 720 元，30 人已分配 560 元、剩 240 元。Codex Local 未提供本次任务的货币账单，表内使用系统记录的 tokens。 [单 Bot 会话](http://192.168.2.128:3000/?thread=bbdf1f3e-9507-4232-ab64-5aa0269208da&reply=c03ef3e0-85f3-4a85-a67d-f6516b785f99) · [四 Bot 会话](http://192.168.2.128:3000/?thread=308ca8e2-12ba-4204-afe0-3b33e8f4e2a7&reply=020bae8a-fd66-468d-9503-25e2aa425d5a)

- 四个实际下载的 Markdown 与各自的执行情况。 [单 Bot 第 1 版](screenshots/comp2/single-v1.md) · [单 Bot 第 2 版](screenshots/comp2/single-v2.md) · [四 Bot 第 1 版](screenshots/comp2/multi-v1.md) · [四 Bot 第 2 版](screenshots/comp2/multi-v2.md) · [AG-UI 记录和时间](screenshots/comp2/case-observations.json) · [用量](screenshots/comp2/recorded-tokens.json)
- 频道历史与状态，协作任务的桌面和窄屏实拍。 [桌面历史](screenshots/comp2/lan-history-anchor-desktop.png) · [390 px 频道](screenshots/comp2/lan-channel-realtime-390.png) · [四 Bot 桌面](screenshots/comp2/multi-v2-desktop.png) · [四 Bot 390 px](screenshots/comp2/multi-v2-390.png)
- 两个独立 Orca Electron 根会话在本构建真实互发。每端 open/sent/received 为 1/1/1，离线消息重进后仅出现在历史一次，接收计数保持 0，重新建立的 DataChannel 继续收发。 [实时观测](screenshots/comp2/lan-native-rtc.json) · [Orca 桌面](screenshots/comp2/lan-native-rtc-desktop.png) · [Orca 390 px](screenshots/comp2/lan-native-rtc-390.png)

本机生产构建、类型检查和 lint 通过。Vitest 20 项通过，5 项由专项开关跳过。浏览器回归通过 115 条历史的锚点与找回、同一发送 ID 恢复、两阶段任务管理、两个渠道互不影响、AG-UI 批准与拒绝、WebRTC、首发幂等及三次编辑分支。迁移 0017 的账户、线程、消息、产物计数保持 29／142／505／27。impeccable 对本轮主要界面静态扫描无命中。固定 LAN 实测用了独立数据和已有安全账号渠道，待独立 tester 复测。
