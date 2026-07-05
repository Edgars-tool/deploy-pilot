# 部署模式對照：Docker vs PM2 vs systemd

> `deploy-pilot` 支援三種部署模式。本文件比較它們的**適用場景、優缺點與必要工具**，協助你為專案選對模式。
> 對應實作見 [`SKILL.md`](../SKILL.md) 與 [`scripts/deploy-pilot.sh`](../scripts/deploy-pilot.sh)。

## Compose-first 原則

未指定模式時，`deploy-pilot` 一律走 **Docker Compose** 路徑。PM2 與 systemd 屬於**進階模式**，必須以 `--mode pm2` 或 `--mode systemd` 顯式啟用。

```bash
./scripts/deploy-pilot.sh deploy            # docker（預設）
./scripts/deploy-pilot.sh deploy pm2        # 進階：明確指定
./scripts/deploy-pilot.sh deploy systemd    # 進階：明確指定
```

## TL;DR 一句話選擇

- **docker**：預設首選。要跨平台、環境一致、進程隔離，或專案已有 `Dockerfile` / `docker-compose.yml`。
- **pm2**：純 Node.js 應用、想吃滿多核（cluster）、不想引入容器層。
- **systemd**：Linux 生產主機、要原生 OS 整合與開機自啟、有 root/sudo、不想多一層 runtime。

## 核心對照表

| 面向 | 🐳 docker（預設） | ⚡ pm2（進階） | 🐧 systemd（進階） |
|------|------------------|---------------|--------------------|
| 定位 | 主路徑，compose-first | Node.js 進程管理 | 原生 OS 服務 |
| 平台 | Linux / macOS / Windows | Linux / macOS / Windows | **僅 Linux**（他平台僅產配置檔） |
| 應用類型 | 任何可容器化的應用 | **僅 Node.js** | 任何可執行檔（範本為 Node.js） |
| 配置檔 | `Dockerfile` + `docker-compose.yml` | `ecosystem.config.js` | `${APP_NAME}.service` |
| 部署指令 | `compose build` + `up -d` | `pm2 reload` + `pm2 save` | `sudo systemctl restart` |
| 隔離層級 | 進程 / 網路 / 檔案系統（容器） | 無（共用主機環境） | 進程沙箱（`ProtectSystem` 等） |
| 多實例 / 負載 | 依 compose scale | ✅ cluster（`instances: max`） | 單一 `ExecStart`（無內建 cluster） |
| 開機自啟 | `restart: unless-stopped` | `pm2 save` + `pm2 startup` | ✅ `systemctl enable` |
| 日誌 | `docker compose logs` | `pm2 logs`（檔案） | `journalctl -u`（journald） |
| 資源限制 | compose `deploy.resources`（512M） | `max_memory_restart`（500M） | cgroups：`MemoryLimit` / `CPUQuota` |
| 健康檢查 | HTTP + `compose ps --status running` | HTTP + `pm2 jlist` online | HTTP + `systemctl is-active` |
| 需要 root/sudo | 視 Docker 安裝方式（daemon 權限） | 否 | ✅ 需要（root 或 NOPASSWD sudo） |

## 適用場景（When to use）

### 🐳 docker — 預設首選
- 未指定模式的預設路徑；追求**最少配置即上線**。
- 需要 dev / staging / prod **環境一致**（映像封裝所有依賴）。
- 需要**跨平台**（開發在 macOS / Windows，部署在 Linux）。
- 需要進程 / 網路 / 檔案系統**隔離**。
- 專案已含 `Dockerfile`、`docker-compose.yml` 或 `compose.yaml`。
- 團隊協作、CI/CD pipeline，或需要編排多個服務（DB、cache）。

### ⚡ pm2 — Node.js 進階
- **純 Node.js** 應用，且不想引入容器層。
- 想用 **cluster 模式**吃滿多核 CPU。
- 直接在 VPS / 主機上跑 Node，追求輕量與快速部署。
- 需要**零停機 reload**、內建 log 管理與進程監控。

### 🐧 systemd — Linux 原生服務
- 部署目標是 **Linux 生產主機**。
- 需要**原生 OS 整合**與**開機自啟**，不想多一層 Docker / Node runtime。
- 需要 OS 級**安全強化**（沙箱化）與 **cgroups 資源控制**。
- 系統級常駐服務（daemon），且已有 **root / sudo** 存取權。

## 優缺點（Pros / Cons）

