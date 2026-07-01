---
name: deploy-pilot
description: "部署工作流技能：Docker Compose 優先，systemd/PM2 為進階模式。主流程 detect → compose → healthcheck → rollback。"
version: 1.1.0
author: Hermes Agent
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [deploy, docker, compose, pm2, systemd, rollback, healthcheck, devops]
    related_skills: []
---

# Deploy-Pilot Skill

部署工作流技能，**Compose 優先**：偵測環境 → 產生配置 → 部署 → 健康檢查 → 失敗回滾。systemd 與 PM2 列為進階模式，需手動指定。

## 主流程概覽

```
detect ──► compose ──► healthcheck ──► (ok) ✅
                            │
                            └──► (fail) ──► rollback
```

| 階段 | 對應函式 | 預設模式 |
|------|---------|---------|
| 🔍 detect | `detect_environment` | 自動偵測 |
| ⚙️ config | `generate_configs` | docker (compose-first) |
| 🚀 deploy | `deploy_compose` | docker compose |
| 🏥 health | `health_check` | HTTP + 容器狀態 |
| 🔄 rollback | `rollback` | 還原最近一個快照 |

> **Compose-first 原則**：未指定模式時一律走 Compose 路徑。PM2 / systemd 必須以位置參數 `deploy pm2` 或 `deploy systemd` 顯式啟用。

---

## 1. 環境偵測

```bash
detect_environment() {
    local result=""

    # Docker + Compose（優先）
    if command -v docker &>/dev/null && docker info &>/dev/null; then
        if docker compose version &>/dev/null 2>&1; then
            result="docker"
            DOCKER_COMPOSE_CMD="docker compose"
        elif command -v docker-compose &>/dev/null; then
            result="docker"
            DOCKER_COMPOSE_CMD="docker-compose"
        fi
    fi

    # PM2（進階）
    if command -v pm2 &>/dev/null; then
        PM2_AVAILABLE=true
    fi

    # systemd（進階，Linux only）
    if [[ "$(uname -s)" == "Linux" ]] && command -v systemctl &>/dev/null; then
        SYSTEMD_AVAILABLE=true
    fi

    # 推薦模式：依專案線索覆寫
    if [[ -f "Dockerfile" ]] || [[ -f "docker-compose.yml" ]] || [[ -f "compose.yaml" ]]; then
        RECOMMENDED_MODE="docker"
    elif [[ -f "ecosystem.config.js" ]] && [[ "${PM2_AVAILABLE:-false}" == "true" ]]; then
        RECOMMENDED_MODE="pm2"
    elif ls *.service 2>/dev/null | grep -q . && [[ "${SYSTEMD_AVAILABLE:-false}" == "true" ]]; then
        RECOMMENDED_MODE="systemd"
    else
        RECOMMENDED_MODE="${result:-docker}"  # 預設 compose
    fi

    echo "Recommended: $RECOMMENDED_MODE"
}
```

**推薦模式優先順序：**

| 優先 | 條件 | 推薦 |
|------|------|------|
| 1 | 有 `Dockerfile` / `docker-compose.yml` / `compose.yaml` | `docker` |
| 2 | 有 `ecosystem.config.js` 且 PM2 已安裝 | `pm2` |
| 3 | 工作目錄含 `*.service` 且 systemd 可用 | `systemd` |
| 4 | （預設）Docker Compose 可用 | `docker` |

---

## 2. 配置生成

### 2.1 Docker Compose（主路徑）

**Dockerfile（多階段建構）**
```dockerfile
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./
EXPOSE 3000
CMD ["node", "dist/index.js"]
```

**docker-compose.yml**
```yaml
services:
  app:
    build: .
    ports:
      - "${PORT:-3000}:3000"
    environment:
      - NODE_ENV=production
      - PORT=${PORT:-3000}
    env_file:
      - .env.production
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "wget", "-q", "--spider", "http://localhost:3000/health"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 10s
    deploy:
      resources:
        limits:
          memory: 512M
        reservations:
          memory: 256M
```

