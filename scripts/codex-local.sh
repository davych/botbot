#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

env_file="$PWD/.env.codex-local"
project=botbot-codex-local
unit=botbot-codex-bridge
lan_unit=botbot-codex-lan
node_bin=${BOTBOT_CODEX_NODE_BIN:-$(command -v node)}
export BOTBOT_CODEX_UID BOTBOT_CODEX_GID
BOTBOT_CODEX_UID=$(id -u)
BOTBOT_CODEX_GID=$(id -g)

create_env() {
  local db_password
  db_password=$(openssl rand -hex 24)
  (
    set -o noclobber
    printf '%s\n' \
      "BOTBOT_RELEASE_TAG=codex-local" \
      "BOTBOT_WEB_PORT=5387" "BETTER_AUTH_URL=http://127.0.0.1:5387" \
      "BOTBOT_POSTGRES_PORT=58432" "BOTBOT_CODEX_POSTGRES_PASSWORD=$db_password" \
      "BOTBOT_CONTAINER_DATABASE_URL=postgres://botbot:$db_password@postgres:5432/botbot" \
      "DATABASE_URL=postgres://botbot:$db_password@127.0.0.1:58432/botbot" \
      "BETTER_AUTH_SECRET=$(openssl rand -hex 48)" "BOTBOT_ENCRYPTION_KEY=$(openssl rand -base64 32)" \
      "BOTBOT_ADMIN_EMAIL=admin@botbot.local" "BOTBOT_ADMIN_PASSWORD=$(openssl rand -hex 24)" \
      "BOTBOT_DEMO=false" "BOTBOT_ALLOW_INSECURE_STORAGE=true" \
      "MINIO_IMAGE=botbot-minio:RELEASE.2025-09-07T16-13-09Z" \
      "BOTBOT_MINIO_PORT=58900" "BOTBOT_MINIO_CONSOLE_PORT=58901" \
      "MINIO_ENDPOINT=http://127.0.0.1:58900" "MINIO_BUCKET=botbot-codex-local" "MINIO_REGION=us-east-1" \
      "MINIO_ROOT_USER=botbot-minio-admin" "MINIO_ROOT_PASSWORD=$(openssl rand -hex 24)" \
      "MINIO_APP_ACCESS_KEY=botbot-app" "MINIO_APP_SECRET_KEY=$(openssl rand -hex 24)" \
      "BOTBOT_LITELLM_PORT=4400" "LITELLM_MASTER_KEY=sk-$(openssl rand -hex 32)" \
      "BOTBOT_CODEX_BRIDGE_KEY=sk-$(openssl rand -hex 32)" > "$env_file"
  )
}

compose() {
  docker compose --env-file "$env_file" -p "$project" -f compose.yaml -f compose.release.yaml -f compose.codex.yaml "$@"
}

start_bridge() {
  local codex_bin=${BOTBOT_CODEX_BIN:-$(command -v codex)}
  if ! systemctl --user is-active --quiet "$unit"; then
    systemd-run --user --quiet --collect --unit="$unit" \
      --property="EnvironmentFile=$env_file" --property=UMask=0077 --property=Restart=on-failure \
      --property=RestartSec=2s --property=NoNewPrivileges=yes \
      --property=RuntimeDirectory=botbot-codex-local --property=RuntimeDirectoryMode=0700 \
      --property=RuntimeDirectoryPreserve=restart \
      --setenv="BOTBOT_CODEX_BIN=$codex_bin" --setenv="CODEX_HOME=${CODEX_HOME:-$HOME/.codex}" \
      --setenv="PATH=$PATH" "$node_bin" "$PWD/scripts/codex-bridge.mjs"
  fi
  curl --fail --silent --show-error --retry 10 --retry-delay 1 --retry-all-errors --max-time 3 \
    --unix-socket "$XDG_RUNTIME_DIR/botbot-codex-local/bridge.sock" http://localhost/health > /dev/null
}

stop_lan() {
  if systemctl --user is-active --quiet "$lan_unit"; then systemctl --user stop "$lan_unit"; fi
}

