"""
將 d:/Claude_AI/WatchStock 的最新看盤資料與前端打包成 iPad 離線版 (www/)，
移除 Fubon 即時連線與本機 Python 伺服器輪詢，內嵌圖表核心與公司資料快取。
"""
import json
import os
import re
import shutil

SRC_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "WatchStock"))
DST_DIR = os.path.dirname(os.path.abspath(__file__))
WWW_DIR = os.path.join(DST_DIR, "www")

ASSET_FILES = [
    "lightweight-charts.js",
    "html2canvas.min.js",
    "favicon.svg",
    "favicon.ico",
    "logo.png",
    "logo.svg",
]

IPAD_CSS = """
/* iPad Offline & Responsive Enhancements */
html, body {
  -webkit-tap-highlight-color: transparent;
  -webkit-touch-callout: none;
  overscroll-behavior: none;
}
body {
  padding-top: env(safe-area-inset-top);
  padding-bottom: env(safe-area-inset-bottom);
  padding-left: env(safe-area-inset-left);
  padding-right: env(safe-area-inset-right);
}
#btn-toggle-side {
  display: none;
  background: #21262d;
  border: 1px solid #388bfd;
  color: #58a6ff;
  font-weight: 700;
}
#side-backdrop {
  display: none;
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  z-index: 900;
}
#side-backdrop.open {
  display: block;
}
@media (max-width: 1024px) {
  #btn-toggle-side {
    display: inline-flex;
  }
  #side {
    position: fixed;
    top: env(safe-area-inset-top);
    bottom: env(safe-area-inset-bottom);
    left: 0;
    z-index: 1000;
    background: #0f1419;
    transform: translateX(-100%);
    transition: transform 0.22s ease;
    box-shadow: 6px 0 24px rgba(0, 0, 0, 0.7);
  }
  #side.open {
    transform: translateX(0);
  }
  #topbar {
    padding: 8px 10px;
    gap: 8px;
  }
  .btn {
    padding: 7px 11px;
    font-size: 13px;
  }
  .it {
    padding: 10px 12px;
  }
}
"""

IPAD_JS = """
// ---------- iPad Offline Mode Helpers ----------
function toggleSidebar() {
  const side = document.getElementById('side');
  const backdrop = document.getElementById('side-backdrop');
  if (!side) return;
  const willOpen = !side.classList.contains('open');
  side.classList.toggle('open', willOpen);
  if (backdrop) backdrop.classList.toggle('open', willOpen);
}
function closeSidebar() {
  const side = document.getElementById('side');
  const backdrop = document.getElementById('side-backdrop');
  if (side) side.classList.remove('open');
  if (backdrop) backdrop.classList.remove('open');
}
"""


