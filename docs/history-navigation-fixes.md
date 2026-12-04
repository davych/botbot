# BotBot 历史定位与 Bot 身份修复

固定站 [192.168.2.128:3000](http://192.168.2.128:3000/) 的 Web 构建为 `-_7g5g1t70WY96rFn7QoT`。Web 提交 `064db35ef0301bb3d62bd58f2519c1bb952a2b3f`，其中 `b6f8250` 修复历史，`064db35` 修复 Bot 身份。Worker 提交 `1531fe161f2d360adf0bda0c616b4c3c2f57cf78`。同一分支 `typescript-web-agent-mvp`。无需数据库迁移。

| 项目 | 固定站旧构建 | 此次固定站自测 |
| --- | --- | --- |
| ISSUE-032 | 已加载的第 105 条获得焦点。未加载的第 8 条滚到正确消息，但焦点停在 BODY，无高亮。 | 主频道及回复线程各查已载与未载消息，桌面和 390 px 共 8 次，全部落到正确 URL 和消息。实际 DOM 焦点落在命中，高亮短暂出现，Tab 从该消息上的操作继续。独立本机浏览器也通过连续搜索同一条及迟到旧请求。 |
| ISSUE-033 | 从 50→100 条，锚点 60→59.5 px。100→112 条最后一次，锚点 60→28 px。 | 50→100 条 60→59.5 px。100→112 条 60→60 px。两次均是原消息 ID，最终 112 个 ID 与持久历史顺序完全一致。此路径与 ISSUE-030 的切出再返回独立测量。 |
| ISSUE-035 · COMP-15 | 实际从创建 Bot 到启用粗指针的 390 px 浏览器，两条完全同名 Bot 的内容高 96 px，父行高 44 px。长名和说明被裁掉。 | 同名不同说明两行高 112 px，仅后缀不同的两行高 96 px，四个身份同屏完整。四个触屏点击各自打开自己的最近 Chat，返回侧栏准确，桌面 Tab 和 Enter 也通过。 |

在隔离生产构建中复跑四条 Playwright 测试，包括两个私聊导航 P2，全部通过。生产编译、类型检查、格式差异及 UI 扫描通过。此轮粗指针为 Chromium 触控环境。

- **ISSUE-032** [旧未载命中](screenshots/history-navigation/before-search-unloaded.png) · [桌面主频道](screenshots/history-navigation/fixed-search-main-unloaded-1440.png) · [390 px 回复线程](screenshots/history-navigation/fixed-search-reply-unloaded-390.png) · [八次实际结果](screenshots/history-navigation/fixed-history-result.json)
- **ISSUE-033** [旧末页](screenshots/history-navigation/before-page-last.png) · [修复后中间页](screenshots/history-navigation/fixed-page-100.png) · [修复后末页](screenshots/history-navigation/fixed-page-112.png) · [原构建测量](screenshots/history-navigation/before.json)
- **ISSUE-035** [旧 390 px](screenshots/history-navigation/before-coarse-bot-identity-390.png) · [四个 Bot 同屏](screenshots/history-navigation/after-coarse-bot-identity-390.png) · [桌面键盘路径](screenshots/history-navigation/after-bot-keyboard-1440.png) · [触控几何记录](screenshots/history-navigation/after-bot-identity.json)
