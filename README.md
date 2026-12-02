# WatchStock iPad 獨立版 (Capacitor + 純 JS 量化引擎 + `.ipa`)

本專案為 `WatchStock` 的 iPad 獨立版，已移除 **Fubon 即時連線 (`127.0.0.1:8765`)** 與 **本機 Python 伺服器依賴**，並將整套 **7 大策略量化掃描與買賣點回測引擎** 改寫為純 JavaScript (`www/ipad_scanner.js`)，搭配 Capacitor 原生 HTTP (`CapacitorHttp`) 繞過網域限制，讓 iPad 可以**完全不靠電腦，直接聯網更新全市場 125 檔股票並重算買賣訊號**！

---

## 📱 功能特色（iPad 獨立版）
- **完全不靠電腦 / 免開 Python / 免連 Fubon**：
  - `.ipa` 只需要安裝一次，打開後隨時可點右上角 **`🔄 完整更新全部`** 或 **`🔄 更新當前族群`**，直接在 iPad 上向 Yahoo Finance 與 FinMind 抓取最新數據，現場重算 7 大策略、RS 強勢排名、買賣訊號與大盤均線！
- **智慧快取與離線記憶 (IndexedDB)**：
  - 更新後的最新掃描結果會自動儲存在 iPad App 的 IndexedDB 中，下次打開直接保留最新數據；月營收與當日三大法人亦會自動快取以節省 API 次數。
- **注意股本機記憶**：`⭐ 我的注意股` 自動儲存在 iPad App 本機 `localStorage`。
- **iPad 觸控排版優化**：直向或窄螢幕模式下支援 `☰ 選股清單` 側邊抽屜收合，不擠壓 K 線圖。

---

## 🚀 如何取得 `.ipa` 並安裝到 iPad

1. 前往 GitHub 專案頁面的 **Actions** 分頁。
2. 點選最新的 **Build WatchStock iPad (.ipa)** 工作流程，等待綠燈完成（約 2～3 分鐘）。
3. 在下方 **Artifacts** 區塊下載 `WatchStockiPad-ipa`，解壓縮後即可取得 `WatchStockiPad.ipa`。
4. 使用 **Sideloadly**、**AltStore** 或 **TrollStore** 將 `WatchStockiPad.ipa` 簽章並安裝到 iPad。
   > 註：若使用免費 Apple ID（Sideloadly / AltStore）自簽，需每 7 天重新續簽一次；日常更新股市資料不需要重新打包 `.ipa`，直接在 iPad App 內點擊更新按鈕即可！
