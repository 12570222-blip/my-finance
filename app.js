import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// ==========================================
// 1. 常數與預設設定
// ==========================================
const STORAGE_PREFIX = "my-finance:";
const ACCOUNT_TYPES = {
  cash: { label: "現金", group: "asset" },
  bank: { label: "銀行存款", group: "asset" },
  broker: { label: "證券戶", group: "asset" },
  debt: { label: "信用卡／負債", group: "debt" }
};
const EXPENSE_CATEGORIES = ["飲食", "交通", "居住", "日用", "娛樂", "醫療", "其他"];
const INCOME_CATEGORIES = ["薪資", "獎金", "股利或投資收益", "其他"];
const CURRENCIES = {
  TWD: { label: "TWD 台幣", short: "TWD", defaultRate: 1 },
  USD: { label: "USD 美金", short: "USD", defaultRate: 32.5 },
  JPY: { label: "JPY 日圓", short: "JPY", defaultRate: 0.21 },
  EUR: { label: "EUR 歐元", short: "EUR", defaultRate: 35.0 },
  HKD: { label: "HKD 港幣", short: "HKD", defaultRate: 4.18 },
  GBP: { label: "GBP 英鎊", short: "GBP", defaultRate: 41.0 },
  CNY: { label: "CNY 人民幣", short: "CNY", defaultRate: 4.45 },
  AUD: { label: "AUD 澳幣", short: "AUD", defaultRate: 20.5 }
};
const PAGE_TITLES = {
  "/": "首頁儀表板",
  "/transactions": "收支記帳",
  "/accounts": "帳戶管理",
  "/portfolio": "投資管理",
  "/settings": "系統設定",
  "/login": "登入系統"
};

// 初始化 Firebase
const cfg = typeof firebaseConfig !== "undefined" ? firebaseConfig : globalThis.firebaseConfig;
let firebaseApp;
let auth;
let db;
let googleProvider;
let initError = null;

try {
  if (!cfg || !cfg.apiKey) {
    throw new Error("找不到 firebaseConfig 設定，請確認 firebase-config.js 是否正確載入。");
  }
  firebaseApp = initializeApp(cfg);
  auth = getAuth(firebaseApp);
  db = getFirestore(firebaseApp);
  googleProvider = new GoogleAuthProvider();
} catch (err) {
  initError = err;
}

// ==========================================
// 2. 全域狀態
// ==========================================
const state = {
  authReady: false,
  user: null,
  cloudError: null,
  ledgers: [],
  currentLedgerId: null,
  settings: {
    email: "",
    displayName: "",
    targetAllocation: { cash: 40, stock: 60 },
    createdAt: ""
  },
  accounts: [],
  transactions: [],
  trades: [],
  holdings: {},
  ui: {
    txFormType: "expense",
    txMonth: getTodayStr().slice(0, 7),
    dashboardExpenseMonth: getTodayStr().slice(0, 7),
    txFilterType: "all",
    txFilterCategory: "all",
    txFilterAccount: "all",
    editingAccountId: null
  }
};

// ==========================================
// 3. DOM 與格式化工具（絕不使用 innerHTML 插入使用者輸入）
// ==========================================
function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val === undefined || val === null) continue;
    if (key === "className") {
      node.className = val;
    } else if (key === "dataset") {
      Object.assign(node.dataset, val);
    } else if (key.startsWith("on") && typeof val === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), val);
    } else if (key === "value" || key === "checked" || key === "disabled" || key === "selected") {
      node[key] = val;
    } else {
      node.setAttribute(key, String(val));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val !== undefined && val !== null) node.setAttribute(key, String(val));
  }
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

function getTodayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatNumber(num) {
  return new Intl.NumberFormat("zh-TW").format(Math.round(Number(num) || 0));
}

function formatCurrency(num, { showSign = false } = {}) {
  const n = Math.round(Number(num) || 0);
  const absFormatted = formatNumber(Math.abs(n));
  if (n > 0) return `${showSign ? "+" : ""}$${absFormatted}`;
  if (n < 0) return `-$${absFormatted}`;
  return "$0";
}

function getPnlClass(num) {
  const n = Number(num) || 0;
  if (n > 0) return "text-up";
  if (n < 0) return "text-down";
  return "";
}

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  const toast = el("div", { className: `toast ${type}` }, message);
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3200);
}

function openModal(title, contentNode) {
  document.getElementById("modal-title").textContent = title;
  const body = document.getElementById("modal-body");
  body.replaceChildren(contentNode);
  document.getElementById("modal-overlay").classList.remove("hidden");
}

function closeModal() {
  document.getElementById("modal-overlay").classList.add("hidden");
  document.getElementById("modal-body").replaceChildren();
}

function createCurrencyAmountField({
  defaultCurrency = "TWD",
  defaultOriginalAmount = "",
  defaultRate = 1,
  allowNegative = false,
  placeholder = "金額"
} = {}) {
  const curSelect = el("select", { className: "form-control currency-select" },
    Object.entries(CURRENCIES).map(([code, info]) =>
      el("option", { value: code, selected: code === defaultCurrency }, info.label)
    )
  );
  const amountInput = el("input", {
    type: "number",
    step: defaultCurrency === "TWD" ? "1" : "any",
    min: allowNegative ? undefined : "0.0001",
    className: "form-control amount-input",
    placeholder,
    value: defaultOriginalAmount !== "" ? String(defaultOriginalAmount) : "",
    required: true
  });
  const rateInput = el("input", {
    type: "number",
    step: "any",
    min: "0.0001",
    className: "form-control rate-input",
    title: "對新台幣匯率",
    placeholder: "匯率",
    value: String(defaultRate || CURRENCIES[defaultCurrency]?.defaultRate || 1)
  });
  const preview = el("div", { className: "twd-preview" });

  const syncUi = () => {
    const cur = curSelect.value;
    const isTwd = cur === "TWD";
    rateInput.classList.toggle("hidden", isTwd);
    amountInput.step = isTwd ? "1" : "any";
    const orig = Number(amountInput.value) || 0;
    const rate = isTwd ? 1 : (Number(rateInput.value) || 0);
    const twd = Math.round(orig * rate);
    preview.textContent = isTwd ? "" : `約折合新台幣 ${formatCurrency(twd)}（匯率 ${rate}）`;
  };

  curSelect.addEventListener("change", () => {
    const cur = curSelect.value;
    rateInput.value = String(CURRENCIES[cur]?.defaultRate ?? 1);
    syncUi();
  });
  amountInput.addEventListener("input", syncUi);
  rateInput.addEventListener("input", syncUi);
  syncUi();

  const container = el("div", {}, [
    el("div", { className: "currency-amount-wrap" }, [curSelect, amountInput, rateInput]),
    preview
  ]);

  return {
    container,
    getValues: () => {
      const currency = curSelect.value;
      const originalAmount = Number(amountInput.value) || 0;
      const exchangeRate = currency === "TWD" ? 1 : (Number(rateInput.value) || 1);
      const twdAmount = Math.round(originalAmount * exchangeRate);
      return { currency, originalAmount, exchangeRate, twdAmount };
    }
  };
}

// ==========================================
// 4. 純函式計算引擎（N4：由原始紀錄即時推算）
// ==========================================
function computeAccountBalances(accounts, transactions) {
  const balances = {};
  for (const acc of accounts) {
    balances[acc.id] = Math.round(Number(acc.openingBalance) || 0);
  }

  for (const tx of transactions) {
    const amt = Math.round(Number(tx.amount) || 0);
    if (tx.type === "income" && balances[tx.accountId] !== undefined) {
      balances[tx.accountId] += amt;
    } else if (tx.type === "expense" && balances[tx.accountId] !== undefined) {
      balances[tx.accountId] -= amt;
    } else if (tx.type === "transfer") {
      if (balances[tx.accountId] !== undefined) balances[tx.accountId] -= amt;
      if (balances[tx.toAccountId] !== undefined) balances[tx.toAccountId] += amt;
    }
  }

  const assetAccounts = [];
  const debtAccounts = [];
  let assetSubtotal = 0;
  let debtSubtotal = 0;
  let totalLiabilities = 0;

  for (const acc of accounts) {
    const bal = balances[acc.id] ?? 0;
    const enriched = { ...acc, balance: bal };
    if (acc.type === "debt") {
      debtAccounts.push(enriched);
      debtSubtotal += bal;
      if (bal < 0) totalLiabilities += Math.abs(bal);
    } else {
      assetAccounts.push(enriched);
      assetSubtotal += bal;
    }
  }

  return {
    balances,
    assetAccounts,
    debtAccounts,
    assetSubtotal,
    debtSubtotal,
    totalLiabilities
  };
}

function computePortfolio(trades, holdings) {
  const sorted = [...trades].sort((a, b) => {
    const d = (a.date || "").localeCompare(b.date || "");
    if (d !== 0) return d;
    return (a.createdAt || "").localeCompare(b.createdAt || "");
  });

  const map = {};
  for (const t of sorted) {
    const sym = (t.symbol || "").trim().toUpperCase();
    if (!sym) continue;
    if (!map[sym]) {
      map[sym] = {
        symbol: sym,
        name: t.name || sym,
        currency: t.currency || "TWD",
        exchangeRate: Number(t.exchangeRate) || 1,
        qty: 0,
        holdingCost: 0,
        realizedPnL: 0,
        dividends: 0
      };
    }
    const pos = map[sym];
    if (t.name) pos.name = t.name;
    if (t.currency) pos.currency = t.currency;
    if (t.exchangeRate) pos.exchangeRate = Number(t.exchangeRate) || 1;

    const q = Number(t.quantity) || 0;
    const p = Number(t.price) || 0;
    const rate = Number(t.exchangeRate) || 1;
    const fee = Math.round(Number(t.fee) || 0);

    if (t.side === "buy" || t.side === "initial") {
      pos.qty += q;
      pos.holdingCost += Math.round(q * p * rate + fee);
    } else if (t.side === "sell") {
      const avg = pos.qty > 0 ? pos.holdingCost / pos.qty : 0;
      const soldCost = Math.round(avg * q);
      const proceeds = Math.round(q * p * rate - fee);
      pos.realizedPnL += proceeds - soldCost;
      pos.qty = Math.max(0, pos.qty - q);
      pos.holdingCost = pos.qty === 0 ? 0 : Math.max(0, pos.holdingCost - soldCost);
    } else if (t.side === "dividend") {
      pos.dividends += Math.round(q * p * rate - fee);
    }
  }

  const openPositions = [];
  let totalMarketValue = 0;
  let totalHoldingCost = 0;
  let totalUnrealizedPnL = 0;
  let totalRealizedPnL = 0;
  let totalDividends = 0;

  for (const pos of Object.values(map)) {
    totalRealizedPnL += pos.realizedPnL;
    totalDividends += pos.dividends;

    if (pos.qty > 0) {
      const currentPrice = Number(holdings[pos.symbol]?.currentPrice) || 0;
      const priceRate = pos.currency === "TWD" ? 1 : (Number(holdings[pos.symbol]?.exchangeRate) || pos.exchangeRate || 1);
      const avgCost = pos.holdingCost / pos.qty;
      const marketValue = Math.round(pos.qty * currentPrice * priceRate);
      const unrealizedPnL = marketValue - pos.holdingCost;
      const totalGain = unrealizedPnL + pos.realizedPnL + pos.dividends;
      const returnPct = pos.holdingCost > 0 ? (totalGain / pos.holdingCost) * 100 : 0;

      totalMarketValue += marketValue;
      totalHoldingCost += pos.holdingCost;
      totalUnrealizedPnL += unrealizedPnL;

      openPositions.push({
        ...pos,
        avgCost,
        currentPrice,
        marketValue,
        unrealizedPnL,
        returnPct
      });
    }
  }

  openPositions.sort((a, b) => b.marketValue - a.marketValue);
  const overallGain = totalUnrealizedPnL + totalRealizedPnL + totalDividends;
  const totalReturnPct = totalHoldingCost > 0 ? (overallGain / totalHoldingCost) * 100 : 0;

  return {
    openPositions,
    totalMarketValue,
    totalHoldingCost,
    totalUnrealizedPnL,
    totalRealizedPnL,
    totalDividends,
    totalReturnPct
  };
}

