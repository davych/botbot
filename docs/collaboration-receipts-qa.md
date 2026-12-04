# ISSUE-034 · 四 Bot 协作回执与实际文件交付

固定站 [192.168.2.128:3000](http://192.168.2.128:3000/) 的 Web 构建为 `aXyxk85K6-nuCQHUl9CQd`。Web 和 Worker 代码提交均为 `9d731ff6ec3201a823b15a9ff53edf1aef3dcb5c`。迁移 0018 只新增存储状态及用量来源字段，备份可读。迁移前后的账户、线程、消息、产物计数均为 29／199／975／31。

用既有普通测试账号和真实 Codex Local，从频道分配方案、预算、审阅及交付负责人，再在同一回复线程选择「更新当前任务」。在任务面板切换原版和新版。从三个角色回复可展开全文。负责人回复可打开预览并下载文件。

| 输入 | 中间回执 | 交付 |
| --- | --- | --- |
| 20 人／1200 元 | 三个不同的结构化回执。浏览器展开逐条读得到，负责人 AG-UI 收到三个回执 ID。 | 一件可打开的 Markdown，一个实际就绪事件。文件内为 20 人和 1200 元。通过浏览器下载并与同版本接口字节比较。 |
| 30 人／800 元 | 新版有自己的三个回执，旧版和原链接继续可读。 | 一件可打开的 Markdown，一个实际就绪事件。文件内为 30 人和 800 元。下载和原版互不覆盖。 |

隔离生产环境用真实 MinIO 的不存在测试桶复现文件保存失败。三个协作回执正常保存，交付任务显示「重试保存文件」，失败时无可下载文件。恢复原测试存储后重复提交重试，返回同一重试任务。只保存已生成的内容，无额外模型调用，最终一件 222 字节的真实 Markdown。固定站没有修改存储配置来注入故障。

首次验收轮询在活动任务期间遇到数据库连接池等待超时。恢复页面后检查原来的两个任务版本，两个版本均继续完成，没有重复提交任务。此轮实际联调使用的受影响测试登录会话已轮换。

- [两版实际记录](screenshots/collaboration-receipts/multi-observation.json) · [第一版真实文件](screenshots/collaboration-receipts/multi-v1-download.md) · [第二版真实文件](screenshots/collaboration-receipts/multi-v2-download.md)
- [第一版角色面板](screenshots/collaboration-receipts/multi-v1-desktop.png) · [第二版角色面板 390 px](screenshots/collaboration-receipts/multi-v2-390.png) · [展开新版审阅](screenshots/collaboration-receipts/multi-v2-review-expanded.png) · [第二版真实预览](screenshots/collaboration-receipts/multi-v2-file.png)
- [隔离上传失败](screenshots/collaboration-receipts/failed-save-390.png) · [仅保存后完成](screenshots/collaboration-receipts/retry-save-ready-390.png) · [存储重试记录](screenshots/collaboration-receipts/storage-failure.json)