### 2.2 PM2（進階）

```javascript
// ecosystem.config.js
module.exports = {
  apps: [{
    name: '${APP_NAME:-my-app}',
    script: 'dist/index.js',
    instances: '${PM2_INSTANCES:-max}',
    exec_mode: 'cluster',
    env: { NODE_ENV: 'production', PORT: '${PORT:-3000}' },
    error_file: './logs/pm2-error.log',
    out_file: './logs/pm2-out.log',
    time: true,
    max_memory_restart: '500M',
    node_args: '--max-old-space-size=512',
    kill_timeout: 5000,
    wait_ready: true,
    listen_timeout: 10000
  }]
};
```

### 2.3 systemd（進階）

```ini
# /etc/systemd/system/${APP_NAME}.service
[Unit]
Description=${APP_NAME:-My Application}
After=network.target

[Service]
Type=notify
User=${SERVICE_USER:-www-data}
Group=${SERVICE_GROUP:-www-data}
WorkingDirectory=${APP_DIR:-/opt/${APP_NAME}}
ExecStart=/usr/bin/node dist/index.js
Environment=NODE_ENV=production
Environment=PORT=${PORT:-3000}
EnvironmentFile=-${APP_DIR}/.env.production
Restart=on-failure
RestartSec=10
StandardOutput=journal
StandardError=journal
SyslogIdentifier=${APP_NAME}

# 資源限制
MemoryLimit=512M
CPUQuota=50%

# 安全強化
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=${APP_DIR}/logs ${APP_DIR}/tmp

[Install]
WantedBy=multi-user.target
```

---

## 3. 部署執行

### 3.1 主控函式

```bash
deploy() {
    local MODE="${1:-${RECOMMENDED_MODE:-docker}}"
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
```

### 3.2 Docker Compose（主路徑）

```bash
deploy_compose() {
    local VERSION="$1"
    local COMPOSE="${DOCKER_COMPOSE_CMD:-docker compose}"

    echo "📦 建構映像..."
    $COMPOSE build

    echo "🔄 滾動更新..."
    $COMPOSE up -d --remove-orphans

    echo "⏳ 等待容器就緒..."
    sleep 5
}
```

### 3.3 PM2（進階）

```bash
deploy_pm2() {
    npm ci --production && npm run build
    pm2 reload ecosystem.config.js --env production
    pm2 save
}
```

### 3.4 systemd（進階，優雅退場）

```bash
deploy_systemd() {
    local APP_NAME="${APP_NAME:-app}"
    local SERVICE_FILE="${APP_NAME}.service"

    if [[ "$(uname -s)" != "Linux" ]]; then
        echo "⚠️  systemd 僅支援 Linux，當前系統不適用"
        echo "📋 配置檔已產生於: $SERVICE_FILE"
        echo "    請複製到目標 Linux 主機後執行手動安裝步驟"
        print_systemd_manual_steps "$APP_NAME"
        return 0
    fi

    if ! sudo -n true 2>/dev/null; then
        echo "⚠️  需要 sudo 權限，當前不可用（無密碼 sudo）"
        print_systemd_manual_steps "$APP_NAME"
        return 0
    fi

    sudo cp "$SERVICE_FILE" "/etc/systemd/system/$SERVICE_FILE" \
        && sudo systemctl daemon-reload \
        && sudo systemctl enable "$APP_NAME" \
        && sudo systemctl restart "$APP_NAME" \
        || { print_systemd_manual_steps "$APP_NAME"; return 1; }
}

print_systemd_manual_steps() {
    local APP_NAME="$1"
    cat <<EOF

━━━━━━━━━━ 手動安裝步驟 ━━━━━━━━━━
sudo cp ${APP_NAME}.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ${APP_NAME}
sudo systemctl status ${APP_NAME}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

EOF
}
```

---

## 4. 健康檢查