function computeDashboardMetrics(accounts, transactions, trades, holdings, currentMonthStr, expenseMonthStr = currentMonthStr) {
  const accSummary = computeAccountBalances(accounts, transactions);
  const portfolio = computePortfolio(trades, holdings);

  const cashAssets = accSummary.assetSubtotal;
  const stockAssets = portfolio.totalMarketValue;
  const totalAssets = cashAssets + stockAssets;
  const totalLiabilities = accSummary.totalLiabilities;
  const netWorth = totalAssets - totalLiabilities;

  let monthIncome = 0;
  let monthExpense = 0;
  let selectedMonthExpense = 0;
  const catMap = {};

  for (const tx of transactions) {
    const txMonth = (tx.date || "").slice(0, 7);
    const amt = Math.round(Number(tx.amount) || 0);
    if (txMonth === currentMonthStr) {
      if (tx.type === "income") {
        monthIncome += amt;
      } else if (tx.type === "expense") {
        monthExpense += amt;
      }
    }
    if (txMonth === expenseMonthStr && tx.type === "expense") {
      selectedMonthExpense += amt;
      const cat = tx.category || "其他";
      catMap[cat] = (catMap[cat] || 0) + amt;
    }
  }

  const expenseCategories = Object.entries(catMap)
    .map(([category, amount]) => ({
      category,
      amount,
      pct: selectedMonthExpense > 0 ? (amount / selectedMonthExpense) * 100 : 0
    }))
    .sort((a, b) => b.amount - a.amount);

  const recentTransactions = [...transactions]
    .sort((a, b) => {
      const d = (b.date || "").localeCompare(a.date || "");
      if (d !== 0) return d;
      return (b.createdAt || "").localeCompare(a.createdAt || "");
    })
    .slice(0, 5);

  return {
    cashAssets,
    stockAssets,
    totalAssets,
    totalLiabilities,
    netWorth,
    monthIncome,
    monthExpense,
    selectedMonthExpense,
    monthBalance: monthIncome - monthExpense,
    expenseCategories,
    recentTransactions
  };
}

// ==========================================
// 5. localStorage 快取（前綴 my-finance）與 Firestore 資料層
// ==========================================
function getCurrentLedger() {
  return state.ledgers.find((l) => l.id === state.currentLedgerId) || null;
}

function getCacheKey(uid, ledgerId = state.currentLedgerId) {
  return `${STORAGE_PREFIX}${uid}:${ledgerId || "default"}:cache`;
}

function saveLocalCache(uid) {
  if (!uid) return;
  try {
    const payload = {
      ledgers: state.ledgers,
      currentLedgerId: state.currentLedgerId,
      settings: state.settings,
      accounts: state.accounts,
      transactions: state.transactions,
      trades: state.trades,
      holdings: state.holdings,
      cachedAt: new Date().toISOString()
    };
    localStorage.setItem(getCacheKey(uid), JSON.stringify(payload));
    localStorage.setItem(`${STORAGE_PREFIX}${uid}:lastLedgerId`, state.currentLedgerId || "");
  } catch {
    // 忽略儲存空間不足錯誤
  }
}

function loadLocalCache(uid) {
  if (!uid) return false;
  try {
    const lastId = localStorage.getItem(`${STORAGE_PREFIX}${uid}:lastLedgerId`) || "default";
    const raw = localStorage.getItem(getCacheKey(uid, lastId));
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.ledgers)) state.ledgers = parsed.ledgers;
    if (parsed.currentLedgerId) state.currentLedgerId = parsed.currentLedgerId;
    if (parsed.settings) state.settings = parsed.settings;
    if (Array.isArray(parsed.accounts)) state.accounts = parsed.accounts;
    if (Array.isArray(parsed.transactions)) state.transactions = parsed.transactions;
    if (Array.isArray(parsed.trades)) state.trades = parsed.trades;
    if (parsed.holdings && typeof parsed.holdings === "object") state.holdings = parsed.holdings;
    return true;
  } catch {
    return false;
  }
}

function clearLocalCache(uid) {
  if (!uid) return;
  try {
    localStorage.removeItem(getCacheKey(uid));
    localStorage.removeItem(`${STORAGE_PREFIX}${uid}:lastLedgerId`);
  } catch {
    // ignore
  }
}

function formatCloudError(err) {
  const code = err?.code || "";
  if (code === "permission-denied" || (err?.message || "").includes("permissions")) {
    return "Cloud Firestore 權限不足（Missing or insufficient permissions）：請至 Firebase Console → Firestore Database → 規則，貼上 firestore.rules 的安全規則並點擊「發布」。目前暫存於本機 localStorage。";
  }
  if (code === "unavailable" || (err?.message || "").includes("offline")) {
    return "目前無法連線至 Cloud Firestore（或尚未建立 Firestore 資料庫），資料暫存於本機 localStorage。";
  }
  return `Cloud Firestore 同步失敗（${err?.message || err}），資料暫存於本機 localStorage。`;
}

function ledgerCol(name) {
  return collection(db, "ledgers", state.currentLedgerId, name);
}

async function cloudAdd(colName, payload) {
  if (!state.currentLedgerId || String(state.currentLedgerId).startsWith("local_")) {
    return {
      id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      synced: false
    };
  }
  try {
    const ref = await addDoc(ledgerCol(colName), payload);
    state.cloudError = null;
    return { id: ref.id, synced: true };
  } catch (err) {
    state.cloudError = formatCloudError(err);
    return {
      id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      synced: false
    };
  }
}

async function cloudUpdate(colName, docId, updated) {
  if (String(docId).startsWith("local_") || String(state.currentLedgerId).startsWith("local_")) {
    return { synced: false };
  }
  try {
    await updateDoc(doc(db, "ledgers", state.currentLedgerId, colName, docId), updated);
    state.cloudError = null;
    return { synced: true };
  } catch (err) {
    state.cloudError = formatCloudError(err);
    return { synced: false };
  }
}

async function cloudDelete(colName, docId) {
  if (String(docId).startsWith("local_") || String(state.currentLedgerId).startsWith("local_")) {
    return { synced: false };
  }
  try {
    await deleteDoc(doc(db, "ledgers", state.currentLedgerId, colName, docId));
    state.cloudError = null;
    return { synced: true };
  } catch (err) {
    state.cloudError = formatCloudError(err);
    return { synced: false };
  }
}

async function migrateLegacyUserDataToLedger(uid, ledgerId) {
  const legacyCols = ["accounts", "transactions", "trades"];
  for (const colName of legacyCols) {
    const snap = await getDocs(collection(db, "users", uid, colName));
    for (const d of snap.docs) {
      await setDoc(doc(db, "ledgers", ledgerId, colName, d.id), d.data());
    }
  }
  const holdingSnap = await getDocs(collection(db, "users", uid, "holdings"));
  for (const d of holdingSnap.docs) {
    await setDoc(doc(db, "ledgers", ledgerId, "holdings", d.id), d.data());
  }
}

async function loadLedgerData(ledgerId) {
  const ledger = state.ledgers.find((l) => l.id === ledgerId);
  state.currentLedgerId = ledgerId;
  state.settings.targetAllocation = ledger?.targetAllocation || { cash: 40, stock: 60 };

  const [accSnap, txSnap, tradeSnap, holdingSnap] = await Promise.all([
    getDocs(collection(db, "ledgers", ledgerId, "accounts")),
    getDocs(collection(db, "ledgers", ledgerId, "transactions")),
    getDocs(collection(db, "ledgers", ledgerId, "trades")),
    getDocs(collection(db, "ledgers", ledgerId, "holdings"))
  ]);

  state.accounts = accSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  state.transactions = txSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  state.trades = tradeSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  state.holdings = {};
  holdingSnap.docs.forEach((d) => {
    state.holdings[d.id] = { symbol: d.id, ...d.data() };
  });

  saveLocalCache(state.user.uid);
}

async function loadUserData(user) {
  const uid = user.uid;
  const userEmail = (user.email || "").trim().toLowerCase();
  const userDocRef = doc(db, "users", uid);
  const userSnap = await getDoc(userDocRef);

  let lastLedgerId = null;
  if (!userSnap.exists()) {
    const initialUser = {
      email: userEmail,
      displayName: user.displayName || userEmail.split("@")[0] || "理財使用者",
      lastLedgerId: null,
      createdAt: new Date().toISOString()
    };
    await setDoc(userDocRef, initialUser);
    state.settings = {
      email: initialUser.email,
      displayName: initialUser.displayName,
      targetAllocation: { cash: 40, stock: 60 },
      createdAt: initialUser.createdAt
    };
  } else {
    const data = userSnap.data();
    lastLedgerId = data.lastLedgerId || null;
    state.settings = {
      email: data.email || userEmail,
      displayName: data.displayName || user.displayName || "理財使用者",
      targetAllocation: data.targetAllocation || { cash: 40, stock: 60 },
      createdAt: data.createdAt || ""
    };
  }

  const ledgerQ = query(collection(db, "ledgers"), where("memberEmails", "array-contains", userEmail));
  const ledgerSnap = await getDocs(ledgerQ);
  state.ledgers = ledgerSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  if (state.ledgers.length === 0) {
    const defaultLedger = {
      name: "個人帳本",
      ownerUid: uid,
      ownerEmail: userEmail,
      memberEmails: [userEmail],
      targetAllocation: state.settings.targetAllocation || { cash: 40, stock: 60 },
      createdAt: new Date().toISOString()
    };
    const newLedgerRef = await addDoc(collection(db, "ledgers"), defaultLedger);
    state.ledgers = [{ id: newLedgerRef.id, ...defaultLedger }];
    await migrateLegacyUserDataToLedger(uid, newLedgerRef.id);
    await updateDoc(userDocRef, { lastLedgerId: newLedgerRef.id });
    lastLedgerId = newLedgerRef.id;
  }

  const targetId = state.ledgers.some((l) => l.id === lastLedgerId)
    ? lastLedgerId
    : state.ledgers[0].id;

  await loadLedgerData(targetId);
}

