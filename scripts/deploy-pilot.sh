#!/usr/bin/env bash
# deploy-pilot.sh — 部署工作流 CLI
# 抽取自 SKILL.md，提供 detect / config / deploy / status / rollback 子命令。
# Compose-first：未指定模式時一律走 Docker Compose 路徑。

set -euo pipefail

# ─────────────────────────────── 環境變數 ───────────────────────────────
APP_NAME="${APP_NAME:-my-app}"
PORT="${PORT:-3000}"
BACKUP_ROOT="${BACKUP_ROOT:-./.deploy-rollback}"
BACKUP_KEEP="${BACKUP_KEEP:-5}"
HEALTH_ENDPOINT="${HEALTH_ENDPOINT:-/health}"
HEALTH_CHECK_RETRIES="${HEALTH_CHECK_RETRIES:-10}"
HEALTH_CHECK_INTERVAL="${HEALTH_CHECK_INTERVAL:-5}"
SERVICE_USER="${SERVICE_USER:-www-data}"
APP_DIR="${APP_DIR:-/opt/${APP_NAME}}"
PM2_INSTANCES="${PM2_INSTANCES:-max}"

# 全域偵測狀態
DOCKER_COMPOSE_CMD=""
PM2_AVAILABLE=false
SYSTEMD_AVAILABLE=false
RECOMMENDED_MODE=""

# ─────────────────────────────── 1. 偵測 ───────────────────────────────
detect_environment() {
    local result=""

    if command -v docker &>/dev/null && docker info &>/dev/null 2>&1; then
        if docker compose version &>/dev/null 2>&1; then
            result="docker"
            DOCKER_COMPOSE_CMD="docker compose"
        elif command -v docker-compose &>/dev/null; then
            result="docker"
            DOCKER_COMPOSE_CMD="docker-compose"
        fi
    fi

    command -v pm2 &>/dev/null && PM2_AVAILABLE=true

    if [[ "$(uname -s)" == "Linux" ]] && command -v systemctl &>/dev/null; then
        SYSTEMD_AVAILABLE=true
    fi

    # 推薦模式：依專案線索覆寫
    if [[ -f "Dockerfile" ]] || [[ -f "docker-compose.yml" ]] || [[ -f "compose.yaml" ]]; then
        RECOMMENDED_MODE="docker"
    elif [[ -f "ecosystem.config.js" ]] && [[ "$PM2_AVAILABLE" == "true" ]]; then
        RECOMMENDED_MODE="pm2"
    elif ls *.service 2>/dev/null | grep -q . && [[ "$SYSTEMD_AVAILABLE" == "true" ]]; then
        RECOMMENDED_MODE="systemd"
    else
        RECOMMENDED_MODE="${result:-docker}"
    fi

    echo "═══ Environment Detection ═══"
    echo "Docker:   ${DOCKER_COMPOSE_CMD:-unavailable}"
    echo "PM2:      $PM2_AVAILABLE"
    echo "systemd:  $SYSTEMD_AVAILABLE"
    echo "Recommended: $RECOMMENDED_MODE"
}

# ─────────────────────────────── 2. 配置生成 ───────────────────────────────
generate_configs() {
    local MODE="${1:-$RECOMMENDED_MODE}"
    local TPL_DIR
    TPL_DIR="$(dirname "${BASH_SOURCE[0]}")/../templates"

    case "$MODE" in
        docker)
            [[ ! -f Dockerfile ]] && cp "$TPL_DIR/Dockerfile.template" ./Dockerfile && echo "✅ Dockerfile"
            [[ ! -f docker-compose.yml ]] && cp "$TPL_DIR/docker-compose.yml.template" ./docker-compose.yml && echo "✅ docker-compose.yml"
            ;;
        pm2)
            [[ ! -f ecosystem.config.js ]] && cp "$TPL_DIR/ecosystem.config.js.template" ./ecosystem.config.js && echo "✅ ecosystem.config.js"
            ;;
        systemd)
            cp "$TPL_DIR/systemd.service.template" "./${APP_NAME}.service" && echo "✅ ${APP_NAME}.service"
            ;;
        *) echo "❌ 未知模式: $MODE"; return 1 ;;
    esac
}