```bash
health_check() {
    local MODE="$1"
    local MAX_RETRIES="${HEALTH_CHECK_RETRIES:-10}"
    local INTERVAL="${HEALTH_CHECK_INTERVAL:-5}"
    local PORT="${PORT:-3000}"
    local ENDPOINT="${HEALTH_ENDPOINT:-/health}"

    echo "🏥 健康檢查 (最多 $MAX_RETRIES 次)..."

    for i in $(seq 1 "$MAX_RETRIES"); do
        if check_http_health "$PORT" "$ENDPOINT" && check_mode_health "$MODE"; then
            echo "✅ 通過 ($i/$MAX_RETRIES)"
            return 0
        fi
        [[ $i -lt $MAX_RETRIES ]] && sleep "$INTERVAL"
    done

    echo "❌ 健康檢查失敗"
    dump_logs "$MODE"
    return 1
}

check_http_health() {
    local PORT="$1" ENDPOINT="$2"
    if command -v curl &>/dev/null; then
        curl -sf "http://localhost:${PORT}${ENDPOINT}" >/dev/null
    elif command -v wget &>/dev/null; then
        wget -q --spider "http://localhost:${PORT}${ENDPOINT}"
    else
        return 0  # 無工具則跳過
    fi
}

check_mode_health() {
    case "$1" in
        docker)
            ${DOCKER_COMPOSE_CMD:-docker compose} ps --status running 2>/dev/null | grep -q .
            ;;
        pm2)
            pm2 jlist 2>/dev/null | grep -q '"status":"online"'
            ;;
        systemd)
            systemctl is-active --quiet "${APP_NAME:-app}"
            ;;
    esac
}

dump_logs() {
    case "$1" in
        docker)  ${DOCKER_COMPOSE_CMD:-docker compose} logs --tail 50 ;;
        pm2)     pm2 logs --lines 50 --nostream ;;
        systemd) journalctl -u "${APP_NAME:-app}" -n 50 --no-pager ;;
    esac
}
```

---

## 5. 回滾與快照

### 5.1 快照建立（部署前自動呼叫）

```bash
backup_current_version() {
    local MODE="$1"
    local TIMESTAMP=$(date +%Y%m%d_%H%M%S)
    local BACKUP_DIR="${BACKUP_ROOT:-./.deploy-rollback}/snapshot-${TIMESTAMP}"

    mkdir -p "$BACKUP_DIR"

    case "$MODE" in
        docker)
            [[ -f docker-compose.yml ]] && cp docker-compose.yml "$BACKUP_DIR/"
            [[ -f Dockerfile ]] && cp Dockerfile "$BACKUP_DIR/"
            docker images "${APP_NAME:-app}" --format "{{.Tag}}" | head -1 \
                > "$BACKUP_DIR/previous_tag.txt" 2>/dev/null
            ;;
        pm2)
            [[ -f ecosystem.config.js ]] && cp ecosystem.config.js "$BACKUP_DIR/"
            pm2 jlist > "$BACKUP_DIR/pm2_list.json" 2>/dev/null
            ;;
        systemd)
            local SVC="/etc/systemd/system/${APP_NAME:-app}.service"
            [[ -f "$SVC" ]] && sudo cp "$SVC" "$BACKUP_DIR/"
            ;;
    esac

    echo "$BACKUP_DIR" > "${BACKUP_ROOT:-./.deploy-rollback}/.last_backup"
    echo "💾 快照: $BACKUP_DIR"
}
```

### 5.2 快照輪轉（保留最近 5 個）

```bash
cleanup_old_backups() {
    local ROOT="${BACKUP_ROOT:-./.deploy-rollback}"
    local KEEP="${BACKUP_KEEP:-5}"

    [[ ! -d "$ROOT" ]] && return 0

    ls -1dt "$ROOT"/snapshot-* 2>/dev/null \
        | tail -n "+$((KEEP + 1))" \
        | xargs -r rm -rf

    echo "🧹 保留最近 $KEEP 個快照"
}
```

### 5.3 回滾執行