// ==========================================
// 6. 路由與版面控制
// ==========================================
function getCurrentRoute() {
  const hash = window.location.hash || "#/";
  const path = hash.startsWith("#") ? hash.slice(1) : hash;
  return PAGE_TITLES[path] ? path : "/";
}

function navigate(path) {
  window.location.hash = `#${path}`;
}

function closeMobileSidebar() {
  document.getElementById("sidebar").classList.remove("open");
  document.getElementById("sidebar-backdrop").classList.add("hidden");
}

function updateShellVisibility(isLoggedIn, route) {
  const sidebar = document.getElementById("sidebar");
  const mobileHeader = document.getElementById("mobile-header");
  const mainContent = document.getElementById("main-content");

  if (!isLoggedIn || route === "/login") {
    sidebar.classList.add("hidden");
    mobileHeader.classList.add("hidden");
    mainContent.classList.add("full-width");
  } else {
    sidebar.classList.remove("hidden");
    mobileHeader.classList.remove("hidden");
    mainContent.classList.remove("full-width");

    const name = state.settings.displayName || state.user?.email || "使用者";
    document.getElementById("user-name").textContent = name;
    document.getElementById("user-email").textContent = state.settings.email || "";
    document.getElementById("user-avatar").textContent = name.slice(0, 1).toUpperCase();
    document.getElementById("mobile-page-title").textContent = PAGE_TITLES[route] || "SmartNote";

    document.querySelectorAll(".nav-link").forEach((link) => {
      link.classList.toggle("active", link.dataset.route === route);
    });

    const ledgerSelect = document.getElementById("ledger-select");
    if (ledgerSelect) {
      ledgerSelect.replaceChildren(
        ...state.ledgers.map((l) => {
          const isShared = Array.isArray(l.memberEmails) && l.memberEmails.length > 1;
          return el("option", { value: l.id, selected: l.id === state.currentLedgerId },
            `${l.name || "未命名帳本"}${isShared ? ` (共享 ${l.memberEmails.length} 人)` : ""}`
          );
        })
      );
    }
  }
}

function renderApp() {
  if (!state.authReady) return;

  const loadingView = document.getElementById("loading-view");
  const pageRoot = document.getElementById("page-root");
  loadingView.classList.add("hidden");
  pageRoot.classList.remove("hidden");

  let route = getCurrentRoute();
  if (!state.user && route !== "/login") {
    route = "/login";
    navigate("/login");
    return;
  }
  if (state.user && route === "/login") {
    route = "/";
    navigate("/");
    return;
  }

  updateShellVisibility(Boolean(state.user), route);
  closeMobileSidebar();

  let view;
  switch (route) {
    case "/login":
      view = renderLoginPage();
      break;
    case "/transactions":
      view = renderTransactionsPage();
      break;
    case "/accounts":
      view = renderAccountsPage();
      break;
    case "/portfolio":
      view = renderPortfolioPage();
      break;
    case "/settings":
      view = renderSettingsPage();
      break;
    case "/":
    default:
      view = renderDashboardPage();
      break;
  }

  if (state.cloudError && route !== "/login") {
    const banner = el("div", { className: "alert-banner", style: "margin-bottom: 16px;" }, state.cloudError);
    pageRoot.replaceChildren(banner, view);
  } else {
    pageRoot.replaceChildren(view);
  }
}

// ==========================================
// 7. 登入頁（F1）
// ==========================================
function renderLoginPage() {
  const emailInput = el("input", {
    type: "email",
    className: "form-control",
    placeholder: "name@example.com",
    required: true
  });
  const passwordInput = el("input", {
    type: "password",
    className: "form-control",
    placeholder: "請輸入密碼（至少 6 碼）",
    required: true
  });

  const handleGoogleLogin = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      showToast("登入成功", "success");
    } catch (err) {
      showToast(`Google 登入失敗：${err.message}`, "error");
    }
  };

  const handleEmailAuth = async (isSignUp) => {
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (!email || password.length < 6) {
      showToast("請輸入有效 Email 與至少 6 碼密碼", "error");
      return;
    }
    try {
      if (isSignUp) {
        await createUserWithEmailAndPassword(auth, email, password);
        showToast("註冊並登入成功", "success");
      } else {
        await signInWithEmailAndPassword(auth, email, password);
        showToast("登入成功", "success");
      }
    } catch (err) {
      showToast(`驗證失敗：${err.message}`, "error");
    }
  };

  return el("div", { className: "login-card" }, [
    el("div", { className: "login-title" }, "SmartNote 個人理財帳本"),
    el("p", { className: "login-desc" }, "極簡無廣告、資產配置與投資損益一手掌握"),
    el("div", { className: "privacy-box" }, [
      el("strong", {}, "隱私與資料隔離承諾"),
      el("ul", {}, [
        el("li", {}, "採 Firebase Authentication 登入驗證"),
        el("li", {}, "Cloud Firestore 安全規則嚴格限制僅本人 UID 可讀可寫"),
        el("li", {}, "絕無廣告、無追蹤腳本，不要求銀行或券商密碼")
      ])
    ]),
    el("button", {
      type: "button",
      className: "btn btn-primary btn-block",
      onClick: handleGoogleLogin
    }, "使用 Google 帳號一鍵登入"),
    el("div", { className: "divider" }, "或使用 Email 登入"),
    el("form", {
      onSubmit: (e) => {
        e.preventDefault();
        handleEmailAuth(false);
      }
    }, [
      el("div", { className: "form-group", style: "margin-bottom: 10px;" }, [
        el("label", {}, "電子郵件"),
        emailInput
      ]),
      el("div", { className: "form-group", style: "margin-bottom: 14px;" }, [
        el("label", {}, "密碼"),
        passwordInput
      ]),
      el("div", { style: "display: flex; gap: 10px;" }, [
        el("button", { type: "submit", className: "btn btn-outline", style: "flex: 1;" }, "Email 登入"),
        el("button", {
          type: "button",
          className: "btn btn-outline",
          style: "flex: 1;",
          onClick: () => handleEmailAuth(true)
        }, "註冊新帳號")
      ])
    ])
  ]);
}

// ==========================================
// 8. 首頁儀表板（F5）
// ==========================================
function renderDonutChart(cashAssets, stockAssets) {
  const total = Math.max(0, cashAssets) + Math.max(0, stockAssets);
  const cashVal = Math.max(0, cashAssets);
  const stockVal = Math.max(0, stockAssets);
  const cashPct = total > 0 ? Math.round((cashVal / total) * 100) : 0;
  const stockPct = total > 0 ? 100 - cashPct : 0;

  const r = 54;
  const c = 2 * Math.PI * r;
  const stockDash = total > 0 ? (stockVal / total) * c : 0;
  const cashDash = total > 0 ? (cashVal / total) * c : 0;

  const svg = svgEl("svg", { width: "148", height: "148", viewBox: "0 0 148 148" }, [
    svgEl("circle", {
      cx: "74",
      cy: "74",
      r: String(r),
      fill: "none",
      stroke: "#e2e8f0",
      "stroke-width": "22"
    }),
    total > 0
      ? svgEl("circle", {
          cx: "74",
          cy: "74",
          r: String(r),
          fill: "none",
          stroke: "#2563eb",
          "stroke-width": "22",
          "stroke-dasharray": `${cashDash} ${c}`,
          transform: "rotate(-90 74 74)"
        })
      : null,
    total > 0 && stockDash > 0
      ? svgEl("circle", {
          cx: "74",
          cy: "74",
          r: String(r),
          fill: "none",
          stroke: "#f59e0b",
          "stroke-width": "22",
          "stroke-dasharray": `${stockDash} ${c}`,
          "stroke-dashoffset": String(-cashDash),
          transform: "rotate(-90 74 74)"
        })
      : null,
    svgEl("text", {
      x: "74",
      y: "70",
      "text-anchor": "middle",
      "font-size": "12",
      fill: "#64748b"
    }, [document.createTextNode("總資產")]),
    svgEl("text", {
      x: "74",
      y: "89",
      "text-anchor": "middle",
      "font-size": "13",
      "font-weight": "700",
      fill: "#0f172a"
    }, [document.createTextNode(formatCurrency(total))])
  ]);

  const targetCash = Number(state.settings.targetAllocation?.cash ?? 40);
  const targetStock = Number(state.settings.targetAllocation?.stock ?? 60);
  const diffStock = stockPct - targetStock;

  let reminderText = "尚未建立正資產資料，新增帳戶或持股後將自動計算配置比例。";
  let isOk = true;
  if (total > 0) {
    if (Math.abs(diffStock) <= 3) {
      reminderText = `目前配置（現金 ${cashPct}% / 股票 ${stockPct}%）貼近目標（${targetCash}% / ${targetStock}%）。`;
    } else if (diffStock > 0) {
      reminderText = `股票佔比偏高 +${diffStock}%（目標 ${targetStock}%，實際 ${stockPct}%），可留意保留現金水位。`;
      isOk = false;
    } else {
      reminderText = `現金佔比偏高 +${Math.abs(diffStock)}%（目標 ${targetCash}%，實際 ${cashPct}%），可評估逢低投入股票。`;
      isOk = false;
    }
  }

  return el("div", {}, [
    el("div", { className: "donut-wrap" }, [
      svg,
      el("div", { className: "donut-legend" }, [
        el("div", { className: "legend-item" }, [
          el("div", { className: "legend-left" }, [
            el("span", { className: "legend-dot", style: "background: #2563eb;" }),
            el("span", {}, `現金與存款 (${cashPct}%)`)
          ]),
          el("strong", {}, formatCurrency(cashAssets))
        ]),
        el("div", { className: "legend-item" }, [
          el("div", { className: "legend-left" }, [
            el("span", { className: "legend-dot", style: "background: #f59e0b;" }),
            el("span", {}, `股票與 ETF (${stockPct}%)`)
          ]),
          el("strong", {}, formatCurrency(stockAssets))
        ]),
        el("div", { className: "legend-item text-muted" }, [
          el("span", {}, "目標比例"),
          el("span", {}, `現金 ${targetCash}% / 股票 ${targetStock}%`)
        ])
      ])
    ]),
    el("div", { className: `alert-banner ${isOk ? "ok" : ""}` }, reminderText)
  ]);
}

