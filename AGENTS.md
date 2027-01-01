## 技術規定
- 純前端 HTML/CSS/JavaScript，不用框架與打包工具（不用 npm），部署在 GitHub Pages
- Firebase（Authentication Google 登入與 Cloud Firestore）透過官方 CDN ESM 載入，設定檔置於 `firebase-config.js`
- 帳本資料存於 Cloud Firestore `ledgers/{ledgerId}`，以 `memberEmails`（Gmail 小寫陣列）控管成員讀寫權限
- `localStorage` 僅作為本機快取與離線／權限備援，key 加前綴 `"my-finance:"`
- 不用 `innerHTML` 插入使用者輸入
- 介面用繁體中文，手機也要能用
## 工作方式
- 動手前先給實作計畫，我同意後再改檔案
- 完成後列出修改的檔案與驗證步驟
## 禁止事項
- 不把金鑰或密碼寫進程式碼
- 不自己 commit、push
- 不刪除或修改專案資料夾以外的檔案
