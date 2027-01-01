# SmartNote 系統架構文件（Architecture）

## 1. 整體架構概觀

本系統為純靜態前端（Serverless）個人與多人共享理財帳務管理系統，直接部署於 GitHub Pages，不使用任何前端框架或 npm 打包工具：

- **前端介面層**：[index.html](file:///c:/Users/User/Documents/my-finance/index.html)、[style.css](file:///c:/Users/User/Documents/my-finance/style.css)、[app.js](file:///c:/Users/User/Documents/my-finance/app.js)（ES Modules ＋ Hash 路由 `#/`）。
- **Firebase 設定層**：[firebase-config.js](file:///c:/Users/User/Documents/my-finance/firebase-config.js) 提供 Web App 設定參數。
- **驗證與雲端資料庫**：透過官方 CDN（`gstatic.com/firebasejs/10.14.1`）載入 Firebase Authentication（Google 登入／Email 登入）與 Cloud Firestore。
- **本機快取層**：以 `my-finance:<uid>:<ledgerId>:cache` 前綴儲存於瀏覽器 `localStorage`，用於離線或權限異常時的資料備援。

---

## 2. Hash 路由設計

| 路徑 | 頁面 | 權限需求 |
| --- | --- | --- |
| `#/login` | 登入頁（Google 一鍵登入、Email 登入） | 未登入可存取 |
| `#/` | 首頁儀表板（四大摘要卡、SVG 資產配置圖、可選年月支出分類圖、近期 5 筆交易） | 需登入 |
| `#/transactions` | 收支記帳頁（支援外幣折算、月份切換、篩選與編修） | 需登入 |
| `#/accounts` | 帳戶管理頁（資產／負債分組、外幣期初餘額、即時餘額連動） | 需登入 |
| `#/portfolio` | 投資管理頁（期初持股、買賣與股利、平均成本損益、手動更新市價） | 需登入 |
| `#/settings` | 系統設定頁（`memberEmails` 成員管理、目標配置比例、JSON 匯出與登出） | 需登入 |

---

## 3. Cloud Firestore 資料模型

```text
users/{uid}
  ├─ email, displayName, lastLedgerId, createdAt
  └─ （相容舊版 users/{uid}/accounts|transactions|trades|holdings，首次登入自動遷移）

ledgers/{ledgerId}
  ├─ name, ownerUid, ownerEmail, memberEmails (string[]), targetAllocation, createdAt
  ├─ accounts/{accountId}
  ├─ transactions/{txId}
  ├─ trades/{tradeId}
  └─ holdings/{symbol}
```

### 權限控管設計（[firestore.rules](file:///c:/Users/User/Documents/my-finance/firestore.rules)）
- **帳本讀取**：僅 `request.auth.token.email.lower() in resource.data.memberEmails` 的登入者可讀取。
- **帳本建立**：`ownerUid` 必須等於 `request.auth.uid`，且建立者 Email 必須包含於 `memberEmails`。
- **帳本設定與成員異動**：僅 `ownerUid` 可修改 `memberEmails` 或刪除帳本。
- **子集合讀寫**：`isLedgerMember(ledgerId)` 驗證呼叫者 Email 存在於父文件 `ledgers/{ledgerId}.memberEmails`；其中 `transactions` 額外強制檢查 `amount > 0`。

---

## 4. 計算引擎與資料一致性

所有統計數字皆由純函式從原始文件即時計算（不另存冗餘總額）：
1. **帳戶餘額（`computeAccountBalances`）**：`期初餘額（TWD） ＋ 收入 − 支出 ＋ 轉入 − 轉出`。
2. **投資損益（`computePortfolio`）**：依時間排序 `trades`，以移動平均成本法處理 `initial`（期初持股）、`buy`、`sell` 與 `dividend`，並依 `holdings` 手動市價與匯率計算市值、未實現損益與總報酬率。
3. **儀表板彙整（`computeDashboardMetrics`）**：分別統計當月收支結餘與指定年月的支出分類佔比，並計算總資產、總負債與淨資產。
