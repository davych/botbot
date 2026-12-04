# 重做 BotBot 消息、频道线程与彩虹主题

![固定站桌面频道与回复线程](screenshots/rainbow-chat/channel-thread-desktop.png)

<img src="screenshots/rainbow-chat/thread-mobile-390.png" width="390" alt="固定站 390 像素视口的全屏回复线程">

## 固定站发布

| 状态 | Next.js 构建 | Web 源提交 | Worker 源提交 |
| --- | --- | --- | --- |
| ISSUE-037 已发布基线 | `C4sxhHLsN0glytlzLhy4i` | `293267dc7ad32a19fbdf1264e70569f1669e5f4b` | `05a6b5c6f87a9de5249422c651b3415b8b18fde9` |
| 本轮固定站 | `ZX2SNKSOHTJwsBFszaLeZ` | `2103c16f03af334c12f9ecdc18da4282faa5209f` | `05a6b5c6f87a9de5249422c651b3415b8b18fde9` |

从固定地址的 HTTP 页面和 `lan-web` 容器核对了构建号，从运行镜像标签核对了两个提交。发布前的联合备份包含数据库快照、116 个对象和校验清单。上线只替换 LAN Web，沿用现有 Worker、数据卷和存储。日期修复提交仍在本分支历史中，独立报告在本机 `/tmp/botbot-issue-037/report.md`。 [固定站](http://192.168.2.128:3000/)

## 使用和验收

自己的消息根据登录账号的 ID 靠右，其他成员和 Bot 靠左。头像在气泡外侧，现有图片优先，图片缺失或失败时用固定颜色的成员简称或 Bot 图标。桌面悬停、键盘聚焦和触屏入口共用同一个线程操作。已有回复时，摘要显示最近参与者头像和回复数。入口交互参考了 Slack 的线程说明，视觉采用 BotBot 的彩虹主题和组件。 [Slack 线程说明](https://slack.com/help/articles/115000769927-Use-threads-to-organize-discussions)

| 体验 | 固定站结果 |
| --- | --- |
| 收发与恢复 | 两个独立登录会话互相收发。每个账号看同一条消息时，发送者和接收者的左右位置互换。核对了等待发送、头像加载和失败回退、消息时间、刷新后位置与代码块。头像加载使用合成图片。 |
| 频道线程 | 用键盘和触屏从无回复的原消息打开线程，从头像和回复数再次打开。两位成员同时请求同一条原消息会打开同一个线程。验证切换、关闭、频道草稿及滚动恢复，线程跟帖保存在各自的线程。 |
| 分隔线 | 桌面鼠标向两边拖动并滑出视口，实测宽度钳制为 324 和 720 像素。左右方向键、Shift、Home、End 均通过。窗口缩到 1056 像素时最大回复宽度为 436，缩到 960 像素时转为全屏。恢复桌面、切换线程、关开和刷新均复用了上次宽度。 |
| 触屏 | Chromium 的 320 × 620 和 390 × 844 触屏视口均验证了 44 像素回复入口、打开、输入、点发送、关闭和恢复频道的位置。页面和线程消息区没有横向溢出。 |
| Bot 与预览 | Codex Local 在固定站实际完成合成私聊，自己的消息靠右，Bot 和头像靠左。另用受控流式模型观察到第一段和最终文本，检查了流式头像与刷新后的历史。真实 Worker 在频道线程生成了文档，通过消息文件卡片打开对应版本，在桌面和两种窄屏验证了预览内容与关闭后的焦点。 |

从旧构建取得同一合成频道的多消息画面，用预览镜像比较两侧头像、线程层次及导航。实拍发现频道选中底色被组件覆盖，触屏入口实测 32 像素，随后将选中色接入组件变量并把命中区域扩到 44 像素。固定站桌面实测选中项为 `rgb(255, 201, 110)`，右栏为 444 像素。复现命令见 README。 [README](../README.md) · [浏览器用例](../tests/e2e/rainbow-chat.spec.ts)

## 可直接附图的 PNG

截图由 Orca 从实际局域网地址采集。画面只包含合成账号、合成频道、公开测试文案与 Bot 的实际回复。

| 画面 | PNG 本机绝对路径 |
| --- | --- |
| 桌面频道与并排线程 | `/home/davy/orca/workspaces/botbot/typescript-web-agent-mvp/docs/screenshots/rainbow-chat/channel-thread-desktop.png` |
| 390 像素全屏线程 | `/home/davy/orca/workspaces/botbot/typescript-web-agent-mvp/docs/screenshots/rainbow-chat/thread-mobile-390.png` |
| 320 像素全屏线程 | `/home/davy/orca/workspaces/botbot/typescript-web-agent-mvp/docs/screenshots/rainbow-chat/thread-mobile-320.png` |

## 检查记录与范围

- 固定站本轮两个 Playwright 用例通过。构建和提交核对在 `/tmp/botbot-rainbow-35/release.txt`，浏览器记录在 `/tmp/botbot-rainbow-35/lan-final.log`，普通模型完成状态在 `/tmp/botbot-rainbow-35/ordinary-model.json`。
- 生产构建、TypeScript、ESLint 和 Impeccable 检测通过。Vitest 在同一台机器的独立已迁移数据库通过 23 项，另有 5 项按现有条件跳过。记录在 `/tmp/botbot-rainbow-35/vitest-isolated-retry.log`。
- 另跑了一条旧 Composer 测试。它在 ISSUE-037 版和本轮版都因排队状态文案断言失败，期望「任务排队中」，两版实际均为「正在连接…」。对照日志为 `/tmp/botbot-rainbow-35/baseline-composer.log` 和 `/tmp/botbot-rainbow-35/preview-final.log`。
- 实测范围为本机 Chromium 155 与 Orca 浏览器，手机宽度使用浏览器触屏模拟。真机软键盘、系统返回手势和 Safari 留待实机核验。