function renderDashboardPage() {
  const currentMonth = getTodayStr().slice(0, 7);
  const expenseMonth = state.ui.dashboardExpenseMonth || currentMonth;
  const metrics = computeDashboardMetrics(
    state.accounts,
    state.transactions,
    state.trades,
    state.holdings,
    currentMonth,
    expenseMonth
  );
  const accNameMap = Object.fromEntries(state.accounts.map((a) => [a.id, a.name]));

  const isEmptyAll =
    state.accounts.length === 0 &&
    state.transactions.length === 0 &&
    state.trades.length === 0;

  return el("div", {}, [
    el("div", { className: "page-header" }, [
      el("div", {}, [
        el("h1", { className: "page-title" }, "首頁儀表板"),
        el("p", { className: "page-subtitle" }, `統計月份：${currentMonth}（所有金額以新台幣整數計算）`)
      ]),
      el("a", { href: "#/transactions", className: "btn btn-primary btn-sm" }, "＋ 快速記帳")
    ]),

    isEmptyAll
      ? el("div", { className: "card" }, [
          el("h3", { className: "card-title" }, "歡迎使用 SmartNote！三步驟開始管理財務"),
          el("div", { className: "onboarding-steps" }, [
            el("div", { className: "step-box" }, [
              el("strong", {}, "1. 建立第一個帳戶"),
              el("p", { className: "text-muted", style: "margin: 4px 0 8px; font-size: 13px;" }, "新增現金錢包、銀行活存或信用卡帳戶。"),
              el("a", { href: "#/accounts" }, "前往帳戶管理 →")
            ]),
            el("div", { className: "step-box" }, [
              el("strong", {}, "2. 記下第一筆收支"),
              el("p", { className: "text-muted", style: "margin: 4px 0 8px; font-size: 13px;" }, "登錄日常支出、收入或帳戶間轉帳。"),
              el("a", { href: "#/transactions" }, "前往收支記帳 →")
            ]),
            el("div", { className: "step-box" }, [
              el("strong", {}, "3. 登錄投資持股"),
              el("p", { className: "text-muted", style: "margin: 4px 0 8px; font-size: 13px;" }, "輸入股票買賣與最新市價，即時計算損益。"),
              el("a", { href: "#/portfolio" }, "前往投資管理 →")
            ])
          ])
        ])
      : null,

    // 四張核心摘要卡
    el("div", { className: "kpi-grid" }, [
      el("div", { className: "kpi-card" }, [
        el("div", { className: "kpi-label" }, "總資產"),
        el("div", { className: "kpi-value" }, formatCurrency(metrics.totalAssets)),
        el("div", { className: "kpi-sub" }, [
          el("span", {}, `存款 ${formatCurrency(metrics.cashAssets)}`),
          el("span", {}, `股票 ${formatCurrency(metrics.stockAssets)}`)
        ])
      ]),
      el("div", { className: "kpi-card" }, [
        el("div", { className: "kpi-label" }, "總負債"),
        el("div", { className: `kpi-value ${metrics.totalLiabilities > 0 ? "text-down" : ""}` }, formatCurrency(metrics.totalLiabilities)),
        el("div", { className: "kpi-sub" }, "信用卡等負債餘額合計")
      ]),
      el("div", { className: "kpi-card" }, [
        el("div", { className: "kpi-label" }, "淨資產"),
        el("div", { className: `kpi-value ${getPnlClass(metrics.netWorth)}` }, formatCurrency(metrics.netWorth)),
        el("div", { className: "kpi-sub" }, "總資產 − 總負債")
      ]),
      el("div", { className: "kpi-card" }, [
        el("div", { className: "kpi-label" }, "本月收支結餘"),
        el("div", { className: `kpi-value ${getPnlClass(metrics.monthBalance)}` }, formatCurrency(metrics.monthBalance, { showSign: true })),
        el("div", { className: "kpi-sub" }, [
          el("span", { className: "text-up" }, `收 ${formatCurrency(metrics.monthIncome)}`),
          el("span", { className: "text-down" }, `支 ${formatCurrency(metrics.monthExpense)}`)
        ])
      ])
    ]),

    // 兩張視覺化圖表
    el("div", { className: "dashboard-charts-grid" }, [
      el("div", { className: "card" }, [
        el("div", { className: "card-header" }, [
          el("h2", { className: "card-title" }, "資產配置圓環圖"),
          el("a", { href: "#/settings", className: "text-muted", style: "font-size: 12px;" }, "調整目標比例")
        ]),
        renderDonutChart(metrics.cashAssets, metrics.stockAssets)
      ]),
      el("div", { className: "card" }, [
        el("div", { className: "card-header" }, [
          el("h2", { className: "card-title" }, "支出分類圖"),
          el("div", { style: "display: flex; align-items: center; gap: 8px;" }, [
            el("input", {
              type: "month",
              className: "form-control month-picker-sm",
              value: expenseMonth,
              onChange: (e) => {
                if (e.target.value) {
                  state.ui.dashboardExpenseMonth = e.target.value;
                  renderApp();
                }
              }
            }),
            el("span", { className: "text-muted", style: "font-size: 12px;" }, `合計 ${formatCurrency(metrics.selectedMonthExpense)}`)
          ])
        ]),
        metrics.expenseCategories.length === 0
          ? el("div", { className: "empty-state" }, `${expenseMonth} 尚無支出紀錄`)
          : el("div", { className: "bar-list" }, metrics.expenseCategories.map((item) =>
              el("div", { className: "bar-row" }, [
                el("div", { className: "bar-meta" }, [
                  el("span", {}, item.category),
                  el("span", {}, `${formatCurrency(item.amount)} (${item.pct.toFixed(1)}%)`)
                ]),
                el("div", { className: "bar-track" }, [
                  el("div", { className: "bar-fill", style: `width: ${Math.min(100, item.pct).toFixed(1)}%;` })
                ])
              ])
            ))
      ])
    ]),

    // 最近 5 筆交易
    el("div", { className: "card" }, [
      el("div", { className: "card-header" }, [
        el("h2", { className: "card-title" }, "最近 5 筆交易紀錄"),
        el("a", { href: "#/transactions", className: "text-muted", style: "font-size: 13px;" }, "查看全部明細 →")
      ]),
      metrics.recentTransactions.length === 0
        ? el("div", { className: "empty-state" }, "目前尚無任何收支或轉帳紀錄")
        : renderTransactionTable(metrics.recentTransactions, accNameMap, { readonly: true })
    ])
  ]);
}