# ─────────────────────────────── 3. 部署 ───────────────────────────────
pre_deploy_checks() {
    local MODE="$1"
    case "$MODE" in
        docker)  [[ -z "$DOCKER_COMPOSE_CMD" ]] && { echo "❌ Docker Compose 不可用"; return 1; } ;;
        pm2)     [[ "$PM2_AVAILABLE" != "true" ]] && { echo "❌ PM2 未安裝"; return 1; } ;;
        systemd) [[ "$SYSTEMD_AVAILABLE" != "true" ]] && { echo "❌ systemd 不可用"; return 1; } ;;
    esac
    return 0
}

deploy() {
    local MODE="${1:-$RECOMMENDED_MODE}"
    local VERSION="${2:-latest}"

    echo "🚀 部署模式: $MODE (版本: $VERSION)"

    pre_deploy_checks "$MODE" || return 1
    backup_current_version "$MODE"

    case "$MODE" in
        docker)  deploy_compose "$VERSION" ;;
        pm2)     deploy_pm2 "$VERSION" ;;
        systemd) deploy_systemd "$VERSION" ;;
        *) echo "❌ 未知模式: $MODE"; return 1 ;;
    esac

    if health_check "$MODE"; then
        echo "✅ 部署成功"
        cleanup_old_backups
    else
        echo "❌ 健康檢查失敗，啟動回滾"
        rollback "$MODE"
        return 1
    fi
}

deploy_compose() {
    local VERSION="$1"
    echo "📦 建構映像..."
    $DOCKER_COMPOSE_CMD build
    echo "🔄 滾動更新..."
    $DOCKER_COMPOSE_CMD up -d --remove-orphans
    echo "⏳ 等待容器就緒..."
    sleep 5
}

deploy_pm2() {
    npm ci --production && npm run build
    pm2 reload ecosystem.config.js --env production
    pm2 save
}

deploy_systemd() {
    local SERVICE_FILE="${APP_NAME}.service"

    if [[ "$(uname -s)" != "Linux" ]]; then
        echo "⚠️  systemd 僅支援 Linux"
        echo "📋 配置檔已產生於: $SERVICE_FILE"
        print_systemd_manual_steps
        return 0
    fi

    if ! sudo -n true 2>/dev/null; then
        echo "⚠️  需要 sudo 權限（無密碼 sudo 不可用）"
        print_systemd_manual_steps
        return 0
    fi

    sudo cp "$SERVICE_FILE" "/etc/systemd/system/$SERVICE_FILE" \
        && sudo systemctl daemon-reload \
        && sudo systemctl enable "$APP_NAME" \
        && sudo systemctl restart "$APP_NAME" \
        || { print_systemd_manual_steps; return 1; }
}

print_systemd_manual_steps() {
    cat <<EOF

━━━━━━━━━━ 手動安裝步驟 ━━━━━━━━━━
sudo cp ${APP_NAME}.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ${APP_NAME}
sudo systemctl status ${APP_NAME}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

EOF
}

# ─────────────────────────────── 4. 健康檢查 ───────────────────────────────
health_check() {
    local MODE="$1"
    echo "🏥 健康檢查 (最多 $HEALTH_CHECK_RETRIES 次)..."

    for i in $(seq 1 "$HEALTH_CHECK_RETRIES"); do
        if check_http_health && check_mode_health "$MODE"; then
            echo "✅ 通過 ($i/$HEALTH_CHECK_RETRIES)"
            return 0
        fi
        [[ $i -lt $HEALTH_CHECK_RETRIES ]] && sleep "$HEALTH_CHECK_INTERVAL"
    done

    echo "❌ 健康檢查失敗"
    dump_logs "$MODE"
    return 1
}

check_http_health() {
    if command -v curl &>/dev/null; then
        curl -sf --max-time "$HEALTH_CHECK_INTERVAL" "http://localhost:${PORT}${HEALTH_ENDPOINT}" >/dev/null
    elif command -v wget &>/dev/null; then
        wget -q --spider "http://localhost:${PORT}${HEALTH_ENDPOINT}"
    else
        return 0
    fi
}

check_mode_health() {
    case "$1" in
        docker)  $DOCKER_COMPOSE_CMD ps --status running 2>/dev/null | grep -q . ;;
        pm2)     pm2 jlist 2>/dev/null | grep -q '"status":"online"' ;;
        systemd) systemctl is-active --quiet "$APP_NAME" ;;
    esac
}

dump_logs() {
    case "$1" in
        docker)  $DOCKER_COMPOSE_CMD logs --tail 50 ;;
        pm2)     pm2 logs --lines 50 --nostream ;;
        systemd) journalctl -u "$APP_NAME" -n 50 --no-pager ;;
    esac
}

