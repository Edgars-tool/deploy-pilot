# deploy-pilot

> 部署工作流技能：**Docker Compose 優先**，systemd / PM2 為進階模式。
> 主流程 `detect → compose → healthcheck → rollback`。

[![Version](https://img.shields.io/badge/version-1.1.0-blue.svg)](./CHANGELOG.md)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-linux%20%7C%20macos%20%7C%20windows-lightgrey.svg)]()
[![Hermes Skill](https://img.shields.io/badge/hermes-skill-purple.svg)]()

## 它是什麼

`deploy-pilot` 是一個部署自動化技能，把三種常見部署模式（Docker Compose / PM2 / systemd）的偵測、配置、部署、健康檢查、回滾流程，整合成一份 SKILL.md + 一支 bash CLI。

**Compose-first 原則**：未指定模式時一律走 Compose 路徑。PM2 / systemd 必須以位置參數 `deploy pm2` 或 `deploy systemd` 顯式啟用。

## 快速開始

```bash
# 1. 偵測環境並推薦模式
./scripts/deploy-pilot.sh detect

# 2. 產生配置（預設 docker compose）
./scripts/deploy-pilot.sh config

# 3. 執行部署（含自動快照）
./scripts/deploy-pilot.sh deploy

# 4. 健康檢查
./scripts/deploy-pilot.sh status

# 5. 回滾到最近一個快照
./scripts/deploy-pilot.sh rollback
```

## 冒煙測試
在不改動系統的前提下，執行冒煙測試腳本即可確認 CLI 可正常運作：
```bash
./examples/smoke-detect.sh
```
它只呼叫唯讀的 `detect` 子命令（不產生配置、不部署、不建立快照），印出環境偵測結果並以 exit code 0 代表通過。

## 倉儲結構

```
deploy-pilot/
├── SKILL.md                # ⭐ 主文件（Hermes skill 規格，v1.1.0）
├── README.md               # 你正在讀的這份
├── CHANGELOG.md            # 版本歷史
├── LICENSE                 # MIT
├── scripts/
│   └── deploy-pilot.sh     # 可執行 CLI（從 SKILL.md 抽出的 bash 函式）
├── examples/
│   └── smoke-detect.sh     # 冒煙測試：唯讀執行 detect
├── templates/              # 部署配置範本
│   ├── Dockerfile.template
│   ├── docker-compose.yml.template
│   ├── ecosystem.config.js.template
│   └── systemd.service.template
└── experimental/
    └── nodejs/             # ⚠️ 非規範實作，僅供參考
```

## 與 Hermes 整合

把 `SKILL.md` 複製或 symlink 到 Hermes profile 的 skills 目錄即可：

```bash
# Linux / macOS / WSL
cp SKILL.md ~/.hermes/profiles/default/skills/deploy-pilot.md

# 或直接從 repo symlink（推薦，方便同步更新）
ln -sf "$(pwd)/SKILL.md" ~/.hermes/profiles/default/skills/deploy-pilot.md
```

Hermes 內呼叫範例：

```yaml
skill: deploy-pilot
args:
  action: deploy
  mode: docker          # 預設，可省略
  version: v1.2.3
```

## 部署模式對照

| 模式 | 需要 | 平台 | 備註 |
|------|------|------|------|
| **docker** （預設） | Docker + Compose | 全平台 | 主路徑，最少配置 |
| **pm2** | Node.js + PM2 | 全平台 | 進階：需 `ecosystem.config.js` |
| **systemd** | Linux + sudo | Linux only | 進階：Windows/macOS 僅產配置檔 |

## 環境變數

完整列表見 [`SKILL.md` § 環境變數](./SKILL.md#環境變數)。常用：

| 變數 | 預設 | 說明 |
|------|------|------|
| `APP_NAME` | `my-app` | 應用名稱 |
| `PORT` | `3000` | 服務端口 |
| `BACKUP_KEEP` | `5` | 保留快照數量 |
| `HEALTH_ENDPOINT` | `/health` | 健康檢查端點 |

## 已知限制

- **systemd 跨平台**：Windows / macOS 僅產配置檔，部署需在 Linux 主機手動安裝
- **快照範圍**：僅備份配置檔（compose / ecosystem / .service），**不含 Docker 映像本身**
- **無密碼 sudo**：systemd 模式若無 NOPASSWD sudo 會退回手動指令模式

## 版本

當前 **v1.1.0**。詳見 [CHANGELOG.md](./CHANGELOG.md)。

## 授權

MIT — 詳見 [LICENSE](./LICENSE)。