def transform_html(html: str, stock_info: dict) -> str:
    # 1. Viewport & Apple Web App meta tags
    old_meta = '<meta name="viewport" content="width=device-width,initial-scale=1">'
    new_meta = (
        '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">\n'
        '<meta name="apple-mobile-web-app-capable" content="yes">\n'
        '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n'
        '<meta name="apple-mobile-web-app-title" content="WatchStock">'
    )
    if old_meta in html:
        html = html.replace(old_meta, new_meta, 1)
    else:
        html = html.replace("<head>", "<head>\n" + new_meta, 1)

    # 2. Local scripts instead of remote CDNs (fully offline capable)
    html = html.replace(
        '<script src="https://unpkg.com/lightweight-charts@4.2.0/dist/lightweight-charts.standalone.production.js"></script>',
        '<script src="./lightweight-charts.js"></script>',
    )
    html = html.replace(
        '<script src="https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js" onerror="this.onerror=null;this.src=\'html2canvas.min.js\'"></script>',
        '<script src="./html2canvas.min.js"></script>',
    )
    html = html.replace('href="/favicon.svg"', 'href="./favicon.svg"')
    html = html.replace('href="/favicon.ico"', 'href="./favicon.ico"')

    # 3. Inject iPad CSS + backdrop div
    html = html.replace("</style>", IPAD_CSS + "\n</style>", 1)
    html = html.replace(
        '<div id="main">',
        '<div id="side-backdrop" onclick="closeSidebar()"></div>\n<div id="main">',
        1,
    )

    # 4. Update #topbar: add sidebar toggle button, replace server/Fubon pills with iPad badge, hide desktop-only buttons
    html = html.replace(
        '<div class="brand-badge"',
        '<button id="btn-toggle-side" class="btn" onclick="toggleSidebar()">☰ 選股清單</button>\n      <div class="brand-badge"',
        1,
    )
    html = html.replace(
        '<span id="srv-status" class="pill pill-offline">⚪ 伺服器偵測中</span>',
        '<span id="srv-status" class="pill pill-online" title="iPad 獨立離線版 (無需 Fubon 即時連線)">📱 iPad 離線版</span>',
    )
    html = html.replace(
        '<span id="fubon-status" class="pill pill-offline" title="富邦統一即時連線 (Port 8765)">⚪ 富邦連線中...</span>',
        '',
    )
    # Hide auto-refresh, config, update-sector, update-all buttons (require local Python server)
    html = re.sub(
        r'<label[^>]*>\s*<input type="checkbox" id="auto-refresh-toggle">.*?</label>',
        '',
        html,
        flags=re.DOTALL,
    )
    for btn_id in ["btn-strategy-config", "btn-sec-update", "btn-all-update"]:
        html = re.sub(
            rf'<button id="{btn_id}"[^>]*>.*?</button>',
            '',
            html,
            flags=re.DOTALL,
        )
    for line_old, line_new in [
        ("document.getElementById('btn-sec-update').onclick=", "const _bSec=document.getElementById('btn-sec-update');if(_bSec)_bSec.onclick="),
        ("document.getElementById('btn-all-update').onclick=", "const _bAll=document.getElementById('btn-all-update');if(_bAll)_bAll.onclick="),
        ("document.getElementById('auto-refresh-toggle').onchange=", "const _aRef=document.getElementById('auto-refresh-toggle');if(_aRef)_aRef.onchange="),
    ]:
        html = html.replace(line_old, line_new)

    # 5. Inject offline stock info cache & iPad JS helpers right after `let D=...;`
    offline_info_js = (
        "const OFFLINE_STOCK_INFO = "
        + json.dumps(stock_info, ensure_ascii=False)
        + ";\n"
        + IPAD_JS
    )
    html = html.replace(
        "const pct=v=>(v>0?'+':'')+v+'%';",
        offline_info_js + "\nconst pct=v=>(v>0?'+':'')+v+'%';",
        1,
    )

    # 6. Auto-close sidebar drawer on iPad portrait when selecting a stock
    html = html.replace(
        "function show(s){\n  cur=s.id;curS=s;",
        "function show(s){\n  cur=s.id;curS=s;\n  if (window.innerWidth <= 1024) closeSidebar();",
        1,
    )

    # 7. Remove Fubon REST fetch in show(s)
    html = re.sub(
        r"// 檢查是否缺少今日 K 棒，若盤中缺少則向富邦統一連線立即補齊.*?\.catch\(\(\)=>\{\}\);\s*\}",
        "// iPad 版不使用 Fubon 即時連線",
        html,
        flags=re.DOTALL,
    )

    # 8. Disable Fubon WebSocket & 127.0.0.1 server polling
    html = html.replace(
        "function initFubonWebSocket() {",
        "function initFubonWebSocket() {\n  return; // iPad 版不使用 Fubon WebSocket",
        1,
    )
    html = html.replace(
        "async function checkServer(){",
        "async function checkServer(){\n  isServerOnline = false;\n  return false; // iPad 離線版不輪詢本機伺服器",
        1,
    )
    html = html.replace("setInterval(checkServer, 3000);", "// checkServer interval disabled for iPad", 1)

    # 9. In updateCurrentStockDirectly(), skip FUBON_HTTP_BASE and go straight to FinMind
    html = re.sub(
        r"showToast\(`正在透過富邦統一連線.*?// 備援 FinMind",
        "showToast(`正在透過 FinMind 抓取 ${sid} ${curS.name} 最新日 K...`,'info',2000);\n  // 直接使用 FinMind 公開 API (支援瀏覽器跨網域)",
        html,
        flags=re.DOTALL,
    )

    # 10. Make loadWatchList / saveWatchList pure localStorage (no 127.0.0.1 fetch)
    html = re.sub(
        r"async function loadWatchList\(\)\{.*?updateWatchUI\(\);\s*\}",
        """async function loadWatchList(){
  try {
    const saved = localStorage.getItem('wstock_watchlist');
    if (saved) {
      const arr = JSON.parse(saved);
      if (Array.isArray(arr)) watchList = arr.map(String);
    }
  } catch(e) {}
  updateWatchUI();
}""",
        html,
        count=1,
        flags=re.DOTALL,
    )
    html = re.sub(
        r"async function saveWatchList\(\)\{.*?\}\s*\}",
        """async function saveWatchList(){
  try { localStorage.setItem('wstock_watchlist', JSON.stringify(watchList)); } catch(e){}
  updateWatchUI();
}""",
        html,
        count=1,
        flags=re.DOTALL,
    )

    # 11. Make loadStockInfo() read OFFLINE_STOCK_INFO with graceful fallback
    html = re.sub(
        r"async function loadStockInfo\(sid, force = false\)\{.*?switchInfoTab\(currentActiveTab\);\s*\}",
        """async function loadStockInfo(sid, force = false){
  const loadingEl = document.getElementById('info-loading');
  const profileContent = document.getElementById('info-tab-profile-content');
  const newsContent = document.getElementById('info-tab-news-content');
  const linksContent = document.getElementById('info-tab-links-content');

  if (loadingEl) loadingEl.style.display = 'block';
  if (profileContent) profileContent.style.display = 'none';
  if (newsContent) newsContent.style.display = 'none';
  if (linksContent) linksContent.style.display = 'none';

  const s = D.find(x => x.id === sid) || curS || {};
  const cached = (typeof OFFLINE_STOCK_INFO !== 'undefined' && OFFLINE_STOCK_INFO[sid]) ? OFFLINE_STOCK_INFO[sid] : null;
  const data = cached || {
    id: sid,
    profile: {
      name: s.name || sid,
      industry: s.sector || '-',
      summary: '此檔個股未包含於離線基本資料快取中，您可切換至上方【外部研報與官網】分頁直接查閱 Yahoo 股市、Goodinfo 或公開資訊觀測站資料。'
    },
    news: [],
    customers: []
  };
  currentStockInfoData = data;
  renderStockInfoUI(data);

  if (loadingEl) loadingEl.style.display = 'none';
  switchInfoTab(currentActiveTab);
}""",
        html,
        count=1,
        flags=re.DOTALL,
    )

    return html


