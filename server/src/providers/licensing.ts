export interface ProviderLicenseRecord {
  id: string;
  name: string;
  markets: string[];
  commercialDisplayRights: 'VERIFIED_PAID_TIER' | 'PERSONAL_OR_DEV_ONLY' | 'REQUIRES_EXCHANGE_LICENSE';
  attributionRequired: boolean;
  attributionText?: string;
  scrapingPermitted: false;
  redistributionPermitted: boolean;
  summary: string;
  complianceSteps: string[];
  docsUrl: string;
}

export const DATA_LICENSING_REGISTRY: ProviderLicenseRecord[] = [
  {
    id: 'delta_exchange',
    name: 'Delta Exchange India Market Data API (api.india.delta.exchange)',
    markets: ['Crypto Perpetuals OHLCV, Tickers, L2 Order Book & Live WebSocket'],
    commercialDisplayRights: 'PERSONAL_OR_DEV_ONLY',
    attributionRequired: true,
    attributionText: 'Real-time & historical cryptocurrency data powered by Delta Exchange',
    scrapingPermitted: false,
    redistributionPermitted: false,
    summary:
      'Official Delta Exchange REST v2 and WebSocket public market data endpoints (tickers, historical OHLCV candles, L2 order book, and live candlestick streams). Used for authentic market analytics; commercial third-party data syndication requires a formal Delta Exchange agreement.',
    complianceSteps: [
      'Cache historical OHLCV batches server-side in SQLite and deduplicate requests to respect exchange API rate limits.',
      'Attribute displayed market prices and historical candles to Delta Exchange.',
      'Never generate synthetic candles or resell raw order-book feeds.',
    ],
    docsUrl: 'https://docs.delta.exchange/',
  },
  {
    id: 'binance_public',
    name: 'Binance Public Market Data (data-api.binance.vision)',
    markets: ['Crypto Spot OHLCV & Tickers'],
    commercialDisplayRights: 'PERSONAL_OR_DEV_ONLY',
    attributionRequired: false,
    scrapingPermitted: false,
    redistributionPermitted: false,
    summary:
      'Public REST/WebSocket market data endpoints for spot tickers and klines. Suitable for personal/internal analytics and evaluation; commercial resale or raw feed redistribution requires official Binance Link / institutional licensing.',
    complianceSteps: [
      'Respect IP rate limits and weight quotas; cache responses server-side.',
      'Do not resell or syndicate raw Binance order-book feeds to third parties.',
      'Obtain a Binance Link or institutional data agreement before commercial SaaS launch.',
    ],
    docsUrl: 'https://developers.binance.com/docs/binance-spot-api-docs',
  },
  {
    id: 'coingecko',
    name: 'CoinGecko API',
    markets: ['Crypto Aggregated Spot & USD/INR FX Reference'],
    commercialDisplayRights: 'VERIFIED_PAID_TIER',
    attributionRequired: true,
    attributionText: 'Market data & FX reference powered by CoinGecko',
    scrapingPermitted: false,
    redistributionPermitted: false,
    summary:
      'Keyless public API is strictly for testing/prototyping (~5–30 calls/min). Commercial display in a customer-facing app requires a paid CoinGecko Analyst/Pro plan with mandatory visible attribution.',
    complianceSteps: [
      'Use paid COINGECKO_API_KEY for commercial production traffic.',
      'Display prominent "Data provided by CoinGecko" attribution adjacent to datasets.',
      'Enterprise custom license required for white-label or raw feed syndication.',
    ],
    docsUrl: 'https://www.coingecko.com/en/api/pricing',
  },
  {
    id: 'twelvedata',
    name: 'Twelve Data API (BYOK / Commercial)',
    markets: ['NSE Stocks', 'BSE Stocks', 'Indian Indices'],
    commercialDisplayRights: 'VERIFIED_PAID_TIER',
    attributionRequired: false,
    scrapingPermitted: false,
    redistributionPermitted: false,
    summary:
      'Authorized global market data API supporting NSE/BSE symbols. Standard developer keys are for personal/internal use; public commercial display of NSE/BSE data requires Twelve Data commercial/enterprise licensing and downstream exchange reporting.',
    complianceSteps: [
      'Configure TWELVEDATA_API_KEY in .env or Data Connections.',
      'Verify Twelve Data Pro/Enterprise commercial display agreement before serving multi-user public traffic.',
    ],
    docsUrl: 'https://twelvedata.com/pricing',
  },
  {
    id: 'alphavantage',
    name: 'Alpha Vantage API (BYOK)',
    markets: ['NSE / BSE Equities (EOD & Intraday per plan)'],
    commercialDisplayRights: 'PERSONAL_OR_DEV_ONLY',
    attributionRequired: false,
    scrapingPermitted: false,
    redistributionPermitted: false,
    summary:
      'Developer equity market data API. Standard keys prohibit commercial redistribution without a dedicated commercial license.',
    complianceSteps: [
      'Configure ALPHAVANTAGE_API_KEY for personal analysis and backtesting.',
      'Contact Alpha Vantage for commercial display rights if launching publicly.',
    ],
    docsUrl: 'https://www.alphavantage.co/premium/',
  },
  {
    id: 'upstox_byok',
    name: 'Upstox / Zerodha Kite (Personal BYOK Mode)',
    markets: ['NSE Stocks', 'BSE Stocks', 'NIFTY / BANKNIFTY / SENSEX'],
    commercialDisplayRights: 'PERSONAL_OR_DEV_ONLY',
    attributionRequired: false,
    scrapingPermitted: false,
    redistributionPermitted: false,
    summary:
      'Indian retail broker APIs (Upstox, Zerodha Kite Connect) are licensed STRICTLY for personal single-user account analysis. Redistributing or displaying broker quotes to third-party users is prohibited by SEBI & exchange rules.',
    complianceSteps: [
      'Use personal Upstox token ONLY in single-user self-hosted mode.',
      'Never expose broker feed to external subscribers or public dashboards.',
      'Automatic live order execution is disabled in TradePilot by design.',
    ],
    docsUrl: 'https://upstox.com/developer/api-documentation',
  },
  {
    id: 'coindcx_public',
    name: 'CoinDCX Market Data API',
    markets: ['Crypto Spot & INR/USDT Tickers & Candles'],
    commercialDisplayRights: 'PERSONAL_OR_DEV_ONLY',
    attributionRequired: false,
    scrapingPermitted: false,
    redistributionPermitted: false,
    summary:
      'Public ticker and candle endpoints for internal/personal analytics. Commercial SaaS display or data syndication requires a formal CoinDCX API Broker or Enterprise partnership.',
    complianceSteps: [
      'Cache ticker snapshots server-side and respect IP rate limits.',
      'Obtain a CoinDCX API Broker / Enterprise agreement before serving paid commercial users.',
    ],
    docsUrl: 'https://docs.coindcx.com/',
  },
  {
    id: 'dhanhq_angel_kite',
    name: 'DhanHQ / Angel One SmartAPI / Zerodha Kite Connect',
    markets: ['NSE Stocks', 'BSE Stocks', 'NIFTY / BANKNIFTY / SENSEX'],
    commercialDisplayRights: 'PERSONAL_OR_DEV_ONLY',
    attributionRequired: false,
    scrapingPermitted: false,
    redistributionPermitted: false,
    summary:
      'Indian retail broker APIs (DhanHQ, Angel One SmartAPI, Zerodha Kite Connect, Upstox) are licensed STRICTLY for single-user personal account trading/analysis. Commercial display or redistribution to third-party or paid users is prohibited by SEBI & exchange rules.',
    complianceSteps: [
      'Keep broker API credentials strictly in backend .env variables for single-user personal mode.',
      'Never pool or broadcast retail broker feeds to external or paying SaaS users.',
      'For commercial display, contract with NSE/BSE or SEBI-authorized B2B vendors (TrueData, Global Datafeeds).',
    ],
    docsUrl: 'https://dhanhq.co/docs/v2/',
  },
  {
    id: 'nse_bse_direct',
    name: 'NSE Data & Analytics (DotEx) / BSE Market Data',
    markets: ['NSE Real-Time & Delayed', 'BSE Real-Time & Delayed', 'F&O / Indices'],
    commercialDisplayRights: 'REQUIRES_EXCHANGE_LICENSE',
    attributionRequired: true,
    attributionText: 'Official Exchange Market Data License Required',
    scrapingPermitted: false,
    redistributionPermitted: false,
    summary:
      'Commercial public display of live or delayed NSE/BSE equities and indices (NIFTY, BANKNIFTY, SENSEX) requires direct exchange data vendor licensing or a SEBI-authorized B2B data vendor (e.g., Global Datafeeds, Refinitiv). TradePilot never scrapes exchange websites.',
    complianceSteps: [
      'Apply for NSE Data & Analytics / BSE Market Data commercial display license, OR',
      'Contract with a SEBI-authorized commercial B2B market data redistributor.',
    ],
    docsUrl: 'https://www.nseindia.com/market-data',
  },
];
