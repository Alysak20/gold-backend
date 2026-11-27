const express = require('express');
const cors = require('cors');
const app = express();
app.use(cors());

// Helper to format a single price into { bid, ask } so App.js works without changes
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

let isFetching = false;

async function fetchPrice() {
  // 1. Fetch XAUUSD (Gold) from gold-api.com
  try {
    const r1 = await fetch('https://api.gold-api.com/price/XAU', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const d1 = await r1.json();
    if (d1 && d1.price) {
      latest.XAUUSD = formatPair(d1.price, 0.20);
      latest.source = 'gold-api.com';
      latest.lastUpdate = new Date().toISOString();
      console.log('Gold:', d1.price, 'from gold-api');
    }
  } catch (e) {
    console.log('gold-api XAU failed:', e.message);
  }

  // 2. Fetch XAGUSD (Silver) from gold-api.com
  try {
    const r2 = await fetch('https://api.gold-api.com/price/XAG', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const d2 = await r2.json();
    if (d2 && d2.price) {
      latest.XAGUSD = formatPair(d2.price, 0.02);
    }
  } catch (e) {
    console.log('gold-api XAG failed:', e.message);
  }

  // 3. Fetch BTCUSD (Bitcoin) from gold-api.com
  try {
    const r3 = await fetch('https://api.gold-api.com/price/BTC', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const d3 = await r3.json();
    if (d3 && d3.price) {
      latest.BTCUSD = formatPair(d3.price, 10.0);
    }
  } catch (e) {
    console.log('gold-api BTC failed:', e.message);
  }

  // 4. Fetch EURUSD from free open exchange-rate feed
  try {
    const r4 = await fetch('https://open.er-api.com/v6/latest/EUR', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const d4 = await r4.json();
    if (d4 && d4.rates && d4.rates.USD) {
      latest.EURUSD = formatPair(d4.rates.USD, 0.0002);
    }
  } catch (e) {
    console.log('EURUSD fetch failed:', e.message);
  }

  // 5. Fallback to GoldPrice.org if gold-api failed for XAUUSD
  if (!latest.XAUUSD) {
    try {
      const r5 = await fetch('https://data-asg.goldprice.org/dbXRates/USD', {
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      const d5 = await r5.json();
      if (d5?.items?.[0]) {
        latest.XAUUSD = formatPair(d5.items[0].xauPrice, 0.20);
        latest.XAGUSD = formatPair(d5.items[0].xagPrice, 0.02);
        latest.source = 'goldprice.org';
        latest.lastUpdate = new Date().toISOString();
      }
    } catch (e) {
      console.log('GoldPrice backup error:', e.message);
    }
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

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log('Running on', PORT));
