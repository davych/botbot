# 平台管理浏览器验收

截图和回归使用独立工作树的 Next.js 生产构建 `WLkBJA5uJXOXWlboCqkkf`。Web 绑定 `127.0.0.1:5436`，PostgreSQL 和 MinIO 由 `botbot-admin-platform-qa` Compose 项目提供。截图使用合成账号和 Provider 配置、私有 MinIO 测试桶及受控 MCP 夹具。配置面板中的已保存密钥为空白字段或显示为「已配置」。

## 浏览器与权限

在 Orca 的实际管理员会话中打开 `/admin`，验证桌面系统 MCP 详情、工具发现列表、Escape 关闭和 390 px 导航。手机从系统 MCP 切换到平台 Skills 后刷新，地址保留 `/admin#skills`，页面只呈现平台 Skills。独立 Chromium 会话以 1440 × 900 和 390 × 844 渲染全部五个模块，并核对触屏模式下的页面宽度。访客请求 `/admin` 返回 404，管理员登录后返回 200。

| 验收项 | 浏览器覆盖 |
| --- | --- |
| 导航 | 五个哈希直达及刷新，前进和后退，读取失败后重试，触屏分区菜单、短视口表单滚动及焦点返回。 |
| Provider 与模型 | 保存两类连接，在所属连接添加并探测模型。验证更换地址时必须重新填写密钥、已有密钥保持遮蔽。 |
| 对象存储 | 创建并编辑 MinIO，测试 put、get、head、hash、delete，错误地址返回提示，暂停及恢复写入。 |
| 账号与能力 | 普通账号访问后台返回 404，管理 API 返回 403。验证权限、停用撤销会话、模拟启用失败后重试。 |
| 平台 Skills | 创建、校验指令、公开及取消公开。核对普通账号目录与实际任务加载的 Skill。 |
| 系统 MCP | 检查预设，保存后发现工具，保留鉴权凭据，区分只读与需审批工具。验证发现失败、只读参数错误、实际只读调用、断开及重新检测。 |

## 截图

| 模块 | 桌面 1440 × 900 | 手机 390 × 844 |
| --- | --- | --- |
| Provider 与模型 | [连接列表](screenshots/admin-platform/providers-desktop.png) · [连接详情与所属模型](screenshots/admin-platform/provider-panel-desktop.png) | |
| 对象存储 | [当前配置和五项读写结果](screenshots/admin-platform/storage-probe-desktop.png) | |
| 账号与能力 | [账号列表](screenshots/admin-platform/accounts-desktop.png) · [普通账号权限](screenshots/admin-platform/account-panel-desktop.png) | |
| 平台 Skills | [公开状态与版本](screenshots/admin-platform/skills-desktop.png) | [资源列表](screenshots/admin-platform/skills-390.png) · [分区导航](screenshots/admin-platform/navigation-390.png) |
| 系统 MCP | [连接列表](screenshots/admin-platform/mcp-desktop.png) · [连接检测结果](screenshots/admin-platform/mcp-panel-desktop.png) | [认证配置和保存](screenshots/admin-platform/mcp-edit-390.png) |

## 检查命令

```sh
pnpm lint
pnpm typecheck
pnpm test --maxWorkers=1
pnpm build
pnpm test:e2e tests/e2e/admin.spec.ts tests/e2e/providers.spec.ts \
  tests/e2e/workspace-management.spec.ts tests/e2e/mcp-management.spec.ts \
  --grep-invert 'Bot Chat history persists' --reporter=line
```

生产构建、lint 和类型检查通过。Vitest 的并行运行有三项集成测试超时，串行复跑 23 项通过、5 项按条件跳过。专项 Playwright 回归 8 项通过。

额外运行的旧 Chat 历史用例在 `Chat 列表` 入口处超时，当前聊天页在侧栏直接显示对话。实际 GitHub、Linear 凭据、第三方对象存储、LAN HTTPS MCP 和共享发布入口均未纳入本轮验证。

发布时沿用现有数据库和部署参数。在最新 MVP 上集成提交后，按现行流程重建 Web，并用管理员会话核对五个哈希地址。
