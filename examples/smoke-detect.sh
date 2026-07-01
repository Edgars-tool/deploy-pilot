#!/usr/bin/env bash
# examples/smoke-detect.sh — deploy-pilot 冒煙測試（smoke test）
#
# 目的：以「唯讀、不改動系統」的方式驗證 deploy-pilot CLI 可正常執行。
# 只呼叫 `detect` 子命令 —— 它僅偵測環境並印出推薦模式，
# 不會產生配置、不會部署、也不會建立快照，因此可安全重複執行（dry）。
#
# 用法：
#   ./examples/smoke-detect.sh
#
# 預期：印出 "═══ Environment Detection ═══" 區塊與 "Recommended: <mode>"，
# 並以 exit code 0 結束 —— 即代表冒煙測試通過。

set -euo pipefail

# 相對於本腳本定位 repo 內的 CLI，避免依賴當前工作目錄
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI="$SCRIPT_DIR/../scripts/deploy-pilot.sh"

echo "▶ smoke test: deploy-pilot detect（唯讀，不改動系統）"
bash "$CLI" detect
echo "✅ smoke test 通過：CLI 可執行且 detect 正常回應"
