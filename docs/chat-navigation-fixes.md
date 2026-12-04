# BotBot 首批导航修复

固定站 [192.168.2.128:3000](http://192.168.2.128:3000/) 的 Web 构建为 `SswHacFZzM2dK-cVkVdPA`。Web 提交 `3e2e995afe03c445675bb1aefe10d5d2ce15a03c`，Worker 提交 `1531fe161f2d360adf0bda0c616b4c3c2f57cf78`。两者均在 `typescript-web-agent-mvp`。本次 Web 发布无需迁移。

| 项目 | 旧构建实际结果 | 新构建实际结果 |
| --- | --- | --- |
| ISSUE-030 · COMP-16 | 桌面和 390 px 在长消息读到中途，切频道再返回，原 Chat 与草稿还在，阅读位置掉到末尾。 | 桌面同条消息内偏移 362→362 px，390 px 为 370→370 px，草稿与地址保留。切另一 Bot、浏览器后退前进、回到最新均通过。离开时新增消息通过历史恢复，并显示回到最新。独立复验的真实滚轮路径通过。 |
| ISSUE-031 · COMP-17 | 两种失效链接均跳到另一条可发送的 Chat。 | 实际删除过的本人 Chat、另一普通账号的私聊都保留原 URL，显示通用提示与「返回 Bots」，无 Composer。合法旧链接、已停用 Bot 的历史、延迟 404 后迅速换 Chat 均通过。独立复验通过。 |
| COMP-15 | 此检查点开放长 Bot 名称换行。 | 粗指针 390 px 独立复验发现外层仍固定 44 px，见 ISSUE-035。随后检查点单独记录修正。 |
| COMP-07 / COMP-11 | 独测缺材料保留及账号切换覆盖。 | 同一合法频道附件在切到不兼容模型并刷新后仍可预览，发送被阻止，切回兼容模型后可以发送。两个普通账号在同一浏览器、同一频道各自恢复自己的草稿、模型和图片。 |
| COMP-12 / COMP-20 | 双击防重通过，断网首发待验。 | 浏览器断网首发保留草稿和待确认项，验证服务端无 Chat。恢复后以原客户端运行 ID 重试，只有一条用户消息、一个运行和一个持久 Chat。 |
| COMP-22 / COMP-24 | 列表加载和实际运行状态缺独测覆盖。 | 追踪真实慢运行显示「进行中」，延迟返回真实列表响应展示加载状态，Esc 回到触发器。未读计数仍在当前会话的「回到最新」入口，Chat 列表未提供跨会话的持久已读记录。 |
| COMP-23 | 个人记忆归属待验。 | 一条个人记忆可从同用户同 Bot 的两条 Chat 找到，另一 Bot 不继承。另一账号直接访问返回 404。 |
| COMP-08 | 组合事件检查通过。 | 实体中文输入法、设备软键盘尚待现场验证。 |

生产编译、类型检查、ESLint、impeccable 检查通过。独立本机环境的 Vitest 20 通过，5 个按环境跳过。Playwright 两个导航回归通过。第一次运行 Vitest 读取了旧本机实例的配置并发现未迁移表结构。按隔离环境重跑后得到上面的结果。

## 材料

- [实际读位与路由记录](screenshots/chat-navigation/fixed-result.json) · [旧构建复现](screenshots/chat-navigation/baseline-result.json) · [首批补验记录](screenshots/chat-navigation/first-batch-coverage.json)
- [桌面恢复读位](screenshots/chat-navigation/fixed-return-1440.png) · [390 px 恢复读位](screenshots/chat-navigation/fixed-return-390.png) · [桌面失效链接](screenshots/chat-navigation/fixed-deleted-1440.png) · [390 px 失效链接](screenshots/chat-navigation/fixed-deleted-390.png)
- [兼容切换保留图片](screenshots/chat-navigation/fixed-incompatible-existing-image-390.png) · [断线恢复](screenshots/chat-navigation/fixed-offline-first-send-390.png) · [Chat 列表加载](screenshots/chat-navigation/fixed-chat-list-loading-390.png) · [实际运行](screenshots/chat-navigation/fixed-chat-list-running-390.png)

## COMP-35 · 固定测试站审批

在 [固定 LAN 站](http://192.168.2.128:3000/) 的 Web 构建 `SswHacFZzM2dK-cVkVdPA` 实测。Web 提交 `3e2e995afe03c445675bb1aefe10d5d2ce15a03c`，Worker 提交 `1531fe161f2d360adf0bda0c616b4c3c2f57cf78`。使用现有合成模型和 HTTPS MCP 夹具。其写入只修改测试进程中的合成记录。

1. 使用已分配的普通测试账号从安全登录通道登录。通过「我的 Bot → MCP」选择该账号已有的合成连接，或用端点 `https://botbot-ai-fixture.test:8443/mcp` 新建 **自定义 MCP**，开启允许已声明的只读工具，认证选无。保存可发现 `lookup_round1_record` 和 `mark_round1_checked`。
2. 新建测试 Bot，选名为「BotBot AI 验收夹具 · 公开摘要与远程工具协议长名称测试模型」的模型，为 Bot 选上述自定义 MCP。只有管理员的系统 Bot 才能绑定原系统连接「AI R1 HTTPS MCP 254d21b2」。
3. 在该 Bot Chat 将后缀换成唯一的合成小写字母、数字、连字符，完整记录 ID 不超过 48 字符。先在「测试工具」选择 `lookup_round1_record`，输入同一个 `recordId`，确认 `marked` 为 `false`。
4. 分别发送 `/ai-fixture mcp-write comp35-唯一后缀-approve` 和 `/ai-fixture mcp-write comp35-另一后缀-deny`。出现审批卡后刷新，核对连接名、记录 ID 和 `marked → true`，第一条按「批准执行」，第二条按「拒绝」。
5. 用同一连接的 `lookup_round1_record` 复查两条记录。批准的值是 `true`，拒绝的值是 `false`。换另一普通账号审批，服务端返回 404。

开发已实际完成以上两个分支和回读。正常 Chat 使用 AG-UI 事件订阅，刷新保留待审批项。旧测试中已有的系统连接仍沿用原权限。此路径使用受控夹具。GitHub、Linear 等外部账号授权路径待持有相应权限的账号验收。

[审批记录](screenshots/chat-navigation/approval-results.json) · [批准前 390 px](screenshots/chat-navigation/mcp-approve-390.png) · [拒绝前 390 px](screenshots/chat-navigation/mcp-deny-390.png)