### 🐳 docker
**優點**
- Compose-first，最少配置即可部署。
- 環境一致性最高，映像封裝所有依賴。
- 跨平台（Linux / macOS / Windows）。
- 進程 / 網路 / 檔案系統隔離。
- 內建 healthcheck、`restart` policy 與資源限制；`up -d` 滾動更新。

**缺點**
- 需要 Docker daemon 運行，額外資源開銷。
- 映像建構耗時。
- 快照**不含映像本身**，映像回滾依賴 `previous_tag.txt` 標記（見「已知限制」）。
- Dockerfile / compose 語法有學習曲線；daemon 需相應權限。

### ⚡ pm2
**優點**
- cluster 模式充分利用多核。
- 零停機 `reload`。
- 內建 log 管理（error / out / combined）與 `time` 時間戳。
- `max_memory_restart` 記憶體超限自動重啟。
- 輕量，無容器開銷；`pm2 save` + startup 可開機自啟。

**缺點**
- **僅限 Node.js** 應用。
- 需主機安裝相符的 Node runtime，無 OS 級隔離（共用主機環境）。
- 依賴主機環境一致性（易有「在我機器上可以跑」問題）。
- 需維護 `ecosystem.config.js`，並全域安裝 PM2。

### 🐧 systemd
**優點**
- 原生 OS 整合，無額外 runtime 層開銷。
- `systemctl enable` 開機自啟。
- journald 集中日誌（`journalctl -u`）。
- 強大安全強化：`NoNewPrivileges`、`PrivateTmp`、`ProtectSystem=strict`、`ProtectHome`。
- cgroups 資源控制（`MemoryLimit` / `CPUQuota`）；`Restart=on-failure` 自動重啟。

**缺點**
- **僅限 Linux**；Windows / macOS 只產配置檔，需手動安裝。
- 需要 **sudo / root**；無密碼（NOPASSWD）sudo 才能全自動化，否則退回手動步驟。
- 單一 `ExecStart`，無內建 cluster / 多實例負載。
- 需了解 unit 檔語法。

## 必要工具（Required tools）

| 模式 | 必要工具 | 安裝方式（範例） | 偵測條件 |
|------|----------|------------------|----------|
| 🐳 docker | Docker Engine + Compose | Docker Desktop 或 `docker` + `docker compose` plugin（亦支援獨立 `docker-compose`） | `docker info` 可用且 `docker compose version` 或 `docker-compose` 存在 |
| ⚡ pm2 | Node.js + PM2 | `npm install -g pm2` | `command -v pm2` |
| 🐧 systemd | Linux + `systemctl` + sudo | 多數 Linux 發行版內建；需 root 或 NOPASSWD sudo | `uname -s` 為 `Linux` 且 `command -v systemctl` |

> 健康檢查另需 `curl` 或 `wget`（兩者皆無時會**跳過** HTTP 檢查，僅檢查模式特定狀態）。

## 決策流程

```mermaid
flowchart TD
  Start([選擇部署模式]) --> Q1{已有 Dockerfile /<br/>compose 檔？}
  Q1 -- 是 --> Docker[🐳 docker]
  Q1 -- 否 --> Q2{需要跨平台 /<br/>環境隔離？}
  Q2 -- 是 --> Docker
  Q2 -- 否 --> Q3{純 Node.js 且<br/>要吃滿多核？}
  Q3 -- 是 --> PM2[⚡ pm2]
  Q3 -- 否 --> Q4{Linux 主機且有<br/>root/sudo，要原生整合？}
  Q4 -- 是 --> Systemd[🐧 systemd]
  Q4 -- 否 --> Docker
```

## 已知限制

- **systemd 跨平台**：Windows / macOS 僅產配置檔，實際部署需在 Linux 主機手動安裝。
- **sudo 依賴**：systemd 模式需 root 或 NOPASSWD sudo，否則退回手動指令模式。
- **快照範圍**：三種模式的快照皆**僅備份配置檔**（compose / ecosystem / `.service`），**不含 Docker 映像本身**；映像回滾依賴 `previous_tag.txt` 標記。
- **健康檢查工具**：`curl` / `wget` 皆無時會跳過 HTTP 檢查。

## 延伸閱讀

- [`SKILL.md`](../SKILL.md)：完整流程、函式與環境變數。
- [`README.md`](../README.md)：快速開始與倉儲結構。
- [`CHANGELOG.md`](../CHANGELOG.md)：版本歷史。