// ==========================================
// 9. 帳戶管理頁（F2）
// ==========================================
function renderAccountsPage() {
  const { assetAccounts, debtAccounts, assetSubtotal, debtSubtotal } = computeAccountBalances(
    state.accounts,
    state.transactions
  );

  const nameInput = el("input", { type: "text", className: "form-control", placeholder: "例如：國泰世華活存", required: true });
  const typeSelect = el("select", { className: "form-control" }, Object.entries(ACCOUNT_TYPES).map(([k, v]) =>
    el("option", { value: k }, v.label)
  ));
  const openingField = createCurrencyAmountField({
    defaultCurrency: "TWD",
    defaultOriginalAmount: "0",
    allowNegative: true,
    placeholder: "負債請輸入負數（例：-10000）"
  });

  const submitBtn = el("button", { type: "submit", className: "btn btn-primary" }, "新增帳戶");

  const handleAddAccount = async (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    const type = typeSelect.value;
    const { currency, originalAmount, exchangeRate, twdAmount } = openingField.getValues();
    if (!name) {
      showToast("請輸入帳戶名稱", "error");
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "儲存中...";
    try {
      const payload = {
        name,
        type,
        openingBalance: twdAmount,
        currency,
        originalOpeningBalance: originalAmount,
        exchangeRate,
        createdAt: new Date().toISOString()
      };
      const { id, synced } = await cloudAdd("accounts", payload);
      state.accounts.push({ id, ...payload });
      saveLocalCache(state.user.uid);
      showToast(synced ? "已新增帳戶" : "已暫存於本機（雲端權限不足）", synced ? "success" : "info");
      renderApp();
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "新增帳戶";
    }
  };

  const openEditAccountModal = (acc) => {
    const editName = el("input", { type: "text", className: "form-control", value: acc.name, required: true });
    const editType = el("select", { className: "form-control" }, Object.entries(ACCOUNT_TYPES).map(([k, v]) =>
      el("option", { value: k, selected: acc.type === k }, v.label)
    ));
    const editOpeningField = createCurrencyAmountField({
      defaultCurrency: acc.currency || "TWD",
      defaultOriginalAmount: acc.originalOpeningBalance ?? acc.openingBalance ?? 0,
      defaultRate: acc.exchangeRate || 1,
      allowNegative: true,
      placeholder: "負債請填負數"
    });

    const form = el("form", {
      onSubmit: async (e) => {
        e.preventDefault();
        const { currency, originalAmount, exchangeRate, twdAmount } = editOpeningField.getValues();
        const updated = {
          name: editName.value.trim(),
          type: editType.value,
          openingBalance: twdAmount,
          currency,
          originalOpeningBalance: originalAmount,
          exchangeRate
        };
        if (!updated.name) return;
        const { synced } = await cloudUpdate("accounts", acc.id, updated);
        Object.assign(acc, updated);
        saveLocalCache(state.user.uid);
        closeModal();
        showToast(synced ? "帳戶已更新" : "已更新本機暫存", synced ? "success" : "info");
        renderApp();
      }
    }, [
      el("div", { className: "form-group", style: "margin-bottom: 10px;" }, [el("label", {}, "帳戶名稱"), editName]),
      el("div", { className: "form-group", style: "margin-bottom: 10px;" }, [el("label", {}, "帳戶類型"), editType]),
      el("div", { className: "form-group", style: "margin-bottom: 16px;" }, [el("label", {}, "期初餘額（負債請填負數）"), editOpeningField.container]),
      el("div", { style: "display: flex; gap: 10px; justify-content: flex-end;" }, [
        el("button", { type: "button", className: "btn btn-outline", onClick: closeModal }, "取消"),
        el("button", { type: "submit", className: "btn btn-primary" }, "儲存變更")
      ])
    ]);

    openModal("編輯帳戶", form);
  };

  const handleDeleteAccount = async (acc) => {
    const usedCount = state.transactions.filter(
      (t) => t.accountId === acc.id || t.toAccountId === acc.id
    ).length;

    if (usedCount > 0) {
      showToast(`「${acc.name}」尚有 ${usedCount} 筆交易紀錄，請先處理相關交易再刪除`, "error");
      return;
    }

    const { synced } = await cloudDelete("accounts", acc.id);
    state.accounts = state.accounts.filter((a) => a.id !== acc.id);
    saveLocalCache(state.user.uid);
    showToast(synced ? "帳戶已刪除" : "已從本機暫存刪除", synced ? "success" : "info");
    renderApp();
  };

  const renderGroupCard = (title, list, subtotal, isDebt) =>
    el("div", { className: "card" }, [
      el("div", { className: "card-header" }, [
        el("h2", { className: "card-title" }, title),
        el("strong", { className: isDebt && subtotal < 0 ? "text-down" : "" }, `小計 ${formatCurrency(subtotal)}`)
      ]),
      list.length === 0
        ? el("div", { className: "empty-state" }, "尚無此類別帳戶")
        : el("div", {}, list.map((acc) =>
            el("div", { className: "account-row" }, [
              el("div", {}, [
                el("div", { style: "font-weight: 600;" }, acc.name),
                el("div", { className: "text-muted", style: "font-size: 12px;" },
                  `${ACCOUNT_TYPES[acc.type]?.label || acc.type} · 期初 ${formatCurrency(acc.openingBalance)}${acc.currency && acc.currency !== "TWD" ? ` (${acc.currency} ${acc.originalOpeningBalance ?? ""})` : ""}`
                )
              ]),
              el("div", { className: "account-actions" }, [
                el("strong", { className: getPnlClass(acc.balance) }, formatCurrency(acc.balance)),
                el("button", { type: "button", className: "btn btn-outline btn-sm", onClick: () => openEditAccountModal(acc) }, "編輯"),
                el("button", { type: "button", className: "btn btn-danger btn-sm", onClick: () => handleDeleteAccount(acc) }, "刪除")
              ])
            ])
          ))
    ]);

  return el("div", {}, [
    el("div", { className: "page-header" }, [
      el("div", {}, [
        el("h1", { className: "page-title" }, "帳戶管理"),
        el("p", { className: "page-subtitle" }, "餘額公式：期初餘額 ＋ 收入 − 支出 ＋ 轉入 − 轉出（信用卡／負債請以負數輸入）")
      ])
    ]),
    el("div", { className: "card" }, [
      el("h2", { className: "card-title", style: "margin-bottom: 12px;" }, "新增帳戶"),
      el("form", { className: "form-grid", onSubmit: handleAddAccount }, [
        el("div", { className: "form-group" }, [el("label", {}, "帳戶名稱"), nameInput]),
        el("div", { className: "form-group" }, [el("label", {}, "帳戶類型"), typeSelect]),
        el("div", { className: "form-group" }, [el("label", {}, "期初餘額（折合台幣）"), openingField.container]),
        submitBtn
      ])
    ]),
    el("div", { className: "accounts-grid" }, [
      renderGroupCard("資產類帳戶", assetAccounts, assetSubtotal, false),
      renderGroupCard("負債類帳戶", debtAccounts, debtSubtotal, true)
    ])
  ]);
}

// ==========================================
// 10. 收支記帳頁（F3）
// ==========================================
function renderTransactionTable(list, accNameMap, { readonly = false, onEdit, onDelete } = {}) {
  return el("div", { className: "table-wrap" }, [
    el("table", {}, [
      el("thead", {}, [
        el("tr", {}, [
          el("th", {}, "日期"),
          el("th", {}, "類型"),
          el("th", {}, "分類／說明"),
          el("th", {}, "帳戶"),
          el("th", { className: "num" }, "金額"),
          el("th", {}, "備註"),
          readonly ? null : el("th", {}, "操作")
        ])
      ]),
      el("tbody", {}, list.map((tx) => {
        const typeLabel = tx.type === "income" ? "收入" : tx.type === "expense" ? "支出" : "轉帳";
        const badgeClass = tx.type === "income" ? "badge-up" : tx.type === "expense" ? "badge-down" : "badge-primary";
        const accDisplay = tx.type === "transfer"
          ? `${accNameMap[tx.accountId] || "未知"} → ${accNameMap[tx.toAccountId] || "未知"}`
          : (accNameMap[tx.accountId] || "未知帳戶");
        const amtText = tx.type === "income"
          ? formatCurrency(tx.amount, { showSign: true })
          : tx.type === "expense"
            ? formatCurrency(-tx.amount)
            : formatCurrency(tx.amount);
        const amtClass = tx.type === "income" ? "text-up" : tx.type === "expense" ? "text-down" : "";

        return el("tr", {}, [
          el("td", {}, tx.date || ""),
          el("td", {}, el("span", { className: `badge ${badgeClass}` }, typeLabel)),
          el("td", {}, tx.type === "transfer" ? "帳戶轉帳" : (tx.category || "其他")),
          el("td", {}, accDisplay),
          el("td", { className: `num ${amtClass}` }, [
            el("strong", {}, amtText),
            tx.currency && tx.currency !== "TWD"
              ? el("div", { className: "text-muted", style: "font-size: 11px;" }, `${tx.currency} ${tx.originalAmount ?? ""}`)
              : null
          ]),
          el("td", { className: "text-muted" }, tx.note || "—"),
          readonly
            ? null
            : el("td", {}, [
                el("div", { style: "display: flex; gap: 6px;" }, [
                  el("button", { type: "button", className: "btn btn-outline btn-sm", onClick: () => onEdit(tx) }, "編輯"),
                  el("button", { type: "button", className: "btn btn-danger btn-sm", onClick: () => onDelete(tx) }, "刪除")
                ])
              ])
        ]);
      }))
    ])
  ]);
}

function renderTransactionsPage() {
  const accNameMap = Object.fromEntries(state.accounts.map((a) => [a.id, a.name]));
  const type = state.ui.txFormType;
  const categories = type === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  let selectedCategory = categories[0];
  const amountField = createCurrencyAmountField({
    defaultCurrency: "TWD",
    allowNegative: false,
    placeholder: "金額"
  });
  const dateInput = el("input", { type: "date", className: "form-control", value: getTodayStr(), required: true });
  const noteInput = el("input", { type: "text", className: "form-control", placeholder: "選填備註" });

  const accountSelect = el("select", { className: "form-control", required: true },
    state.accounts.map((a) => el("option", { value: a.id }, `${a.name} (${ACCOUNT_TYPES[a.type]?.label || ""})`))
  );
  const toAccountSelect = el("select", { className: "form-control", required: true },
    state.accounts.map((a, idx) => el("option", { value: a.id, selected: idx === 1 }, `${a.name} (${ACCOUNT_TYPES[a.type]?.label || ""})`))
  );

  const chipContainer = el("div", { className: "chip-group" });
  const renderChips = () => {
    chipContainer.replaceChildren(
      ...categories.map((cat) =>
        el("button", {
          type: "button",
          className: `chip-btn ${selectedCategory === cat ? "active" : ""}`,
          onClick: () => {
            selectedCategory = cat;
            renderChips();
          }
        }, cat)
      )
    );
  };
  if (type !== "transfer") renderChips();

  const handleCreateTx = async (e) => {
    e.preventDefault();
    if (state.accounts.length === 0) {
      showToast("請先至「帳戶管理」建立至少一個帳戶", "error");
      return;
    }
    const { currency, originalAmount, exchangeRate, twdAmount } = amountField.getValues();
    if (twdAmount <= 0) {
      showToast("折合台幣金額必須為正整數", "error");
      return;
    }
    if (type === "transfer" && accountSelect.value === toAccountSelect.value) {
      showToast("轉出與轉入帳戶不可相同", "error");
      return;
    }

    const payload = {
      type,
      amount: twdAmount,
      currency,
      originalAmount,
      exchangeRate,
      category: type === "transfer" ? "轉帳" : selectedCategory,
      accountId: accountSelect.value,
      toAccountId: type === "transfer" ? toAccountSelect.value : null,
      date: dateInput.value || getTodayStr(),
      note: noteInput.value.trim(),
      createdAt: new Date().toISOString()
    };

    const { id, synced } = await cloudAdd("transactions", payload);
    state.transactions.push({ id, ...payload });
    saveLocalCache(state.user.uid);
    showToast(synced ? "記帳成功" : "已暫存於本機（雲端權限不足）", synced ? "success" : "info");
    renderApp();
  };

  const openEditTxModal = (tx) => {
    const eType = el("select", { className: "form-control" }, [
      el("option", { value: "expense", selected: tx.type === "expense" }, "支出"),
      el("option", { value: "income", selected: tx.type === "income" }, "收入"),
      el("option", { value: "transfer", selected: tx.type === "transfer" }, "轉帳")
    ]);
    const eAmountField = createCurrencyAmountField({
      defaultCurrency: tx.currency || "TWD",
      defaultOriginalAmount: tx.originalAmount ?? tx.amount,
      defaultRate: tx.exchangeRate || 1,
      allowNegative: false,
      placeholder: "金額"
    });
    const eCategory = el("input", { type: "text", className: "form-control", value: tx.category || "" });
    const eAccount = el("select", { className: "form-control" },
      state.accounts.map((a) => el("option", { value: a.id, selected: a.id === tx.accountId }, a.name))
    );
    const eToAccount = el("select", { className: "form-control" },
      state.accounts.map((a) => el("option", { value: a.id, selected: a.id === tx.toAccountId }, a.name))
    );
    const eDate = el("input", { type: "date", className: "form-control", value: tx.date || getTodayStr(), required: true });
    const eNote = el("input", { type: "text", className: "form-control", value: tx.note || "" });

    const form = el("form", {
      onSubmit: async (ev) => {
        ev.preventDefault();
        const { currency, originalAmount, exchangeRate, twdAmount } = eAmountField.getValues();
        if (twdAmount <= 0) {
          showToast("折合台幣金額必須為正整數", "error");
          return;
        }
        const tVal = eType.value;
        if (tVal === "transfer" && eAccount.value === eToAccount.value) {
          showToast("轉出與轉入帳戶不可相同", "error");
          return;
        }
        const updated = {
          type: tVal,
          amount: twdAmount,
          currency,
          originalAmount,
          exchangeRate,
          category: tVal === "transfer" ? "轉帳" : (eCategory.value.trim() || "其他"),
          accountId: eAccount.value,
          toAccountId: tVal === "transfer" ? eToAccount.value : null,
          date: eDate.value,
          note: eNote.value.trim()
        };
        const { synced } = await cloudUpdate("transactions", tx.id, updated);
        Object.assign(tx, updated);
        saveLocalCache(state.user.uid);
        closeModal();
        showToast(synced ? "交易已更新" : "已更新本機暫存", synced ? "success" : "info");
        renderApp();
      }
    }, [
      el("div", { className: "form-group", style: "margin-bottom: 8px;" }, [el("label", {}, "類型"), eType]),
      el("div", { className: "form-group", style: "margin-bottom: 8px;" }, [el("label", {}, "金額（可選外幣，自動折算台幣）"), eAmountField.container]),
      el("div", { className: "form-group", style: "margin-bottom: 8px;" }, [el("label", {}, "分類"), eCategory]),
      el("div", { className: "form-group", style: "margin-bottom: 8px;" }, [el("label", {}, "帳戶／轉出帳戶"), eAccount]),
      el("div", { className: "form-group", style: "margin-bottom: 8px;" }, [el("label", {}, "轉入帳戶（僅轉帳使用）"), eToAccount]),
      el("div", { className: "form-group", style: "margin-bottom: 8px;" }, [el("label", {}, "日期"), eDate]),
      el("div", { className: "form-group", style: "margin-bottom: 14px;" }, [el("label", {}, "備註"), eNote]),
      el("div", { style: "display: flex; gap: 10px; justify-content: flex-end;" }, [
        el("button", { type: "button", className: "btn btn-outline", onClick: closeModal }, "取消"),
        el("button", { type: "submit", className: "btn btn-primary" }, "儲存")
      ])
    ]);

    openModal("編輯交易紀錄", form);
  };

  const handleDeleteTx = async (tx) => {
    const { synced } = await cloudDelete("transactions", tx.id);
    state.transactions = state.transactions.filter((t) => t.id !== tx.id);
    saveLocalCache(state.user.uid);
    showToast(synced ? "交易已刪除" : "已從本機暫存刪除", synced ? "success" : "info");
    renderApp();
  };

  const shiftMonth = (delta) => {
    const [y, m] = state.ui.txMonth.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    state.ui.txMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    renderApp();
  };

  const filteredTx = state.transactions
    .filter((tx) => {
      if ((tx.date || "").slice(0, 7) !== state.ui.txMonth) return false;
      if (state.ui.txFilterType !== "all" && tx.type !== state.ui.txFilterType) return false;
      if (state.ui.txFilterCategory !== "all" && tx.category !== state.ui.txFilterCategory) return false;
      if (
        state.ui.txFilterAccount !== "all" &&
        tx.accountId !== state.ui.txFilterAccount &&
        tx.toAccountId !== state.ui.txFilterAccount
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      const d = (b.date || "").localeCompare(a.date || "");
      if (d !== 0) return d;
      return (b.createdAt || "").localeCompare(a.createdAt || "");
    });

  const allCategories = [...new Set([...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES])];

  return el("div", {}, [
    el("div", { className: "page-header" }, [
      el("div", {}, [
        el("h1", { className: "page-title" }, "收支記帳"),
        el("p", { className: "page-subtitle" }, "三步驟快速登錄支出、收入與帳戶間轉帳")
      ])
    ]),

    // 快速新增表單
    el("div", { className: "card" }, [
      el("div", { className: "segmented-control" }, [
        el("button", {
          type: "button",
          className: `seg-btn ${type === "expense" ? "active" : ""}`,
          onClick: () => { state.ui.txFormType = "expense"; renderApp(); }
        }, "支出"),
        el("button", {
          type: "button",
          className: `seg-btn ${type === "income" ? "active" : ""}`,
          onClick: () => { state.ui.txFormType = "income"; renderApp(); }
        }, "收入"),
        el("button", {
          type: "button",
          className: `seg-btn ${type === "transfer" ? "active" : ""}`,
          onClick: () => { state.ui.txFormType = "transfer"; renderApp(); }
        }, "轉帳")
      ]),

      state.accounts.length === 0
        ? el("div", { className: "alert-banner" }, [
            "您尚未建立任何帳戶，請先至 ",
            el("a", { href: "#/accounts" }, "帳戶管理"),
            " 新增帳戶後再記帳。"
          ])
        : el("form", { onSubmit: handleCreateTx }, [
            el("div", { className: "form-grid" }, [
              el("div", { className: "form-group" }, [el("label", {}, "金額（可選外幣，自動折算台幣）"), amountField.container]),
              el("div", { className: "form-group" }, [
                el("label", {}, type === "transfer" ? "轉出帳戶" : "所屬帳戶"),
                accountSelect
              ]),
              type === "transfer"
                ? el("div", { className: "form-group" }, [el("label", {}, "轉入帳戶"), toAccountSelect])
                : null,
              el("div", { className: "form-group" }, [el("label", {}, "日期"), dateInput]),
              el("div", { className: "form-group" }, [el("label", {}, "備註（選填）"), noteInput]),
              el("button", { type: "submit", className: "btn btn-primary" }, "儲存紀錄")
            ]),
            type !== "transfer"
              ? el("div", { className: "form-group", style: "margin-top: 12px;" }, [
                  el("label", {}, "點選分類"),
                  chipContainer
                ])
              : null
          ])
    ]),

    // 明細與篩選
    el("div", { className: "card" }, [
      el("div", { className: "filter-bar" }, [
        el("div", { className: "month-switcher" }, [
          el("button", { type: "button", className: "btn btn-outline btn-sm", onClick: () => shiftMonth(-1) }, "◀"),
          el("span", { className: "month-label" }, state.ui.txMonth),
          el("button", { type: "button", className: "btn btn-outline btn-sm", onClick: () => shiftMonth(1) }, "▶")
        ]),
        el("div", { className: "filter-controls" }, [
          el("select", {
            className: "form-control",
            value: state.ui.txFilterType,
            onChange: (e) => { state.ui.txFilterType = e.target.value; renderApp(); }
          }, [
            el("option", { value: "all" }, "全部類型"),
            el("option", { value: "expense" }, "僅支出"),
            el("option", { value: "income" }, "僅收入"),
            el("option", { value: "transfer" }, "僅轉帳")
          ]),
          el("select", {
            className: "form-control",
            value: state.ui.txFilterCategory,
            onChange: (e) => { state.ui.txFilterCategory = e.target.value; renderApp(); }
          }, [
            el("option", { value: "all" }, "全部分類"),
            ...allCategories.map((c) => el("option", { value: c }, c))
          ]),
          el("select", {
            className: "form-control",
            value: state.ui.txFilterAccount,
            onChange: (e) => { state.ui.txFilterAccount = e.target.value; renderApp(); }
          }, [
            el("option", { value: "all" }, "全部帳戶"),
            ...state.accounts.map((a) => el("option", { value: a.id }, a.name))
          ])
        ])
      ]),

      filteredTx.length === 0
        ? el("div", { className: "empty-state" }, "此月份與篩選條件下尚無交易紀錄")
        : renderTransactionTable(filteredTx, accNameMap, {
            onEdit: openEditTxModal,
            onDelete: handleDeleteTx
          })
    ])
  ]);
}

// ==========================================
// 11. 投資管理與損益頁（F4）
// ==========================================
function renderPortfolioPage() {
  const portfolio = computePortfolio(state.trades, state.holdings);

  const symbolInput = el("input", { type: "text", className: "form-control", placeholder: "例：0050", required: true });
  const nameInput = el("input", { type: "text", className: "form-control", placeholder: "例：元大台灣50", required: true });
  const sideSelect = el("select", { className: "form-control" }, [
    el("option", { value: "buy" }, "買進"),
    el("option", { value: "initial" }, "期初持股（原有庫存）"),
    el("option", { value: "sell" }, "賣出"),
    el("option", { value: "dividend" }, "現金股利")
  ]);
  const currencySelect = el("select", { className: "form-control" },
    Object.entries(CURRENCIES).map(([code, info]) =>
      el("option", { value: code }, info.label)
    )
  );
  const rateInput = el("input", {
    type: "number",
    step: "any",
    min: "0.0001",
    className: "form-control hidden",
    value: "1",
    placeholder: "對台幣匯率"
  });
  const rateGroup = el("div", { className: "form-group hidden" }, [el("label", {}, "對台幣匯率"), rateInput]);

  currencySelect.addEventListener("change", () => {
    const cur = currencySelect.value;
    const isTwd = cur === "TWD";
    rateGroup.classList.toggle("hidden", isTwd);
    rateInput.classList.toggle("hidden", isTwd);
    rateInput.value = String(CURRENCIES[cur]?.defaultRate ?? 1);
  });

  const qtyInput = el("input", { type: "number", min: "0.001", step: "any", className: "form-control", placeholder: "股數（股利可填1）", required: true });
  const priceLabel = el("label", {}, "單價／股利");
  const priceInput = el("input", { type: "number", min: "0", step: "any", className: "form-control", placeholder: "成交單價／股利金額", required: true });
  const feeInput = el("input", { type: "number", min: "0", step: "1", className: "form-control", value: "0", required: true });
  const dateInput = el("input", { type: "date", className: "form-control", value: getTodayStr(), required: true });

  sideSelect.addEventListener("change", () => {
    if (sideSelect.value === "initial") {
      priceLabel.textContent = "平均成本單價";
      priceInput.placeholder = "原先持有的平均成本";
      feeInput.value = "0";
    } else if (sideSelect.value === "dividend") {
      priceLabel.textContent = "股利金額";
      priceInput.placeholder = "股利金額";
    } else {
      priceLabel.textContent = "成交單價";
      priceInput.placeholder = "成交單價";
    }
  });

  const handleAddTrade = async (e) => {
    e.preventDefault();
    const symbol = symbolInput.value.trim().toUpperCase();
    const name = nameInput.value.trim() || symbol;
    const side = sideSelect.value;
    const currency = currencySelect.value;
    const exchangeRate = currency === "TWD" ? 1 : (Number(rateInput.value) || 1);
    const quantity = Number(qtyInput.value);
    const price = Number(priceInput.value);
    const fee = Math.round(Number(feeInput.value) || 0);
    const date = dateInput.value || getTodayStr();

    if (!symbol || quantity <= 0 || price < 0) {
      showToast("請確認標的代碼、股數與單價格式正確", "error");
      return;
    }

    const payload = {
      symbol,
      name,
      side,
      currency,
      exchangeRate,
      quantity,
      price,
      fee,
      date,
      createdAt: new Date().toISOString()
    };

    const { id, synced } = await cloudAdd("trades", payload);
    state.trades.push({ id, ...payload });
    saveLocalCache(state.user.uid);
    showToast(synced ? "已新增投資紀錄" : "已暫存於本機（雲端權限不足）", synced ? "success" : "info");
    renderApp();
  };

  const handleUpdateMarketPrice = async (pos, newPriceStr) => {
    const currentPrice = Number(newPriceStr);
    if (Number.isNaN(currentPrice) || currentPrice < 0) {
      showToast("市價須為大於等於 0 的數字", "error");
      return;
    }
    const payload = {
      symbol: pos.symbol,
      name: pos.name,
      currency: pos.currency || "TWD",
      exchangeRate: CURRENCIES[pos.currency]?.defaultRate || pos.exchangeRate || 1,
      currentPrice,
      updatedAt: new Date().toISOString()
    };
    try {
      await setDoc(doc(db, "ledgers", state.currentLedgerId, "holdings", pos.symbol), payload);
      state.cloudError = null;
      state.holdings[pos.symbol] = payload;
      saveLocalCache(state.user.uid);
      showToast(`已更新 ${pos.symbol} 最新市價為 ${currentPrice}`, "success");
      renderApp();
    } catch (err) {
      state.cloudError = formatCloudError(err);
      state.holdings[pos.symbol] = payload;
      saveLocalCache(state.user.uid);
      showToast(`已暫存 ${pos.symbol} 市價於本機（雲端權限不足）`, "info");
      renderApp();
    }
  };

  const handleDeleteTrade = async (trade) => {
    const { synced } = await cloudDelete("trades", trade.id);
    state.trades = state.trades.filter((t) => t.id !== trade.id);
    saveLocalCache(state.user.uid);
    showToast(synced ? "已刪除投資紀錄" : "已從本機暫存刪除", synced ? "success" : "info");
    renderApp();
  };

  const sortedTrades = [...state.trades].sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  return el("div", {}, [
    el("div", { className: "page-header" }, [
      el("div", {}, [
        el("h1", { className: "page-title" }, "投資紀錄與損益"),
        el("p", { className: "page-subtitle" }, "獨立計算股票／ETF 平均成本與未實現損益（台股紅漲綠跌標示）")
      ])
    ]),

    // 投資總覽 KPI
    el("div", { className: "kpi-grid" }, [
      el("div", { className: "kpi-card" }, [
        el("div", { className: "kpi-label" }, "目前總市值"),
        el("div", { className: "kpi-value" }, formatCurrency(portfolio.totalMarketValue)),
        el("div", { className: "kpi-sub" }, `剩餘持有成本 ${formatCurrency(portfolio.totalHoldingCost)}`)
      ]),
      el("div", { className: "kpi-card" }, [
        el("div", { className: "kpi-label" }, "未實現損益"),
        el("div", { className: `kpi-value ${getPnlClass(portfolio.totalUnrealizedPnL)}` },
          formatCurrency(portfolio.totalUnrealizedPnL, { showSign: true })
        ),
        el("div", { className: "kpi-sub" }, "目前市值 − 剩餘持有成本")
      ]),
      el("div", { className: "kpi-card" }, [
        el("div", { className: "kpi-label" }, "已實現損益＋股利"),
        el("div", { className: `kpi-value ${getPnlClass(portfolio.totalRealizedPnL + portfolio.totalDividends)}` },
          formatCurrency(portfolio.totalRealizedPnL + portfolio.totalDividends, { showSign: true })
        ),
        el("div", { className: "kpi-sub" }, `已實現 ${formatCurrency(portfolio.totalRealizedPnL)} · 股利 ${formatCurrency(portfolio.totalDividends)}`)
      ]),
      el("div", { className: "kpi-card" }, [
        el("div", { className: "kpi-label" }, "總報酬率"),
        el("div", { className: `kpi-value ${getPnlClass(portfolio.totalReturnPct)}` },
          `${portfolio.totalReturnPct > 0 ? "+" : ""}${portfolio.totalReturnPct.toFixed(2)}%`
        ),
        el("div", { className: "kpi-sub" }, "依目前剩餘持有成本為分母")
      ])
    ]),

    // 新增投資交易表單
    el("div", { className: "card" }, [
      el("h2", { className: "card-title", style: "margin-bottom: 12px;" }, "新增期初持股／買賣／現金股利紀錄"),
      el("form", { className: "form-grid", onSubmit: handleAddTrade }, [
        el("div", { className: "form-group" }, [el("label", {}, "標的代碼"), symbolInput]),
        el("div", { className: "form-group" }, [el("label", {}, "標的名稱"), nameInput]),
        el("div", { className: "form-group" }, [el("label", {}, "交易別"), sideSelect]),
        el("div", { className: "form-group" }, [el("label", {}, "幣別"), currencySelect]),
        rateGroup,
        el("div", { className: "form-group" }, [el("label", {}, "股數"), qtyInput]),
        el("div", { className: "form-group" }, [priceLabel, priceInput]),
        el("div", { className: "form-group" }, [el("label", {}, "手續費／稅（台幣元）"), feeInput]),
        el("div", { className: "form-group" }, [el("label", {}, "交易日期"), dateInput]),
        el("button", { type: "submit", className: "btn btn-primary" }, "新增紀錄")
      ])
    ]),

    // 持股列表與最新市價更新
    el("div", { className: "card" }, [
      el("div", { className: "card-header" }, [
        el("h2", { className: "card-title" }, "目前持股總覽（手動更新最新市價）")
      ]),
      portfolio.openPositions.length === 0
        ? el("div", { className: "empty-state" }, "目前無持有股數大於 0 的標的")
        : el("div", { className: "table-wrap" }, [
            el("table", {}, [
              el("thead", {}, [
                el("tr", {}, [
                  el("th", {}, "標的"),
                  el("th", { className: "num" }, "持有股數"),
                  el("th", { className: "num" }, "平均買進成本"),
                  el("th", { className: "num" }, "最新市價（可編輯）"),
                  el("th", { className: "num" }, "目前市值"),
                  el("th", { className: "num" }, "未實現損益"),
                  el("th", { className: "num" }, "總報酬率")
                ])
              ]),
              el("tbody", {}, portfolio.openPositions.map((pos) => {
                const priceBox = el("input", {
                  type: "number",
                  min: "0",
                  step: "any",
                  className: "inline-price-input",
                  value: String(pos.currentPrice)
                });
                return el("tr", {}, [
                  el("td", {}, [
                    el("strong", {}, pos.symbol),
                    pos.currency && pos.currency !== "TWD"
                      ? el("span", { className: "badge", style: "margin-left: 6px;" }, pos.currency)
                      : null,
                    el("div", { className: "text-muted", style: "font-size: 12px;" }, pos.name)
                  ]),
                  el("td", { className: "num" }, formatNumber(pos.qty)),
                  el("td", { className: "num" }, pos.avgCost.toFixed(2)),
                  el("td", { className: "num" }, [
                    el("div", { style: "display: inline-flex; gap: 6px; align-items: center;" }, [
                      priceBox,
                      el("button", {
                        type: "button",
                        className: "btn btn-outline btn-sm",
                        onClick: () => handleUpdateMarketPrice(pos, priceBox.value)
                      }, "更新")
                    ])
                  ]),
                  el("td", { className: "num" }, formatCurrency(pos.marketValue)),
                  el("td", { className: `num ${getPnlClass(pos.unrealizedPnL)}` },
                    el("strong", {}, formatCurrency(pos.unrealizedPnL, { showSign: true }))
                  ),
                  el("td", { className: `num ${getPnlClass(pos.returnPct)}` },
                    el("strong", {}, `${pos.returnPct > 0 ? "+" : ""}${pos.returnPct.toFixed(2)}%`)
                  )
                ]);
              }))
            ])
          ]),
      el("div", { className: "formula-box" }, [
        el("strong", {}, "計算公式說明（系統自動演算，不可手動竄改）："),
        el("div", {}, "• 持有股數 ＝ 買進總股數 − 賣出總股數；平均買進成本 ＝ 剩餘持有總成本 ÷ 持有股數"),
        el("div", {}, "• 目前市值 ＝ 持有股數 × 手動輸入最新市價；未實現損益 ＝ 目前市值 − 剩餘持有總成本"),
        el("div", {}, "• 總報酬率 ＝（未實現損益 ＋ 已實現損益 ＋ 累計現金股利）÷ 目前剩餘持有總成本 × 100%")
      ])
    ]),

    // 歷史投資明細
    el("div", { className: "card" }, [
      el("div", { className: "card-header" }, [
        el("h2", { className: "card-title" }, "投資交易明細")
      ]),
      sortedTrades.length === 0
        ? el("div", { className: "empty-state" }, "尚無投資交易紀錄")
        : el("div", { className: "table-wrap" }, [
            el("table", {}, [
              el("thead", {}, [
                el("tr", {}, [
                  el("th", {}, "日期"),
                  el("th", {}, "標的"),
                  el("th", {}, "交易別"),
                  el("th", { className: "num" }, "股數"),
                  el("th", { className: "num" }, "單價"),
                  el("th", { className: "num" }, "手續費"),
                  el("th", {}, "操作")
                ])
              ]),
              el("tbody", {}, sortedTrades.map((t) => {
                const sideText =
                  t.side === "buy" ? "買進" :
                  t.side === "initial" ? "期初持股" :
                  t.side === "sell" ? "賣出" : "現金股利";
                const curPrefix = t.currency && t.currency !== "TWD" ? `${t.currency} ` : "";
                return el("tr", {}, [
                  el("td", {}, t.date || ""),
                  el("td", {}, `${t.symbol} ${t.name || ""}`),
                  el("td", {}, el("span", { className: "badge" }, sideText)),
                  el("td", { className: "num" }, String(t.quantity)),
                  el("td", { className: "num" }, `${curPrefix}${t.price}`),
                  el("td", { className: "num" }, formatCurrency(t.fee)),
                  el("td", {}, el("button", {
                    type: "button",
                    className: "btn btn-danger btn-sm",
                    onClick: () => handleDeleteTrade(t)
                  }, "刪除"))
                ]);
              }))
            ])
          ])
    ])
  ]);
}

// ==========================================
// 12. 系統設定頁（N6 備份匯出與目標配置）
// ==========================================
function renderSettingsPage() {
  const currentLedger = getCurrentLedger();
  const isOwner = currentLedger && currentLedger.ownerUid === state.user?.uid;
  const memberEmails = Array.isArray(currentLedger?.memberEmails) ? currentLedger.memberEmails : [];

  const memberInput = el("input", {
    type: "email",
    className: "form-control",
    placeholder: "輸入成員 Gmail（例：partner@gmail.com）",
    required: true
  });

  const handleAddMember = async (e) => {
    e.preventDefault();
    if (!currentLedger || !isOwner) return;
    const email = memberInput.value.trim().toLowerCase();
    if (!email || !email.includes("@")) {
      showToast("請輸入有效的 Gmail 電子郵件", "error");
      return;
    }
    if (memberEmails.includes(email)) {
      showToast("此成員已在帳本名單中", "info");
      return;
    }
    const updatedEmails = [...memberEmails, email];
    try {
      await updateDoc(doc(db, "ledgers", currentLedger.id), { memberEmails: updatedEmails });
      currentLedger.memberEmails = updatedEmails;
      saveLocalCache(state.user.uid);
      showToast(`已將 ${email} 加入共享成員`, "success");
      renderApp();
    } catch (err) {
      showToast(`新增成員失敗：${err.message}`, "error");
    }
  };

  const handleRemoveMember = async (emailToRemove) => {
    if (!currentLedger || !isOwner) return;
    if (emailToRemove === currentLedger.ownerEmail) {
      showToast("無法移除帳本建立者", "error");
      return;
    }
    const updatedEmails = memberEmails.filter((m) => m !== emailToRemove);
    try {
      await updateDoc(doc(db, "ledgers", currentLedger.id), { memberEmails: updatedEmails });
      currentLedger.memberEmails = updatedEmails;
      saveLocalCache(state.user.uid);
      showToast(`已移除成員 ${emailToRemove}`, "success");
      renderApp();
    } catch (err) {
      showToast(`移除成員失敗：${err.message}`, "error");
    }
  };

  const cashInput = el("input", {
    type: "number",
    min: "0",
    max: "100",
    step: "1",
    className: "form-control",
    value: String(state.settings.targetAllocation?.cash ?? 40),
    required: true
  });
  const stockInput = el("input", {
    type: "number",
    min: "0",
    max: "100",
    step: "1",
    className: "form-control",
    value: String(state.settings.targetAllocation?.stock ?? 60),
    required: true
  });

  cashInput.addEventListener("input", () => {
    const v = Math.max(0, Math.min(100, Math.round(Number(cashInput.value) || 0)));
    stockInput.value = String(100 - v);
  });

  const handleSaveTarget = async (e) => {
    e.preventDefault();
    const cash = Math.round(Number(cashInput.value) || 0);
    const stock = Math.round(Number(stockInput.value) || 0);
    if (cash + stock !== 100) {
      showToast("現金與股票目標比例總和必須為 100%", "error");
      return;
    }
    try {
      await updateDoc(doc(db, "ledgers", state.currentLedgerId), {
        targetAllocation: { cash, stock }
      });
      if (currentLedger) currentLedger.targetAllocation = { cash, stock };
      state.settings.targetAllocation = { cash, stock };
      saveLocalCache(state.user.uid);
      showToast("目標資產配置已更新", "success");
    } catch (err) {
      showToast(`儲存失敗：${err.message}`, "error");
    }
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      user: {
        uid: state.user.uid,
        email: state.settings.email,
        displayName: state.settings.displayName
      },
      ledger: currentLedger,
      settings: state.settings,
      accounts: state.accounts,
      transactions: state.transactions,
      trades: state.trades,
      holdings: state.holdings
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = el("a", {
      href: url,
      download: `my-finance-backup-${getTodayStr()}.json`
    });
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("已匯出 JSON 備份檔案", "success");
  };

  return el("div", {}, [
    el("div", { className: "page-header" }, [
      el("div", {}, [
        el("h1", { className: "page-title" }, "系統設定"),
        el("p", { className: "page-subtitle" }, "管理目標資產配置比例、備份資料與帳號工作階段")
      ])
    ]),

    el("div", { className: "card" }, [
      el("h2", { className: "card-title", style: "margin-bottom: 8px;" }, "帳本與共享成員管理（memberEmails）"),
      el("p", { className: "text-muted", style: "font-size: 13px; margin-bottom: 12px;" },
        `目前帳本：${currentLedger?.name || "預設帳本"} · 建立者：${currentLedger?.ownerEmail || state.settings.email}`
      ),
      el("div", { style: "display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px;" },
        memberEmails.map((email) =>
          el("div", { className: "account-row", style: "padding: 8px 0;" }, [
            el("div", {}, [
              el("span", { style: "font-weight: 600;" }, email),
              email === currentLedger?.ownerEmail
                ? el("span", { className: "badge badge-primary", style: "margin-left: 8px;" }, "建立者")
                : el("span", { className: "badge", style: "margin-left: 8px;" }, "共享成員")
            ]),
            isOwner && email !== currentLedger?.ownerEmail
              ? el("button", {
                  type: "button",
                  className: "btn btn-danger btn-sm",
                  onClick: () => handleRemoveMember(email)
                }, "移除")
              : null
          ])
        )
      ),
      isOwner
        ? el("form", { className: "form-grid", onSubmit: handleAddMember }, [
            el("div", { className: "form-group" }, [el("label", {}, "新增成員 Gmail"), memberInput]),
            el("button", { type: "submit", className: "btn btn-primary" }, "加入成員")
          ])
        : el("p", { className: "text-muted", style: "font-size: 13px;" }, "您目前為受邀成員，僅帳本建立者可新增或移除成員。")
    ]),

    el("div", { className: "card" }, [
      el("h2", { className: "card-title", style: "margin-bottom: 12px;" }, "目標資產配置比例（首頁儀表板比對用）"),
      el("form", { className: "form-grid", onSubmit: handleSaveTarget }, [
        el("div", { className: "form-group" }, [el("label", {}, "現金與存款目標 (%)"), cashInput]),
        el("div", { className: "form-group" }, [el("label", {}, "股票與 ETF 目標 (%)"), stockInput]),
        el("button", { type: "submit", className: "btn btn-primary" }, "儲存設定")
      ])
    ]),

    el("div", { className: "card" }, [
      el("h2", { className: "card-title", style: "margin-bottom: 8px;" }, "資料自主匯出備份（JSON）"),
      el("p", { className: "text-muted", style: "font-size: 13px; margin-bottom: 14px;" },
        "下載您帳號底下的所有帳戶、收支明細、投資交易與市價設定為 JSON 檔案。"
      ),
      el("button", { type: "button", className: "btn btn-outline", onClick: handleExportJson }, "一鍵匯出 JSON 備份")
    ]),

    el("div", { className: "card" }, [
      el("h2", { className: "card-title", style: "margin-bottom: 8px;" }, "帳號與安全性"),
      el("p", { className: "text-muted", style: "font-size: 13px; margin-bottom: 14px;" },
        `目前登入帳號：${state.settings.email || state.user?.uid}`
      ),
      el("button", { type: "button", className: "btn btn-danger", onClick: handleLogout }, "安全登出")
    ])
  ]);
}

// ==========================================
// 13. 登出與事件初始化
// ==========================================
async function handleLogout() {
  const uid = state.user?.uid;
  try {
    await signOut(auth);
    clearLocalCache(uid);
    state.ledgers = [];
    state.currentLedgerId = null;
    state.accounts = [];
    state.transactions = [];
    state.trades = [];
    state.holdings = {};
    showToast("已安全登出", "info");
  } catch (err) {
    showToast(`登出失敗：${err.message}`, "error");
  }
}

document.getElementById("ledger-select").addEventListener("change", async (e) => {
  const newLedgerId = e.target.value;
  if (!newLedgerId || newLedgerId === state.currentLedgerId) return;
  try {
    await loadLedgerData(newLedgerId);
    await updateDoc(doc(db, "users", state.user.uid), { lastLedgerId: newLedgerId });
    showToast("已切換帳本", "success");
    renderApp();
  } catch (err) {
    showToast(`切換帳本失敗：${err.message}`, "error");
  }
});

document.getElementById("create-ledger-btn").addEventListener("click", () => {
  if (!state.user) return;
  const nameInput = el("input", { type: "text", className: "form-control", placeholder: "例如：家庭共用帳本", required: true });
  const membersInput = el("input", { type: "text", className: "form-control", placeholder: "選填，多個 Gmail 請用逗號分隔" });
  const form = el("form", {
    onSubmit: async (e) => {
      e.preventDefault();
      const name = nameInput.value.trim();
      if (!name) return;
      const ownerEmail = (state.user.email || "").trim().toLowerCase();
      const extraEmails = membersInput.value
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s && s.includes("@"));
      const memberEmails = [...new Set([ownerEmail, ...extraEmails])];

      const payload = {
        name,
        ownerUid: state.user.uid,
        ownerEmail,
        memberEmails,
        targetAllocation: { cash: 40, stock: 60 },
        createdAt: new Date().toISOString()
      };
      try {
        const ref = await addDoc(collection(db, "ledgers"), payload);
        state.ledgers.push({ id: ref.id, ...payload });
        await loadLedgerData(ref.id);
        await updateDoc(doc(db, "users", state.user.uid), { lastLedgerId: ref.id });
        closeModal();
        showToast(`已建立帳本「${name}」`, "success");
        renderApp();
      } catch (err) {
        showToast(`建立帳本失敗：${err.message}`, "error");
      }
    }
  }, [
    el("div", { className: "form-group", style: "margin-bottom: 10px;" }, [el("label", {}, "帳本名稱"), nameInput]),
    el("div", { className: "form-group", style: "margin-bottom: 16px;" }, [el("label", {}, "初始共享成員 Gmail（選填）"), membersInput]),
    el("div", { style: "display: flex; gap: 10px; justify-content: flex-end;" }, [
      el("button", { type: "button", className: "btn btn-outline", onClick: closeModal }, "取消"),
      el("button", { type: "submit", className: "btn btn-primary" }, "建立帳本")
    ])
  ]);
  openModal("新增共用／個人帳本", form);
});

document.getElementById("sidebar-logout-btn").addEventListener("click", handleLogout);
document.getElementById("modal-close-btn").addEventListener("click", closeModal);
document.getElementById("modal-overlay").addEventListener("click", (e) => {
  if (e.target.id === "modal-overlay") closeModal();
});
document.getElementById("menu-toggle-btn").addEventListener("click", () => {
  document.getElementById("sidebar").classList.toggle("open");
  document.getElementById("sidebar-backdrop").classList.toggle("hidden");
});
document.getElementById("sidebar-backdrop").addEventListener("click", closeMobileSidebar);
window.addEventListener("hashchange", renderApp);

if (initError) {
  const loadingView = document.getElementById("loading-view");
  const pageRoot = document.getElementById("page-root");
  loadingView.classList.add("hidden");
  pageRoot.classList.remove("hidden");
  pageRoot.replaceChildren(
    el("div", { className: "card", style: "max-width: 560px; margin: 40px auto;" }, [
      el("h2", { className: "card-title text-down", style: "margin-bottom: 8px;" }, "系統初始化失敗"),
      el("p", { className: "text-muted", style: "margin-bottom: 12px;" }, initError.message || String(initError)),
      el("p", { style: "font-size: 13px;" }, "請確認以本地伺服器（例如 http://localhost:8000）開啟，並檢查 firebase-config.js 設定。")
    ])
  );
} else {
  onAuthStateChanged(auth, async (user) => {
    state.user = user;
    state.cloudError = null;
    if (user) {
      try {
        await loadUserData(user);
      } catch (err) {
        state.cloudError = formatCloudError(err);
        loadLocalCache(user.uid);
        showToast("雲端資料讀取受限，已改用本機暫存", "error");
      }
    } else {
      state.accounts = [];
      state.transactions = [];
      state.trades = [];
      state.holdings = {};
    }
    state.authReady = true;
    renderApp();
  });
}
