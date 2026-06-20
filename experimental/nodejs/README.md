# experimental/nodejs/ — Node.js 原型參考

> ⚠️ **非規範實作**（non-canonical）。本目錄保留 deploy-pilot 早期的 Node.js 原型版本，**不會被 Hermes 載入**，僅作為參考。

## 為什麼保留？

設計初期同時嘗試了兩種實作路線：

1. **bash 版本**（最終採用）— 跨平台、零依賴，符合 Hermes SKILL.md 規格
2. **Node.js 版本**（本目錄）— 模組化、可程式化呼叫，但需要 Node runtime

最後選 bash 版的理由：
- Hermes skill 規格是 markdown-based（`SKILL.md` + YAML frontmatter），不認 `skill.json` + `index.js`
- bash 版本任何 Linux/macOS/WSL 都能直接跑，無 runtime 依賴
- Compose-first 路徑下，多數操作就是包 `docker compose` 指令，bash 反而更直觀

## 為什麼不刪？

- 部分設計（快照輪轉保留 5 個、systemd 失敗印手動指令、HTTP 健檢 Promise 退避）已吸收進主版本
- 若未來要做 Hermes plugin（不只是 skill），Node.js 模組化會是基礎
- 保留歷史脈絡，方便後續 contributor 理解設計演進

## 結構

```
experimental/nodejs/
├── package.json     # 模組元資料
├── index.js         # 主入口，匯出 detect/config/deploy/health/rollback
└── lib/
    ├── detect.js
    ├── config.js
    ├── deploy.js
    ├── health.js
    └── rollback.js
```

## 用法（如果你真的要跑）

```bash
cd experimental/nodejs
npm install
node -e "require('./').detect({}).then(console.log)"
```

但建議直接用 [`scripts/deploy-pilot.sh`](../../scripts/deploy-pilot.sh)。