def main():
    os.makedirs(WWW_DIR, exist_ok=True)

    src_html = os.path.join(SRC_DIR, "index.html")
    if not os.path.exists(src_html):
        raise FileNotFoundError(f"找不到來源檔案: {src_html}")

    for fname in ASSET_FILES:
        src_path = os.path.join(SRC_DIR, fname)
        if os.path.exists(src_path):
            shutil.copy2(src_path, os.path.join(WWW_DIR, fname))
            print(f"[OK] Copied {fname}")
        else:
            print(f"[WARN] Missing optional asset: {fname}")

    stock_info = {}
    info_path = os.path.join(SRC_DIR, "stock_info_cache.json")
    if os.path.exists(info_path):
        with open(info_path, "r", encoding="utf-8") as f:
            stock_info = json.load(f)
        print(f"[OK] Loaded stock_info_cache.json ({len(stock_info)} entries)")

    with open(src_html, "r", encoding="utf-8") as f:
        raw_html = f.read()

    ipad_html = transform_html(raw_html, stock_info)
    dst_html = os.path.join(WWW_DIR, "index.html")
    with open(dst_html, "w", encoding="utf-8") as f:
        f.write(ipad_html)

    size_mb = os.path.getsize(dst_html) / (1024 * 1024)
    print(f"[DONE] Generated iPad bundle at {dst_html} ({size_mb:.2f} MB)")


if __name__ == "__main__":
    main()
