# COMP-51 · 频道回复和产物并排

固定 LAN 实际 Web 构建为 `cyTLKZUN6WvvqR-E2MLJH`，Web 提交 `4ada984fdc37a374911c6fc67169b9550b1a7f93`，Worker 提交 `9d731ff6ec3201a823b15a9ff53edf1aef3dcb5c`。独立先发布的 ISSUE-036 对比度修复为 `KZxse7iK3yBrVyuUivkJk`，提交 `f4b864e316e1cde454c38e4d4db489f6dc0f4de4`。前后 Web 镜像标签与固定地址的 Next.js 构建均已核对。 [固定站](http://192.168.2.128:3000/) · [ISSUE-036 验收](delivery-contrast-qa.md)

聊天区宽至少 960 CSS px 时，从回复 Thread 内打开产物，回复和预览分列显示。预览、版本比较和下载沿用原来的产物组件。当前回复内的消息和 Composer 均可操作，侧栏仍可导航。窄屏继续全屏预览，返回原回复。关闭预览后保持同一可见消息及偏移和草稿，同时把焦点送回预览入口。

## 固定站实测

基线在 1440 与 1280 px 打开 672 px 宽的模态预览，覆盖回复线程并阻止 Composer 操作。复测沿用同一条授权读书会回复，用实际滚轮进入消息中段再打开第 1 版方案。宽屏展开后可继续编辑同一份草稿。局部关闭、Esc、关闭整条回复及浏览器返回／前进均已验证。 [授权测试回复](http://192.168.2.128:3000/?thread=cd31e89e-00ed-4d62-b6ab-59d03d0fda86&reply=0102e7a5-a77d-4654-8b20-d38c04b46fe4)

| 视口 | 预览形态 | 原消息偏移，CSS px |
| --- | --- | --- |
| 1440 × 901 | 并排，回复 568.3 px、预览 615.7 px | -132.00 → -132.00 → -132.00 |
| 1280 × 901 | 并排，回复 491.5 px、预览 532.5 px | -132.00 → -132.00 → -132.00 |
| 390 × 844 | 全屏片层，宽 390 px | -259.00 → -259.00 |
| 320 × 545 | 全屏片层，宽 320 px | -117.75 → -117.75 |

桌面依次列出打开前、并排后、关闭后。窄屏列出打开前和返回后。完整消息 ID、左右面板宽度、焦点及草稿复验保存在计算记录。 [基线记录](screenshots/comp51/before.json) · [当前构建记录](screenshots/comp51/after.json)

| 实拍 | 基线 | 修复后 |
| --- | --- | --- |
| 1440 × 901 | [模态预览](screenshots/comp51/before-1440-preview.png) | [回复、Composer 与产物](screenshots/comp51/after-1440-preview.png) |
| 1280 × 901 | [模态预览](screenshots/comp51/before-1280-preview.png) | [并排显示](screenshots/comp51/after-1280-preview.png) |
| 390 × 844 | [旧窄屏预览](screenshots/comp51/before-390-preview.png) | [全屏及返回](screenshots/comp51/after-390-preview.png) |
| 320 × 545 | [旧短高预览](screenshots/comp51/before-320-preview.png) | [短高全屏](screenshots/comp51/after-320-preview.png) |

本机使用隔离 PostgreSQL、MinIO 和受控 Worker。新增浏览器用例在基线因只显示模态预览而失败。修复后的生产构建通过并排发送、读位、草稿、返回焦点以及既有三种产物和版本回归。类型检查、lint、impeccable 与生产构建通过。

```sh
BOTBOT_TEST_URL=http://127.0.0.1:5300 pnpm test:e2e tests/e2e/screenshots.spec.ts
```

## 独立报告的部分通过项

独立报告以 `wKiqmx1hoEAFWbZ6gBKTE` 为基线，24 项中 11 项通过、13 项部分通过。下列补证是开发自测。复测账号仍从安全交接取得，固定站的存储和平台模型服务仅用于正常路径。

| 编号 | 证据与可复测入口 |
| --- | --- |
| COMP-51 | 当前构建已修复。用上述授权回复，在 1440、1280 px 打开第 1 版方案，预览旁可直接编辑回复。降到 390 或 320 px，预览从全屏返回同一处。 |
| COMP-53 | 隔离生产浏览器从第 1 版引用并生成第 3 版，内容保留第 1 版原句，生成请求新增签到说明。独立复测可在自建 Markdown 已有第 2 版时选第 1 版并点击「引用预览版本」，再发送自己的修订。 |
| COMP-56 | 固定站以浏览器脚本撤销一次临时下载链接，刷新后仍选中第 1 版，重下一份文件，字节与旧文件相同。回产品原回复再次打开同一版本。 [重取结果](screenshots/comp51/download-again.json) |
| COMP-57 | 线上就绪和实际可下载已独立验证。真正保存失败与同次重试在专用 MinIO 上验证，故障模拟仍使用该隔离方案。 [存储恢复](collaboration-receipts-qa.md) |
| COMP-58 | 两账号的访问控制与文件取得已独立通过。开发侧对读书会各版本的原对象核对 MIME、大小和 SHA-256，原始记录可供复查。 [原对象核对](screenshots/comp51/object-integrity-original.json) |
| COMP-62 | 浏览器 390 × 844、320 × 545 的回流、全屏和返回已实测。实体手机软键盘及中文输入法依赖设备。 |
| COMP-63 | Chromium 原生缩放至 200%，表单和 Composer 进入 720 CSS px 回流。频道设置与编辑表单可仅用键盘打开，两次 Escape 逐层送回焦点。 [原生缩放结果](screenshots/comp51/native-zoom.json) · [实际 200% 截图](screenshots/comp51/reading-200-percent-chromium.png) |
| COMP-64 | 使用受控 HTTPS MCP 和合成记录。Tab／Shift+Tab 到达待审批，拒绝按钮有实际可见焦点，Enter 提交拒绝并出现未执行回执。可依照受控审批的登入与创建记录步骤复测。 [键盘实拍](screenshots/comp51/supplement-keyboard-approval.png) · [审批夹具](chat-navigation-fixes.md) |
| COMP-65 | 已独立检查 Chat 列表和频道提及的可访问名称、候选选中态和 Escape 返回。实体读屏语音仍需对应设备。 |
| COMP-66 | ISSUE-036 已单独发布。当前构建复核已发送文字仍为 16.44408∶1。12 CSS px 的已发送、发送中、失败和待确认详见独立修复记录。 |
| COMP-68 | 在独立空模型数据库关闭演示模式。普通用户建立 Bot 时模型栏必填，服务端返回 400。管理员可打开「添加连接」，编辑表单关闭后焦点回到触发按钮。 [隔离环境结果](screenshots/comp51/unconfigured.json) · [390 px 普通用户](screenshots/comp51/supplement-unconfigured-390.png) |
| COMP-69 | 保留独立保存失败与重试结论。用原测试账号新开专用 Bot Chat，实际发送 `/ai-fixture skill`，返回 `BOTBOT_AI_SKILL_V2`。 [Skill 实证](http://192.168.2.128:3000/?thread=6dbe9310-3ef2-453b-97a0-9fe24b92b0b4) |
| COMP-70 | 当前构建的真实方案任务有实际输入和输出用量。同一页面另使用浏览器隔离响应夹具验证「估计 126」及「1 步未记录」显示。 [实际用量与页面夹具](screenshots/comp51/supplements.json) · [用量实拍](screenshots/comp51/supplement-usage-status.png) |

独立复测已确认 ISSUE-027、029、033、035、COMP-35 和 ISSUE-034 的正常交付。ISSUE-032 已确认主频道未载及 390 px 回复已载，超 50 条回复的未载命中可用既有长回复夹具补测。实际手机输入和读屏、外部 GitHub／Linear 授权及跨网络 TURN 仍需要相应设备、账号或网络条件。

一次浏览器诊断记录包含隔离 QA 会话令牌，已注销该会话并验证旧会话返回 401，新会话正常使用。

完整证据包位于 `/tmp/botbot-comp51/botbot-comp51.zip`。桌面和手机宽度的原图、浏览器计算以及两个发布的准确映射随包提供。
