const express = require('express');
const cors = require('cors');
const app = express();
app.use(cors());

let latest = { XAUUSD: null, XAGUSD: null, lastUpdate: null, source: 'none' };

// Try 2 free APIs, one by one
async function fetchPrice() {
  // 1. Try gold-api.com first - most reliable
  try {
    const r1 = await fetch('https://api.gold-api.com/price/XAU', {
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    const d1 = await r1.json();
    if (d1 && d1.price) {
      latest.XAUUSD = d1.price;
      latest.source = 'gold-api.com';
      latest.lastUpdate = new Date().toISOString();
      console.log('Gold:', d1.price, 'from gold-api');
    }
  } catch (e) { console.log('gold-api failed', e.message); }

  // 2. Try silver too
  try {
    const r2 = await fetch('https://api.gold-api.com/price/XAG', {
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    const d2 = await r2.json();
    if (d2 && d2.price) latest.XAGUSD = d2.price;
  } catch (e) {}

  // 3. If gold-api failed, try GoldPrice.org as backup
  if (!latest.XAUUSD) {
    try {
      const r3 = await fetch('https://data-asg.goldprice.org/dbXRates/USD', {
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      const text = await r3.text();
      const d3 = JSON.parse(text);
      if (d3?.items?.[0]) {
        latest.XAUUSD = d3.items[0].currA;
        latest.XAGUSD = d3.items[0].currB;
        latest.source = 'goldprice.org';
        latest.lastUpdate = new Date().toISOString();
      }
    } catch (e) { console.log('GoldPrice error:', e.message); }
  }
}

fetchPrice();
// IMPORTANT: every 30 SECONDS, not 2 seconds!
setInterval(fetchPrice, 30000);

app.get('/prices', (req, res) => {
  res.json(latest);
});

app.get('/', (req, res) => res.send('OK - Gold Backend Running'));

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => console.log('Running on', PORT));
