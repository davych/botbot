# ISSUE-036 · 消息送达状态对比度

修复已发布到原固定 LAN。Web 构建 `KZxse7iK3yBrVyuUivkJk`，提交 `f4b864e316e1cde454c38e4d4db489f6dc0f4de4`。部署 Worker 为 `9d731ff6ec3201a823b15a9ff53edf1aef3dcb5c`。复现基线为 `wKiqmx1hoEAFWbZ6gBKTE`，Web 提交 `1ffc26a6f52bd9dc68b817ec35b395477932cb39`。运行容器与实际 HTTP 均已核对构建号。 [固定验收站](http://192.168.2.128:3000/)

[delivery.tsx](../src/components/chat/delivery.tsx) 中的持久回执和临时发送状态共用气泡配色。普通状态采用现有次要内容前景色。失败和待确认用现有危险色与该角色颜色混合，保留红色区分、状态文字、确认图标和状态语义。

## Chromium 实测

页面以默认浅色打开。测试从 DOM 的计算样式读取文字和逐层实际背景，在 sRGB 中合成透明背景并计算 WCAG 相对亮度。气泡为不透明 `#f5f5f5`，状态文字字号 12 CSS px，状态节点背景透明，节点和气泡不透明度均为 1。用完整计算值判定普通文字是否达到 4.5∶1。 [WCAG 2.2 SC 1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)

| CSS 视口 | 频道主对话「已发送」 | Bot Chat「已发送」 | 回复 Thread「已发送」 |
| --- | --- | --- | --- |
| 1440 × 901 | 4.34923169 → 16.44407503 | 4.34923169 → 16.44407503 | 4.34923169 → 16.44407503 |
| 320 × 545 | 4.34923169 → 16.44407503 | 4.34923169 → 16.44407503 | 4.34923169 → 16.44407503 |
| 390 × 844 | 4.34923169 → 16.44407503 | 4.34923169 → 16.44407503 | 4.34923169 → 16.44407503 |

| 频道状态 | 旧文本／背景 | 旧对比度 | 新文本／背景 | 新对比度 |
| --- | --- | --- | --- | --- |
| 已发送 | `#737373`／`#f5f5f5` | 4.34923169 | `#171717`／`#f5f5f5` | 16.44407503 |
| 正在发送 | `#737373`／`#f5f5f5` | 4.34923169 | `#171717`／`#f5f5f5` | 16.44407503 |
| 发送失败 | `#e7000b`／`#f5f5f5` | 4.37511870 | `#c50b16`／`#f5f5f5` | 5.60998220 |
| 发送结果待确认 | `#e7000b`／`#f5f5f5` | 4.37511870 | `#c50b16`／`#f5f5f5` | 5.60998220 |

320 px 和 390 px 使用 Chromium 触控视口。部署的工作区采用浅色方案。Chromium 切换到深色系统偏好时仍使用这套配色，复测的回执同样达到阈值。原始记录保留未四舍五入的计算值。 [修复前计算](screenshots/issue-036/before.json) · [修复后计算](screenshots/issue-036/after.json)

| 实拍 | 修复前 | 修复后 |
| --- | --- | --- |
| 1440 × 901 频道 | [旧频道](screenshots/issue-036/before-1440-channel-persisted.png) | [新频道](screenshots/issue-036/after-1440-channel-persisted.png) |
| 320 × 545 Bot Chat | [旧私聊](screenshots/issue-036/before-320-chat-persisted.png) | [新私聊](screenshots/issue-036/after-320-chat-persisted.png) |
| 390 × 844 回复 Thread | [旧回复](screenshots/issue-036/before-390-reply-persisted.png) | [新回复](screenshots/issue-036/after-390-reply-persisted.png) |
| 1440 × 901 发送失败 | [旧失败提示](screenshots/issue-036/before-1440-channel-failed.png) | [新失败提示](screenshots/issue-036/after-1440-channel-failed.png) |

## 功能回归

既有 Playwright 用例加入对比度断言，覆盖 1440 px 频道发送与带原消息 ID 的恢复、320 px Bot Chat、390 px 实际 @Bot 回复 Thread。新断言在旧构建读到 4.34923168556426 并失败，修复的隔离生产构建上三条目标用例通过。类型检查、lint、impeccable 检查和生产构建通过。

固定 LAN 重开三种会话并核对回执。浏览器注入一次合成拒收，以及连续三次 502 模拟发送结果无法确认；两条消息均用原发送 ID 成功重试，刷新后各保留一条持久回执。发送中、失败与待确认继续使用状态语义，确认回执继续显示文字和勾选图标。

可独立复测同一轮合成数据，测试账号沿用安全交接。 [频道](http://192.168.2.128:3000/?thread=84381e1f-330a-4eef-82c8-475a9232921f) · [Bot Chat](http://192.168.2.128:3000/?thread=4378a4a1-9424-49a2-883d-f64287a96635) · [回复 Thread](http://192.168.2.128:3000/?thread=84381e1f-330a-4eef-82c8-475a9232921f&reply=b1d97d6a-15d7-4227-9083-6c1e2076bac5)

完整可转交 ZIP 位于 `/tmp/botbot-issue-036/botbot-issue-036.zip`，包含全部尺寸的实拍、浏览器计算记录和功能回归输出。独立复验待 botbot-tester 在此构建完成。
