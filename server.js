const express = require('express');
const cors = require('cors');
const app = express();
app.use(cors());
app.use(express.json());

const MT5_SECRET = process.env.MT5_SECRET || 'GoldMaster2026Secret';

const formatPair = (price, spread = 0) => {
  const num = Number(price);
  if (!num || isNaN(num)) return null;
  return {
    bid: Number((num - spread / 2).toFixed(4)),
    ask: Number((num + spread / 2).toFixed(4)),
  };
};

let latest = {
  XAUUSD: null,
  XAGUSD: null,
  BTCUSD: null,
  EURUSD: null,
  lastUpdate: null,
  source: 'none',
};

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
  // Pause free API polling while MT5 pushed within the last 15 seconds
  if (Date.now() - lastMt5Push < 15000) return;

  try {
    const [rXau, rXag, rBtc, rEur] = await Promise.all([
      fetch('https://api.gold-api.com/price/XAU', { headers: { 'User-Agent': 'Mozilla/5.0' } }),
      fetch('https://api.gold-api.com/price/XAG', { headers: { 'User-Agent': 'Mozilla/5.0' } }),
      fetch('https://api.gold-api.com/price/BTC', { headers: { 'User-Agent': 'Mozilla/5.0' } }),
      fetch('https://open.er-api.com/v6/latest/EUR', { headers: { 'User-Agent': 'Mozilla/5.0' } }),
    ]);

    const [dXau, dXag, dBtc, dEur] = await Promise.all([
      rXau.json(),
      rXag.json(),
      rBtc.json(),
      rEur.json(),
    ]);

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
  try {
    await fetchPrice();
  } finally {
    isFetching = false;
  }
}

safeFetchPrice();
setInterval(safeFetchPrice, 10000);

app.get('/prices', (req, res) => {
  res.json(latest);
});

app.get('/', (req, res) => res.send('OK - Gold Backend Running'));

// ---- COPY TRADING ROUTES ----
const copyConnections = new Map();

app.post('/copy/connect', (req, res) => {
  const { vipCode, mt5Login, mt5Password, brokerServer, copyLot, slippage } = req.body || {};
  if (!mt5Login || !brokerServer) {
    return res.status(400).json({ success: false, error: 'Missing MT5 login or server' });
  }
  if (!mt5Password) {
    return res.status(400).json({ success: false, error: 'Missing MT5 password' });
  }
  if (!vipCode) {
    return res.status(403).json({ success: false, error: 'Missing VIP code' });
  }
  const key = String(mt5Login);
  copyConnections.set(key, {
    mt5Login: key,
    brokerServer,
    copyLot: Number(copyLot) || 0.01,
    slippage: Number(slippage) || 20,
    vipCode,
    connectedAt: new Date().toISOString(),
    status: 'connected',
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

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log('Running on', PORT));
