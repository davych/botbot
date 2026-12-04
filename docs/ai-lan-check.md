# AI 回复与工具 LAN 验收

这套验收沿用 `botbot-codex-local` 的 PostgreSQL、MinIO、LiteLLM 和宿主机 Codex 桥。LAN 代理监听宿主机私网 IPv4 的 TCP 3000，转发到独立的 `lan-web` 环回端口 `5388`。Web 和 Worker 共用该测试环境。

## 启动

使用现有 `.env.codex-local` 和 Node.js 24。为夹具选用测试主机实际获配的全局 IPv6 前缀内一段空闲子网，在启动终端设置 `BOTBOT_AI_FIXTURE_SUBNET`。Docker 的 IPv6-only `internal` 网络只接入 `lan-web`、Worker 和夹具，桥接模式为 `isolated`，夹具没有宿主机映射端口。系统 MCP 仍要求 HTTPS、允许的源、公开地址范围和 DNS 检查。证书的 DNS 名称为 `botbot-ai-fixture.test`。签发时生成的 CA 有名称约束，只有 `lan-web` 和 Worker 通过 `NODE_EXTRA_CA_CERTS` 载入该 CA。 [Docker 隔离桥接模式](https://docs.docker.com/engine/network/port-publishing/#gateway-modes)

```bash
export BOTBOT_AI_FIXTURE_CERTS="$XDG_RUNTIME_DIR/botbot-ai-fixture"
export BOTBOT_RELEASE_TAG=ai-lan-check
bash scripts/ai-fixture/certificates.sh "$BOTBOT_AI_FIXTURE_CERTS"

compose_ai() {
  docker compose --env-file .env.codex-local -p botbot-codex-local \
    -f compose.yaml -f compose.release.yaml -f compose.codex.yaml -f compose.ai-fixture.yaml "$@"
}
compose_ai build lan-web worker bootstrap
compose_ai run --rm --no-deps bootstrap
compose_ai up -d --no-deps --no-build --wait ai-fixture lan-web worker
```

设置 `BOTBOT_CODEX_LAN_IP` 为现有 LAN 站的地址。确认 `lan-web` 健康后，将已有用户服务指向 `5388`。`BOTBOT_CODEX_NODE_BIN` 可指定 Node.js 24 的绝对路径。

若此主机已安装 `botbot-codex-lan.service`，用 `systemctl --user restart botbot-codex-lan.service` 应用代理代码或配置。首次以临时服务启动 LAN 入口时，可使用以下命令。

```bash
systemctl --user stop botbot-codex-lan
systemd-run --user --quiet --collect --unit=botbot-codex-lan \
  --property=Restart=on-failure --property=RestartSec=2s --property=NoNewPrivileges=yes \
  --setenv="BOTBOT_CODEX_LAN_IP=$BOTBOT_CODEX_LAN_IP" --setenv=BOTBOT_WEB_PORT=5388 \
  "${BOTBOT_CODEX_NODE_BIN:-$(command -v node)}" "$PWD/scripts/codex-lan.mjs"
curl --noproxy '*' --fail "http://$BOTBOT_CODEX_LAN_IP:3000/" --output /dev/null
compose_ai exec -T lan-web cat .next/BUILD_ID
```

### 共用固定验收站的 HTTPS 测试入口

已配置 Quick Tunnel 的主机在 `.env.codex-local` 中设置 `BOTBOT_CODEX_HTTPS_ORIGIN` 为当前公开地址的完整 HTTPS origin。`botbot-codex-public.service` 在 `127.0.0.1:5387` 接收该 Host，通过 LAN 代理服务的私有 Unix socket 访问 `lan-web`。LAN TCP 入口继续校验局域网网段和 Host。HTTPS 入口使用 Secure 会话 Cookie，服务端禁止公开注册。

发布时将现有验收 Compose 配置指向新镜像，执行 `up -d --no-deps --no-build --wait lan-web`。两个入口随同一容器更新。升级 Worker 时按该次发布的兼容性要求单独更新 `worker`。旧 `web` 容器占用同一个环回端口，回退公开入口时先停 `botbot-codex-public.service`，再启动保留的旧容器。

Quick Tunnel 的地址依赖现有进程，Cloudflare 对该方式没有可用性保证，并说明它不支持 SSE。 [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

证书有效期为 30 天。轮换时，在新的运行目录生成证书和模型密钥，重建挂载的三个容器，并通过管理员设置更新夹具 Provider 的密钥。夹具的记录和首次失败计数只存在于夹具进程内，重启会清空。用独立的记录 ID 区分每轮测试。

## 路由和测试数据

| 用途 | 入口 | 可核验标记 |
|---|---|---|
| 默认实际模型 | `Codex Local` → LiteLLM `/v1/chat/completions` → Codex CLI | 普通合成排班题能给出结果。模型阶段可回看。此桥接仅在 Codex 完成结构化消息时发送正文或函数，默认路由本轮未暴露公开推理摘要。 |
| 受控模型 | `BotBot AI 验收夹具 · 公开摘要与远程工具协议长名称测试模型` → `https://botbot-ai-fixture.test:8443/v1/responses`，模型 ID `botbot-round1-fixture-v1` | `/ai-fixture summary` 返回两段公开摘要和三段正文，最终标记 `BOTBOT_AI_FIXTURE_V1`。`/ai-fixture no-summary` 只有正文和真实阶段。`/ai-fixture slow` 留出停止与刷新的窗口。 |
| HTTPS MCP 夹具 `1.0.0` | 系统管理 → 系统 MCP → `https://botbot-ai-fixture.test:8443/mcp` → 保存并发现 → 绑定隔离系统 Bot | `lookup_round1_record` 返回 `AI_R1_READ_OK_V1`、上午 5 人和下午 `[3, 2, 2]`，以及该测试记录的 `marked`。启用已声明的只读调用。 |
| 需审批的 MCP 动作 | `mark_round1_checked`，聊天发送 `/ai-fixture mcp-write r1-a` | 审批前从管理页测试 `lookup_round1_record`，输入 `{"recordId":"r1-a"}`，`marked` 为 `false`。由发起任务的账号批准后，聊天收到 `AI_R1_WRITE_OK_V1`，再次只读查询得到 `true`。对另一个记录拒绝或停止，读回 `false`。 |
| 可控失败与重试 | `fail_round1_once`，聊天发送 `/ai-fixture mcp-fail r1-b` | 同一记录首轮失败。点击该请求下的「重试同一请求」后返回 `AI_R1_READ_OK_V1`。换记录 ID 可重复。调用期间停止可用 `/ai-fixture mcp-slow r1-c`。 |

公开摘要只接受部署授权的 Responses 连接上明确的 `response.reasoning_summary_text.delta`。Worker 仅在首个模型步骤转发公开摘要文本，排除 Provider 内部推理、加密字段和工具负载。AG UI 事件按持久化序号重放，聊天从确认的游标继续订阅。展开对应回复的「运行过程」可查工具状态与执行时实际加载的 Skill 版本。 [OpenAI 公开推理摘要](https://developers.openai.com/api/docs/guides/reasoning#reasoning-summaries)

## 复跑

使用隔离的 LAN 平台管理员账号。把生成的 `model-key` 文件路径交给测试进程。Playwright 通过现有管理 API 注册夹具模型，创建合成账号、私聊、频道、Skill 与系统 MCP 绑定，再从实际聊天 UI 发送消息。系统测试 Bot 仅在该 MCP 用例期间发布，结束时撤下。原测试帐号与会话可继续使用。

```bash
export BOTBOT_AI_LAN=true
export BOTBOT_TEST_URL="http://$BOTBOT_CODEX_LAN_IP:3000"
export BOTBOT_AI_MODEL_KEY_FILE="$BOTBOT_AI_FIXTURE_CERTS/model-key"
export BOTBOT_AI_EVIDENCE=/tmp/botbot-ai-lan-evidence
# 从测试环境加载 BOTBOT_AI_ADMIN_EMAIL 和 BOTBOT_AI_ADMIN_PASSWORD
CHROMIUM_PATH=/usr/bin/chromium pnpm test:e2e tests/e2e/ai-lan.spec.ts
compose_ai logs --no-color ai-fixture
```

手动复跑 Skill 时，在管理页发布同名的两个版本，指令分别包含 `BOTBOT_AI_SKILL_V1` 和 `BOTBOT_AI_SKILL_V2`，然后给专用私有 Bot 依次绑定 v1、v2 和清空绑定。每次发送 `/ai-fixture skill`。前两次回复带各自的标记，展开「运行过程」能看到实际版本。第三次返回 `BOTBOT_AI_SKILL_UNBOUND`。刷新后前两条回复保留各自版本。

## LAN 实测截图

构建 `rnmbYMEmLALW1D-gcafVQ` 使用隔离测试账号和合成数据。390 px 视口中，公开摘要与首段正文在任务完成前可见。桌面视口中，HTTPS MCP 写操作停在发起人审批阶段。

![390 px 的受控摘要和实时首段正文](screenshots/ai-summary-390.png)

![桌面聊天中 HTTPS MCP 的审批状态](screenshots/ai-mcp-approval.png)
