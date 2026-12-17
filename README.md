# TradePilot

**AI-Powered Market Analysis, Alerts, Backtesting & Paper Trading Platform** for Indian stock markets (NSE/BSE/Indices) and Cryptocurrency markets.

> **Important Platform Boundaries**
> - **No Fake Prices or Synthetic Charts:** Crypto prices and OHLCV bars stream strictly from Binance Public Data API (`data-api.binance.vision`) / Coinbase Exchange Public API (or CoinDCX when selected) with Frankfurter/CoinGecko USD-INR FX conversion. Indian NSE/BSE stocks & indices (`NIFTY50`, `BANKNIFTY`, `SENSEX`, `RELIANCE.NSE`, etc.) require an authorized licensed API key or personal BYOK token.
> - **Zero Unauthorized Scraping:** TradePilot never scrapes `nseindia.com`, `bseindia.com`, or unofficial web portals.
> - **Paper Trading Only:** Automatic live order execution is intentionally omitted. All trading flows are simulated against verified real market prices using virtual balances (`₹10,00,000 INR` + `$25,000 USD`).
> - **Credits, Subscriptions & Razorpay Billing:** Verified accounts receive `10` lifetime free AI analyses (no daily/monthly reset; failed analyses never deduct credits). Paid Monthly (`₹1,999` / 1 month) and Annual (`₹23,599` / 12 months, saving `₹389` vs 12 monthly payments) plans disclose explicit fair-use limits (`300/cycle · 25/day` on Monthly; `350/cycle · 30/day` on Annual) and verify orders/webhooks via Razorpay HMAC-SHA256 signatures (or signed local sandbox mode when Razorpay merchant keys are unset in non-production).

## Quick Start

1. Copy `.env.example` to `.env` and configure secrets, Razorpay keys, OTP mail/SMS providers, and authorized market data keys (`TWELVEDATA_API_KEY`, `ALPHAVANTAGE_API_KEY`, `COINGECKO_API_KEY`, `UPSTOX_ACCESS_TOKEN`, `GEMINI_API_KEY`, etc.).
2. Install dependencies:
   ```bash
   npm install
   npm --prefix server install
   npm --prefix client install
   ```
3. Run development servers (API + WS on `:4000`, Vite UI on `:5173`):
   ```bash
   npm run dev
   ```
4. Build & run all server and client unit tests:
   ```bash
   npm run build
   npm test
   ```
5. Start production build (`PORT=4000` serves both API/WS and `client/dist`):
   ```bash
   NODE_ENV=production npm start
   ```

## Market Data Licensing & Commercial Display Verification

- **Cryptocurrency (`BTCUSDT`, `ETHUSDT`, `SOLUSDT`, etc.):** Powered by Binance Public Data API (`data-api.binance.vision`) and Coinbase Exchange Public API for live evaluation/personal analytics. Commercial SaaS display of CoinGecko aggregated feeds requires a paid CoinGecko Analyst/Pro plan with prominent attribution; raw exchange redistribution requires formal exchange agreements.
- **Indian Equities & Indices (NSE/BSE, NIFTY, BANKNIFTY, SENSEX):** Commercial public display requires direct licensing from **NSE Data & Analytics (DotEx)** / **BSE Market Data** or a SEBI-authorized commercial B2B vendor (e.g., Twelve Data Commercial/Enterprise). Retail broker APIs (**Upstox**, **DhanHQ**, **Angel One SmartAPI**, **Zerodha Kite Connect**) are restricted strictly to **single-user personal analysis** and prohibited from public redistribution.
