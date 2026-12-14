const express = require('express');
const cors = require('cors');
const MetaApi = require('metaapi.cloud-sdk').default;
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

let db = null;
let metaApi = null;
try {
  const svc = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '{}');
  if (svc.project_id) {
    initializeApp({ credential: cert(svc) });
    db = getFirestore();
  }
  if (process.env.METAAPI_TOKEN) {
    metaApi = new MetaApi(process.env.METAAPI_TOKEN);
  }
} catch (e) {
  console.log('Init warn:', e.message);
}

const app = express();
app.use(cors());
app.use(express.json());

const MT5_SECRET = process.env.MT5_SECRET || 'GoldMaster2026Secret';

const formatPair = (price, spread = 0) => {
  const num = Number(price);
  if (!num || isNaN(num)) return null;
  return { bid: Number((num - spread / 2).toFixed(4)), ask: Number((num + spread / 2).toFixed(4)) };
};

let latest = { XAUUSD: null, XAGUSD: null, BTCUSD: null, EURUSD: null, lastUpdate: null, source: 'none' };
let lastMt5Push = 0;
let isFetching = false;

// Receive real-time ticks pushed from your Windows MT5 Python script
app.post('/update-prices', (req, res) => {
  const secret = req.headers['x-mt5-secret'];
  if (secret !== MT5_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const { XAUUSD, XAGUSD, BTCUSD, EURUSD } = req.body || {};
  if (XAUUSD?.bid != null && XAUUSD?.ask != null) latest.XAUUSD = XAUUSD;
  if (XAGUSD?.bid != null && XAGUSD?.ask != null) latest.XAGUSD = XAGUSD;
  if (BTCUSD?.bid != null && BTCUSD?.ask != null) latest.BTCUSD = BTCUSD;
  if (EURUSD?.bid != null && EURUSD?.ask != null) latest.EURUSD = EURUSD;
  lastMt5Push = Date.now();
  latest.source = 'mt5-live';
  latest.lastUpdate = new Date().toISOString();
  res.json({ ok: true });
});

async function fetchPrice() {
  if (Date.now() - lastMt5Push < 15000) return;
  try {
    const [rXau, rXag, rBtc, rEur] = await Promise.all([
      fetch('https://api.gold-api.com/price/XAU', { headers: { 'User-Agent': 'Mozilla/5.0' } }),
      fetch('https://api.gold-api.com/price/XAG', { headers: { 'User-Agent': 'Mozilla/5.0' } }),
      fetch('https://api.gold-api.com/price/BTC', { headers: { 'User-Agent': 'Mozilla/5.0' } }),
      fetch('https://open.er-api.com/v6/latest/EUR', { headers: { 'User-Agent': 'Mozilla/5.0' } }),
    ]);
    const [dXau, dXag, dBtc, dEur] = await Promise.all([rXau.json(), rXag.json(), rBtc.json(), rEur.json()]);
    if (dXau?.price) latest.XAUUSD = formatPair(dXau.price, 0.20);
    if (dXag?.price) latest.XAGUSD = formatPair(dXag.price, 0.02);
    if (dBtc?.price) latest.BTCUSD = formatPair(dBtc.price, 10.0);
    if (dEur?.rates?.USD) latest.EURUSD = formatPair(dEur.rates.USD, 0.0002);
    latest.source = 'gold-api + er-api';
    latest.lastUpdate = new Date().toISOString();
  } catch (e) {
    console.log('Fetch error:', e.message);
  }
}

async function safeFetchPrice() {
  if (isFetching) return;
  isFetching = true;
  try { await fetchPrice(); } finally { isFetching = false; }
}
safeFetchPrice();
setInterval(safeFetchPrice, 10000);

app.get('/prices', (req, res) => { res.json(latest); });
app.get('/', (req, res) => res.send('OK - Gold Backend Running'));

// ---- COPY TRADING ROUTES ----
const copyConnections = new Map();
const profitShareStore = new Map();
const PROFIT_SHARE_RATE = 0.30;
const MIN_FEE_TO_CHARGE = 1.00;

const getOrCreateProfitShareEntry = (loginKey) => {
  if (!profitShareStore.has(loginKey)) {
    profitShareStore.set(loginKey, {
      mt5Login: loginKey, amountOwed: 0, totalProfit: 0, totalPaid: 0, lastTxid: '',
      status: 'unpaid', wallet: 'TL8SumSwGsQzrmupJN358ou8aYZRdGUA6n', network: 'TRC20', percent: 30,
      processedTickets: new Set(), processedTxids: new Set(),
    });
  }
  return profitShareStore.get(loginKey);
};

const serializeProfitShareEntry = (entry) => ({
  mt5Login: entry.mt5Login,
  amountOwed: Number(entry.amountOwed.toFixed(2)),
  totalProfit: Number(entry.totalProfit.toFixed(2)),
  totalPaid: Number(entry.totalPaid.toFixed(2)),
  lastTxid: entry.lastTxid || '',
  status: entry.status || 'unpaid',
  wallet: entry.wallet, network: entry.network, percent: entry.percent,
});

// ===== FIXED: /copy/connect - accepts copyCode as fallback for vipCode =====
app.post('/copy/connect', (req, res) => {
  const { vipCode, copyCode, mt5Login, mt5Password, brokerServer, copyLot, slippage } = req.body || {};
  const effectiveCode = (vipCode || copyCode || '').toString().trim().toUpperCase();
  if (!mt5Login || !brokerServer) {
    return res.status(400).json({ success: false, error: 'Missing MT5 login or server' });
  }
  if (!mt5Password) {
    return res.status(400).json({ success: false, error: 'Missing MT5 password' });
  }
  if (!effectiveCode) {
    return res.status(403).json({ success: false, error: 'Missing VIP code' });
  }
  const key = String(mt5Login);
  copyConnections.set(key, {
    mt5Login: key, brokerServer,
    copyLot: Number(copyLot) || 0.01,
    slippage: Number(slippage) || 20,
    vipCode: effectiveCode, copyCode: effectiveCode,
    connectedAt: new Date().toISOString(), status: 'connected',
  });
  return res.json({ success: true, connected: true, status: 'connected', mt5Login: key, brokerServer });
});

app.post('/copy/disconnect', (req, res) => {
  const { mt5Login } = req.body || {};
  if (mt5Login) copyConnections.delete(String(mt5Login));
  return res.json({ success: true, connected: false, status: 'disconnected' });
});

app.get('/copy/status', (req, res) => {
  const { mt5Login } = req.query || {};
  const conn = mt5Login ? copyConnections.get(String(mt5Login)) : null;
  return res.json({ success: true, connected: !!conn, status: conn ? 'connected' : 'disconnected', connection: conn || null });
});

app.get('/copy/profit-share/:login', (req, res) => {
  const loginKey = String(req.params.login || '').trim();
  if (!loginKey) {
    return res.status(400).json({ success: false, error: 'Missing login' });
  }
  const entry = getOrCreateProfitShareEntry(loginKey);
  return res.json({ success: true, data: serializeProfitShareEntry(entry) });
});

app.post('/copy/profit-share/add', (req, res) => {
  const secret = req.headers['x-mt5-secret'];
  if (secret !== MT5_SECRET) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  const { mt5Login, profit, ticket } = req.body || {};
  const loginKey = String(mt5Login || '').trim();
  const profitNum = Number(profit);
  if (!loginKey || profit == null || Number.isNaN(profitNum)) {
    return res.status(400).json({ success: false, error: 'Missing mt5Login or valid profit' });
  }
  const entry = getOrCreateProfitShareEntry(loginKey);
  if (profitNum <= 0) {
    return res.json({ success: true, charged: false, feeAdded: 0, reason: 'No fee on loss or break-even', data: serializeProfitShareEntry(entry) });
  }
  const ticketKey = ticket != null && String(ticket).trim() !== '' ? String(ticket).trim() : null;
  if (ticketKey && entry.processedTickets.has(ticketKey)) {
    return res.json({ success: true, charged: false, feeAdded: 0, duplicate: true, reason: 'Ticket already charged', data: serializeProfitShareEntry(entry) });
  }
  if (ticketKey) { entry.processedTickets.add(ticketKey); }
  entry.totalProfit = Number((entry.totalProfit + profitNum).toFixed(2));
  const rawFee = Number((profitNum * PROFIT_SHARE_RATE).toFixed(2));
  const feeAdded = rawFee >= MIN_FEE_TO_CHARGE ? rawFee : 0;
  if (feeAdded > 0) {
    entry.amountOwed = Number((entry.amountOwed + feeAdded).toFixed(2));
    entry.status = 'unpaid';
  }
  return res.json({ success: true, charged: feeAdded > 0, feeAdded, ticket: ticketKey, data: serializeProfitShareEntry(entry) });
});

app.post('/copy/profit-share/pay', (req, res) => {
  const { mt5Login, txid, amountPaid } = req.body || {};
  const loginKey = String(mt5Login || '').trim();
  const cleanTxid = String(txid || '').trim();
  if (!loginKey || !cleanTxid) {
    return res.status(400).json({ success: false, error: 'Missing mt5Login or txid' });
  }
  const entry = profitShareStore.get(loginKey);
  if (!entry) {
    return res.status(404).json({ success: false, error: 'Profit share account not found' });
  }
  if (entry.processedTxids?.has(cleanTxid)) {
    return res.json({ success: false, error: 'TXID already used' });
  }
  const paidNum = amountPaid != null && amountPaid !== '' ? Number(amountPaid) : entry.amountOwed;
  if (Number.isNaN(paidNum) || paidNum <= 0) {
    return res.status(400).json({ success: false, error: 'Invalid amountPaid' });
  }
  entry.processedTxids.add(cleanTxid);
  entry.totalPaid = Number((entry.totalPaid + paidNum).toFixed(2));
  entry.amountOwed = Math.max(0, Number((entry.amountOwed - paidNum).toFixed(2)));
  entry.lastTxid = cleanTxid;
  entry.status = entry.amountOwed === 0 ? 'paid' : 'partial';
  return res.json({ success: true, data: serializeProfitShareEntry(entry) });
});

// ---- AUTOMATIC METAAPI ONBOARDING ----
app.post('/copy/create-metaapi', async (req, res) => {
  try {
    const { vipCode, copyCode, mt5Login, mt5Password, brokerServer, copyLot, slippage } = req.body || {};
    const effectiveCode = (vipCode || copyCode || '').toString().trim().toUpperCase();
    if (!effectiveCode || !mt5Login || !mt5Password || !brokerServer) {
      return res.status(400).json({ success: false, error: 'Missing vipCode, mt5Login, mt5Password or brokerServer' });
    }
    if (!db || !metaApi) {
      return res.status(500).json({ success: false, error: 'Server not configured - missing METAAPI_TOKEN or FIREBASE_SERVICE_ACCOUNT_JSON' });
    }
    const loginStr = String(mt5Login).trim();
    const docId = `${effectiveCode}_${loginStr}`;
    const existing = await db.collection("copyAccounts").doc(docId).get();
    if (existing.exists && existing.data().metaApiAccountId) {
      return res.json({ success: true, alreadyConnected: true, metaApiAccountId: existing.data().metaApiAccountId, docId });
    }
    console.log(`[ONBOARD] Creating MetaAPI for ${loginStr} (${docId})`);
    const account = await metaApi.metatraderAccountApi.createAccount({
      name: `copy-${loginStr}`,
      type: 'cloud',
      login: loginStr,
      password: mt5Password,
      server: brokerServer,
      platform: 'mt5',
      magic: 1000,
    });
    await account.deploy();
    await account.waitDeployed();
    console.log(`[ONBOARD] Deployed ${account.id} for ${loginStr}`);
    await db.collection("copyAccounts").doc(docId).set({
      vipCode: effectiveCode,
      copyCode: effectiveCode,
      mt5Login: Number(loginStr) || loginStr,
      brokerServer,
      copyLot: Number(copyLot) || 0.01,
      slippage: Number(slippage) || 20,
      metaApiAccountId: account.id,
      isActive: true,
      status: 'CONNECTED',
      hasPassword: true,
      symbolCandidates: ["XAUUSD", "XAUUSDm", "GOLD"],
      connectedAt: Date.now(),
    }, { merge: true });
    copyConnections.set(loginStr, {
      mt5Login: loginStr,
      brokerServer,
      copyLot: Number(copyLot) || 0.01,
      slippage: Number(slippage) || 20,
      vipCode: effectiveCode,
      copyCode: effectiveCode,
      connectedAt: new Date().toISOString(),
      status: 'connected',
    });
    return res.json({ success: true, connected: true, metaApiAccountId: account.id, docId });
  } catch (e) {
    console.log('[ONBOARD ERROR]', e.message);
    return res.status(500).json({ success: false, error: e.message });
  }
});

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log('Running on', PORT));