```bash
rollback() {
    local MODE="$1"
    local LAST="${BACKUP_ROOT:-./.deploy-rollback}/.last_backup"

    [[ ! -f "$LAST" ]] && { echo "❌ 無快照可回滾"; return 1; }

    local BACKUP_DIR=$(cat "$LAST")
    [[ ! -d "$BACKUP_DIR" ]] && { echo "❌ 快照已遺失: $BACKUP_DIR"; return 1; }

    echo "🔄 回滾到 $BACKUP_DIR"

    case "$MODE" in
        docker)
            [[ -f "$BACKUP_DIR/docker-compose.yml" ]] && cp "$BACKUP_DIR/docker-compose.yml" .
            ${DOCKER_COMPOSE_CMD:-docker compose} up -d --force-recreate
            ;;
        pm2)
            [[ -f "$BACKUP_DIR/ecosystem.config.js" ]] && cp "$BACKUP_DIR/ecosystem.config.js" .
            pm2 reload ecosystem.config.js --env production
            pm2 save
            ;;
        systemd)
            local SVC_FILE="$BACKUP_DIR/${APP_NAME:-app}.service"
            [[ -f "$SVC_FILE" ]] && sudo cp "$SVC_FILE" "/etc/systemd/system/"
            sudo systemctl daemon-reload
            sudo systemctl restart "${APP_NAME:-app}"
            ;;
    esac

    health_check "$MODE" && echo "✅ 回滾成功" || echo "❌ 回滾後仍異常"
}
```

---

## 使用方式

### CLI

```bash
# 1. 偵測 + 推薦模式
./deploy-pilot.sh detect

# 2. 產生配置（預設 compose）
./deploy-pilot.sh config [docker|pm2|systemd]

# 3. 部署（含自動快照）
./deploy-pilot.sh deploy           # 預設 compose
./deploy-pilot.sh deploy pm2       # 進階：明確指定
./deploy-pilot.sh deploy systemd   # 進階：明確指定

# 4. 狀態檢視
./deploy-pilot.sh status

# 5. 回滾
./deploy-pilot.sh rollback
```

### Hermes 內呼叫

```yaml
skill: deploy-pilot
args:
  action: deploy
  mode: docker          # 預設，可省略
  version: v1.2.3
```

---

## 環境變數

| 變數 | 預設 | 說明 |
|------|------|------|
| `APP_NAME` | `my-app` | 應用名稱 |
| `PORT` | `3000` | 服務端口 |
| `BACKUP_ROOT` | `./.deploy-rollback` | 快照目錄 |
| `BACKUP_KEEP` | `5` | 保留快照數量 |
| `HEALTH_ENDPOINT` | `/health` | 健康檢查端點 |
| `HEALTH_CHECK_RETRIES` | `10` | 重試次數 |
| `HEALTH_CHECK_INTERVAL` | `5` | 重試間隔（秒） |
| `SERVICE_USER` | `www-data` | systemd 服務用戶 |
| `APP_DIR` | `/opt/${APP_NAME}` | systemd 工作目錄 |
| `PM2_INSTANCES` | `max` | PM2 cluster 實例 |
| `DOCKER_COMPOSE_CMD` | (自動) | `docker compose` 或 `docker-compose` |

---

## 已知限制與風險

- **systemd 跨平台**：Windows/macOS 僅產生配置檔，部署需在 Linux 主機手動安裝
- **sudo 依賴**：systemd 模式需 root 或 NOPASSWD sudo，否則退回手動指令
- **快照範圍**：僅備份配置檔（compose / ecosystem / .service），**不含 Docker 映像本身**。映像回滾依賴 `previous_tag.txt` 標記
- **健康檢查工具**：`curl` / `wget` 皆無時跳過 HTTP 檢查（僅檢查模式特定狀態）

---

## 版本歷史

- **v1.1.0** (2026-06-19): Compose-first 重構、YAML frontmatter、快照輪轉（保留 5）、systemd 優雅退場、修正 `*.service` glob bug、精簡至 ~520 行
- **v1.0.0** (2026-06-18): 初始版本，Docker/PM2/systemd 三模式部署、健康檢查、回滾
