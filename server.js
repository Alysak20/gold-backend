require('dotenv').config();
const express = require('express');
const cors = require('cors');
// No MetaApi anymore - using free APIs
const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const TWELVE_API_KEY = process.env.TWELVE_API_KEY || 'demo'; // Put your free key in Render

let latestPrices = {};
let connectionStatus = 'starting';
let lastUpdate = null;

// GoldPrice.org is FREE - no key needed - fallback
async function fetchFromGoldPrice() {
  try {
    const res = await fetch('https://data-asg.goldprice.org/dbXRates/USD');
    const data = await res.json();
    // Gold = XAU, Silver = XAG
    if (data.items) {
      for (const item of data.items) {
        if (item.curr === 'XAU') {
          latestPrices['XAUUSD'] = { bid: item.bid, ask: item.ask, time: new Date() };
        }
        if (item.curr === 'XAG') {
          latestPrices['XAGUSD'] = { bid: item.bid, ask: item.ask, time: new Date() };
        }
      }
      lastUpdate = new Date();
      connectionStatus = 'connected';
      console.log('✅ GoldPrice.org XAUUSD:', latestPrices['XAUUSD']?.bid);
    }
  } catch (e) {
    console.log('GoldPrice error:', e.message);
  }
}

// Twelve Data - for BTCUSD, EURUSD + backup for Gold
async function fetchFromTwelve() {
  if (!TWELVE_API_KEY || TWELVE_API_KEY === 'demo') return;
  try {
    const symbols = 'XAU/USD,BTC/USD,EUR/USD';
    const res = await fetch(`https://api.twelvedata.com/price?symbol=${symbols}&apikey=${TWELVE_API_KEY}`);
    const data = await res.json();
    // Twelve returns object per symbol
    if (data['XAU/USD']) latestPrices['XAUUSD'] = { bid: parseFloat(data['XAU/USD'].price), ask: parseFloat(data['XAU/USD'].price), time: new Date() };
    if (data['BTC/USD']) latestPrices['BTCUSD'] = { bid: parseFloat(data['BTC/USD'].price), ask: parseFloat(data['BTC/USD'].price), time: new Date() };
    if (data['EUR/USD']) latestPrices['EURUSD'] = { bid: parseFloat(data['EUR/USD'].price), ask: parseFloat(data['EUR/USD'].price), time: new Date() };
    lastUpdate = new Date();
    connectionStatus = 'connected';
    console.log('✅ Twelve Data update:', latestPrices['XAUUSD']?.bid);
  } catch (e) {
    console.log('Twelve error:', e.message);
  }
}

// Fetch every 2 seconds - same as before
async function updatePrices() {
  await fetchFromGoldPrice();
  await fetchFromTwelve();
}
updatePrices();
setInterval(updatePrices, 2000);

// SAME ENDPOINTS AS BEFORE - Your App.js will still work, no change needed!
app.get('/prices', (req, res) => {
  res.json(latestPrices);
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', connection: connectionStatus, lastUpdate: lastUpdate, symbols: Object.keys(latestPrices), prices: latestPrices });
});

app.get('/', (req, res) => {
  res.send('Gold Master Live Price Backend is Running! No MetaAPI Needed');
});

app.listen(PORT, () => {
  console.log('Backend running on port ' + PORT);
});