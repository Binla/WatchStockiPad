# WatchStock iPad 離線版 (Capacitor + GitHub Actions `.ipa`)

本專案為 `WatchStock` 的 iPad 專用版本，已移除 **Fubon 即時連線 (`127.0.0.1:8765`)** 與 **本機 Python 伺服器輪詢**，並內嵌 K 線圖表核心與公司基本資料快取，可透過 GitHub Actions 雲端自動編譯出 `.ipa` 安裝檔。

---

## 📱 功能特色（iPad 版）
- **完全免連 Fubon / 免開電腦伺服器**：開箱即看全市場股票一年期 K 線、均線（MA5/10/20/60）、買賣訊號與回測績效。
- **支援盤後單檔更新**：點擊上方 `⚡ 快速更新個股` 可直接透過 FinMind 公開 API 抓取該股最新日 K。
- **注意股本機記憶**：`⭐ 我的注意股` 自動儲存在 iPad App 本機 `localStorage`。
- **iPad 觸控排版優化**：直向或窄螢幕模式下支援 `☰ 選股清單` 側邊抽屜收合，不擠壓 K 線圖。

---

## 🚀 如何取得 `.ipa` 並安裝到 iPad

1. 前往 GitHub 專案頁面的 **Actions** 分頁。
2. 點選最新的 **Build WatchStock iPad (.ipa)** 工作流程，等待綠燈完成（約 2～3 分鐘）。
3. 在下方 **Artifacts** 區塊下載 `WatchStockiPad-ipa`，解壓縮後即可取得 `WatchStockiPad.ipa`。
4. 使用 **Sideloadly**、**AltStore** 或 **TrollStore** 將 `WatchStockiPad.ipa` 簽章並安裝到 iPad。
   > 註：若使用免費 Apple ID（Sideloadly / AltStore）自簽，需每 7 天重新續簽一次。

---

## 🔄 如何同步電腦端的最新選股資料

每次在電腦 `d:\Claude_AI\WatchStock` 更新完最新盤後資料後，在 `WatchStockiPad` 資料夾執行：

```bash
python sync_from_watchstock.py
git add www/index.html
git commit -m "Update WatchStock iPad data"
git push
```

Push 後 GitHub Actions 會自動重新打包最新資料的 `.ipa`！
