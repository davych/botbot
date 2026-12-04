# BotBot AI 第 2 轮 LAN 复测

使用现有 LAN 测试站和隔离账号。默认 Codex、受控公开摘要和像素夹具分别使用三个模型。用新建的 Bot、频道和合成记录复测，现有 tester 会话可以作为只读参考。 [LAN 测试站](http://192.168.2.128:3000/)

实测发布 `3eadc9e3c7a1ede266bf87e4713a4b16ab51a907`，LAN Web 构建 `pS5c4QFU46LAjigciz1or`。分别通过桌面和 390 px Chromium 浏览器验证，Orca 浏览器也从同一入口打开了公开摘要历史和系统 MCP 管理。

## 聊天中的 Assistant UI

原入口 `Thread` 用 `@assistant-ui/react@0.15.38` 的 Thread 和 Message primitives，加 `@assistant-ui/react-ag-ui@0.1.13` 的薄适配器提交消息。正文完成后的历史经过 Assistant UI，进行中的正文、推理摘要、工具进度和审批分别由 `ExecutionProgress` 和会话详情里的自有审批表单渲染。

现在以 Assistant UI 已锁定的 `useExternalStoreRuntime` 直接接入 BotBot 的持久化消息和 SSE，复用 AG-UI 适配器原先所用的底层 runtime。提交仍走 `/api/ag-ui`，其他标签和刷新通过任务游标恢复。`MessagePrimitive.GroupedParts` 分组正文、公开推理和工具调用。推理和通用工具使用官方 registry 的 Reasoning、Collapsible 和 ToolFallback。审批经 `respondToApproval` 进入任务发起者专属接口，停止和重试经 Assistant UI 的 Cancel、Reload primitives 调用既有任务接口。BotBot 用 `data` message parts 呈现 Skill 版本、解除绑定后的执行记录、执行模型和产物。 [官方 Thread](https://www.assistant-ui.com/elements/thread) · [消息分组](https://www.assistant-ui.com/docs/guides/part-grouping) · [ToolFallback](https://www.assistant-ui.com/elements/tool-fallback) · [工具审批](https://www.assistant-ui.com/docs/tools/tool-approvals)

系统、私人和频道 MCP 使用官方 `McpManagerPrimitive`、`McpServerPrimitive` 及项目的 shadcn 对话框。BotBot 的目录适配器读取原 `/api/mcp` 保存的作用域、版本和发现结果，编辑和测试仍经服务器。官方浏览器管理器的 OAuth PKCE、OAuth 回调与浏览器自动注册工具不适用于当前服务器管理的配置。本部署的连接支持无认证、Bearer 与自定义 API Key 请求头。HTTPS 夹具 1.0.0 只发布普通工具，记录和回执走 ToolFallback。 [官方 User-managed MCP](https://www.assistant-ui.com/docs/tools/user-managed-mcp) · [MCP Apps 资源协议](https://www.assistant-ui.com/docs/tools/mcp-apps)

## 复测步骤

1. 在隔离私聊选「BotBot AI 验收夹具 · 公开摘要与远程工具协议长名称测试模型」，发 `/ai-fixture summary`。观察公开摘要与正文增量，生成结束后展开「公开推理摘要」，刷新后再展开。普通 `Codex Local` 问答展示执行阶段与实际模型。发 `/ai-fixture slow` 后在任务运行时输入草稿，按 Enter，刷新同一 URL、切会话回来或停止。任务结束后手动发送。两个同账号标签页可以共同看到保存的草稿，一个草稿版本只创建一条消息。
2. 在系统 MCP 查 `AI R1 HTTPS MCP 254d21b2` v1，地址 `https://botbot-ai-fixture.test:8443/mcp`，保留受信任只读工具。在同一个隔离系统 Bot 绑定该连接，并按需要临时发布。先后发送 `/ai-fixture mcp-write r2-approve-唯一后缀` 和 `/ai-fixture mcp-write r2-deny-唯一后缀`。在对应回复的 ToolFallback 核对工具、连接、目标，以及 `marked → true`。刷新后分别批准与拒绝。另用一个新 ID，在待审批时点「停止任务」。到系统 MCP 用 `lookup_round1_record` 查三个 ID，期望依次为 `true`、`false`、`false`。用 `/ai-fixture mcp-fail 新ID` 复测失败和重试。每个命令使用不同合成 ID，结束后撤下临时 Bot。
3. 刷新后检查显式模型仍被选中。切到第二个会话，验证它有自己的默认或选择。选「Bot 默认」可撤销覆盖。用副本模型复测停用，保留原三条路由。会话会解释停用原因，并显示下一条将用的默认模型。运行记录可查固定的模型和连接版本，停止后重试仍使用原版本。
4. 在默认 `Codex Local` 的私聊打开「添加素材」，可看到当前不支持图片。改选「BotBot 图像像素验收」上传 A，选回 `Codex Local` 时确认图片仍在，发送按钮不可用。切回图像模型，以「请回显图片像素校验值。」分别发送 A、B，每次用同一个提示和文件名 `sample.png`。刷新后，两次用户原消息都能显示图片。在频道，可以把图片直接发给成员，选择 @Bot 后按照选中的 Bot 实际模型检查图片输入能力。

| 样本 | 图像 | 预期 SHA-256 |
|---|---|---|
| A | [sample.png](fixtures/round2/a/sample.png) | `207ad5df91a2669fc1f32b16ea99b7f0f0cbf2188df3797afa1fe315fb2db9f2` |
| B | [sample.png](fixtures/round2/b/sample.png) | `2feaf015a879f04c49db7f3e354ef0e370de3e858742e04815fbacfbaadc9b12` |

两个样本均为 32×24、8-bit RGB PNG。图像模型 `botbot-round2-image-pixels-v1` 的 LAN 配置 ID 是 `1e2328ef-3779-42c0-87d4-b368fb46d2d2`，文本、流式、图片输入能力已启用，工具调用和公开摘要能力关闭。Worker 从私有存储读取获准素材，将图片以内联 `image_url` 数据传给 `https://botbot-ai-image-fixture.test:8443/v1/chat/completions`。夹具解码为 sRGB 像素，用 RGB 字节计算 SHA-256，在流式正文回显 `BOTBOT_IMAGE_PIXELS_V1` 和校验值。素材原件继续由会话成员权限保护。本文样本提供普通 PNG 的复测基准。

<img src="screenshots/ai-r2-draft-390.png" width="310" alt="运行中刷新后，文字草稿和选中的 sample.png 都已恢复">
<img src="screenshots/ai-r2-image-history-390.png" width="310" alt="刷新历史后的两个同名 PNG 和不同的像素校验值">

[390 px 审批卡实测](screenshots/ai-r2-mcp-approval-390.png)

## 在已存在的 LAN 环境运行

沿用 [第 1 轮启动说明](ai-lan-check.md) 的 Compose 项目、实际可路由的 IPv6 测试子网、第一套名称受限 CA 和私有存储。给图像夹具签独立的受限证书，将两份公开 CA 拼接供 Web 与 Worker 读取。

```bash
export BOTBOT_AI_IMAGE_FIXTURE_CERTS="$XDG_RUNTIME_DIR/botbot-ai-image-certs"
export BOTBOT_AI_FIXTURE_CA_BUNDLE="$XDG_RUNTIME_DIR/botbot-ai-fixture-ca-bundle.pem"
bash scripts/ai-fixture/certificates.sh "$BOTBOT_AI_IMAGE_FIXTURE_CERTS" botbot-ai-image-fixture.test
cat "$BOTBOT_AI_FIXTURE_CERTS/ca.pem" "$BOTBOT_AI_IMAGE_FIXTURE_CERTS/ca.pem" > "$BOTBOT_AI_FIXTURE_CA_BUNDLE"

compose_ai2() {
  docker compose --env-file .env.codex-local -p botbot-codex-local \
    -f compose.yaml -f compose.release.yaml -f compose.codex.yaml \
    -f compose.ai-fixture.yaml -f compose.ai-image-fixture.yaml "$@"
}
compose_ai2 build lan-web worker bootstrap
compose_ai2 run --rm --no-deps bootstrap
compose_ai2 up -d --no-deps --no-build --wait ai-image-fixture lan-web worker
compose_ai2 exec -T lan-web cat .next/BUILD_ID
```

Playwright 跑真实 LAN。用开发管理员配置图像模型，并创建专用合成会话。首次运行通过 `BOTBOT_AI_IMAGE_KEY_FILE` 读取图像夹具的密钥文件，不需要把密钥写入仓库。

```bash
export BOTBOT_AI_LAN=true BOTBOT_TEST_URL="http://$BOTBOT_CODEX_LAN_IP:3000"
export BOTBOT_AI_MODEL_KEY_FILE="$BOTBOT_AI_FIXTURE_CERTS/model-key"
export BOTBOT_AI_IMAGE_KEY_FILE="$BOTBOT_AI_IMAGE_FIXTURE_CERTS/model-key"
export BOTBOT_AI_EVIDENCE=/tmp/botbot-ai-r2-evidence
# 从隔离测试环境载入 BOTBOT_AI_ADMIN_EMAIL 和 BOTBOT_AI_ADMIN_PASSWORD
CHROMIUM_PATH=/usr/bin/chromium pnpm test:e2e tests/e2e/ai-lan.spec.ts
```

Chromium 153.0.8010.12 与 Orca 浏览器验证了中文版本下载名。此环境的 Chrome for Testing 159.0.8154.6 在下载事件中给出通用名 `download`，同一响应的 `Content-Disposition`、链接文件名和下载内容均已核对。

## Assistant UI 开发资源

官方 `setup`、`elements`、`tools`、`react-mcp` 已按项目范围复制到 `.agents/skills/`，锁定于 `assistant-ui/skills` 提交 `53b2631fa16d2904e10d7cb9382bda4bec04649e`。项目目录内运行 `npx --yes skills@1.10.0 list --agent codex` 查看；可用下面的命令在新 checkout 按相同版本安装。 [官方 Skill 仓库](https://github.com/assistant-ui/skills/tree/53b2631fa16d2904e10d7cb9382bda4bec04649e)

```bash
npx --yes skills@1.10.0 add \
  https://github.com/assistant-ui/skills/tree/53b2631fa16d2904e10d7cb9382bda4bec04649e \
  --skill setup elements tools react-mcp --agent codex --copy --yes
codex mcp get assistant-ui-docs --json
```

在受信任的 checkout，Codex 从 `.codex/config.toml` 读取 `assistant-ui-docs`，Streamable HTTP 端点为 `https://www.assistant-ui.com/mcp`。已用 `initialize` 和 `tools/list` 验证。可用文档工具包含 `search_docs`、`read_page`、`list_pages` 和 `get_navigation`。这是开发查阅连接，测试聊天由 BotBot 的独立 HTTPS 夹具服务。 [官方开发资源](https://www.assistant-ui.com/docs/llm) · [Codex 项目配置](https://developers.openai.com/codex/config-basic)

项目的 `components.json` 已登记官方风格感知 registry。生产聊天使用从 `new-york/tool-fallback`、`elements-reasoning` 和 `elements-collapsible-root` 取得的组件，适配现有 `cn` 和中文文案。`thread` 的分组和槽位接入现有会话布局。 [官方 registry CLI](https://www.assistant-ui.com/docs/cli)