start_lan() {
  local ip=${BOTBOT_CODEX_LAN_IP:?set BOTBOT_CODEX_LAN_IP in .env.codex-local}
  stop_lan
  systemd-run --user --quiet --collect --unit="$lan_unit" \
    --property=Restart=on-failure --property=RestartSec=2s --property=NoNewPrivileges=yes \
    --setenv="BOTBOT_CODEX_LAN_IP=$ip" --setenv="BOTBOT_WEB_PORT=${BOTBOT_WEB_PORT:-5387}" \
    "$node_bin" "$PWD/scripts/codex-lan.mjs"
  curl --noproxy '*' --fail --silent --show-error --retry 10 --retry-delay 1 --retry-all-errors --max-time 3 \
    "http://$ip:3000/" > /dev/null
  printf 'botbot LAN Web is ready at http://%s:3000\n' "$ip"
}

provision_minio() (
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  release=RELEASE.2025-08-13T08-35-41Z
  curl -fsSL --retry 3 -o "$scratch/mc" \
    "https://github.com/minio/mc/releases/download/$release/mc.linux-amd64.$release"
  printf '%s  %s\n' 01f866e9c5f9b87c2b09116fa5d7c06695b106242d829a8bb32990c00312e891 "$scratch/mc" |
    sha256sum --check --status
  chmod 700 "$scratch/mc"

  export MC_HOST_botbotsetup="http://$MINIO_ROOT_USER:$MINIO_ROOT_PASSWORD@127.0.0.1:$BOTBOT_MINIO_PORT"
  printf '%s\n' "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"s3:GetObject\",\"s3:PutObject\",\"s3:DeleteObject\"],\"Resource\":[\"arn:aws:s3:::$MINIO_BUCKET/botbot/*\"]}]}" > "$scratch/policy.json"
  mc() { "$scratch/mc" --config-dir "$scratch/config" --quiet "$@" > /dev/null 2>&1; }
  if ! (
    mc mb --ignore-existing "botbotsetup/$MINIO_BUCKET" &&
    mc anonymous set none "botbotsetup/$MINIO_BUCKET" &&
    mc admin policy create botbotsetup botbot-app-objects "$scratch/policy.json" &&
    (printf '%s\n' "$MINIO_APP_ACCESS_KEY" "$MINIO_APP_SECRET_KEY" | mc admin user add botbotsetup) &&
    mc admin policy attach botbotsetup botbot-app-objects --user "$MINIO_APP_ACCESS_KEY"
  ); then
    printf '%s\n' "MinIO bucket or application policy initialization failed." >&2
    return 1
  fi
  printf '%s\n' "Private MinIO bucket and application policy ready."
)

action=${1:-}
case "$action" in
  up)
    if [[ $(uname -m) != x86_64 ]]; then
      printf '%s\n' "This local setup uses the pinned Linux x86-64 MinIO client." >&2
      exit 1
    fi
    [[ -e "$env_file" ]] || create_env
    ;;
  stop|status|check|lan-up|lan-stop) ;;
  *)
    printf '%s\n' "Usage: bash scripts/codex-local.sh {up|stop|status|check|lan-up|lan-stop}" >&2
    exit 2
    ;;
esac

# Values in this file are generated locally and also consumed by Docker Compose.
set -a
source "$env_file"
set +a

case "$action" in
  up)
    codex_bin=${BOTBOT_CODEX_BIN:-$(command -v codex)}
    "$codex_bin" --version
    "$codex_bin" login status
    compose build web worker bootstrap
    compose up -d --wait postgres minio
    curl --fail --silent --show-error --retry 15 --retry-delay 1 --retry-all-errors --max-time 3 \
      "$MINIO_ENDPOINT/minio/health/ready"
    provision_minio
    start_bridge
    compose run --rm bootstrap
    compose run --rm bootstrap scripts/init-admin.ts
    compose up -d --wait --no-build litellm web worker
    "$node_bin" scripts/codex-local.mjs configure
    if [[ -n ${BOTBOT_CODEX_LAN_IP:-} ]]; then start_lan; else stop_lan; fi
    ;;
  stop)
    stop_lan
    compose stop
    if systemctl --user is-active --quiet "$unit"; then systemctl --user stop "$unit"; fi
    ;;
  status)
    compose ps -a
    systemctl --user is-active "$unit"
    ;;
  check)
    "$node_bin" scripts/codex-local.mjs check
    ;;
  lan-up)
    : "${BOTBOT_CODEX_LAN_IP:?set BOTBOT_CODEX_LAN_IP in .env.codex-local}"
    compose build web
    compose up -d --wait --no-build --no-deps web
    start_lan
    ;;
  lan-stop)
    stop_lan
    ;;
esac