# ─────────────────────────────── 5. 快照 / 回滾 ───────────────────────────────
backup_current_version() {
    local MODE="$1"
    local TIMESTAMP
    TIMESTAMP=$(date +%Y%m%d_%H%M%S)
    local BACKUP_DIR="${BACKUP_ROOT}/snapshot-${TIMESTAMP}"

    mkdir -p "$BACKUP_DIR"

    case "$MODE" in
        docker)
            [[ -f docker-compose.yml ]] && cp docker-compose.yml "$BACKUP_DIR/"
            [[ -f Dockerfile ]] && cp Dockerfile "$BACKUP_DIR/"
            docker images "$APP_NAME" --format "{{.Tag}}" | head -1 > "$BACKUP_DIR/previous_tag.txt" 2>/dev/null
            ;;
        pm2)
            [[ -f ecosystem.config.js ]] && cp ecosystem.config.js "$BACKUP_DIR/"
            pm2 jlist > "$BACKUP_DIR/pm2_list.json" 2>/dev/null
            ;;
        systemd)
            local SVC="/etc/systemd/system/${APP_NAME}.service"
            [[ -f "$SVC" ]] && sudo cp "$SVC" "$BACKUP_DIR/"
            ;;
    esac

    echo "$BACKUP_DIR" > "${BACKUP_ROOT}/.last_backup"
    echo "💾 快照: $BACKUP_DIR"
}

cleanup_old_backups() {
    [[ ! -d "$BACKUP_ROOT" ]] && return 0
    ls -1dt "$BACKUP_ROOT"/snapshot-* 2>/dev/null \
        | tail -n "+$((BACKUP_KEEP + 1))" \
        | xargs -r rm -rf
    echo "🧹 保留最近 $BACKUP_KEEP 個快照"
}

rollback() {
    local MODE="$1"
    local LAST="${BACKUP_ROOT}/.last_backup"

    [[ ! -f "$LAST" ]] && { echo "❌ 無快照可回滾"; return 1; }
    local BACKUP_DIR
    BACKUP_DIR=$(cat "$LAST")
    [[ ! -d "$BACKUP_DIR" ]] && { echo "❌ 快照已遺失: $BACKUP_DIR"; return 1; }

    echo "🔄 回滾到 $BACKUP_DIR"

    case "$MODE" in
        docker)
            [[ -f "$BACKUP_DIR/docker-compose.yml" ]] && cp "$BACKUP_DIR/docker-compose.yml" .
            $DOCKER_COMPOSE_CMD up -d --force-recreate
            ;;
        pm2)
            [[ -f "$BACKUP_DIR/ecosystem.config.js" ]] && cp "$BACKUP_DIR/ecosystem.config.js" .
            pm2 reload ecosystem.config.js --env production
            pm2 save
            ;;
        systemd)
            local SVC_FILE="$BACKUP_DIR/${APP_NAME}.service"
            [[ -f "$SVC_FILE" ]] && sudo cp "$SVC_FILE" "/etc/systemd/system/"
            sudo systemctl daemon-reload
            sudo systemctl restart "$APP_NAME"
            ;;
    esac

    health_check "$MODE" && echo "✅ 回滾成功" || echo "❌ 回滾後仍異常"
}

# ─────────────────────────────── 入口 ───────────────────────────────
status() {
    detect_environment
    echo ""
    check_mode_health "$RECOMMENDED_MODE" && echo "✅ $RECOMMENDED_MODE 運作中" || echo "❌ $RECOMMENDED_MODE 異常"
}

main() {
    detect_environment >/dev/null

    case "${1:-help}" in
        detect)   detect_environment ;;
        config)   generate_configs "${2:-}" ;;
        deploy)   deploy "${2:-}" "${3:-latest}" ;;
        status)   status ;;
        rollback) rollback "${2:-$RECOMMENDED_MODE}" ;;
        help|*)
            cat <<EOF
deploy-pilot — 部署工作流 CLI

用法:
  $0 detect                           偵測環境並推薦模式
  $0 config [docker|pm2|systemd]      產生部署配置
  $0 deploy [mode] [version]          執行部署（含自動快照）
  $0 status                           檢視當前服務狀態
  $0 rollback [mode]                  回滾到最近快照

環境變數:
  APP_NAME=$APP_NAME
  PORT=$PORT
  BACKUP_KEEP=$BACKUP_KEEP
  HEALTH_ENDPOINT=$HEALTH_ENDPOINT

EOF
            ;;
    esac
}

main "$@"
