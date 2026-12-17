export type MarketCategory = 'CRYPTO' | 'NSE_STOCK' | 'BSE_STOCK' | 'INDIA_INDEX';

export interface MarketInstrument {
  symbol: string;
  displayName: string;
  market: MarketCategory;
  exchange: 'DELTA' | 'BINANCE' | 'NSE' | 'BSE';
  baseAsset: string;
  quoteCurrency: 'USD' | 'INR';
  deltaSymbol?: string;
  deltaProductId?: number;
  tickSize?: number;
  binanceSymbol?: string;
  coinDcxPair?: string;
  coinGeckoId?: string;
  twelveDataSymbol?: string;
  alphaVantageSymbol?: string;
  upstoxInstrumentKey?: string;
  dhanSecurityId?: number;
  angelToken?: string;
  kiteSymbol?: string;
  sector?: string;
}

export const MARKET_CATALOG: MarketInstrument[] = [
  // Cryptocurrencies (Authoritative Delta Exchange India market data REST & WebSocket)
  {
    symbol: 'BTCUSDT',
    displayName: 'Bitcoin / USD (Delta)',
    market: 'CRYPTO',
    exchange: 'DELTA',
    baseAsset: 'BTC',
    quoteCurrency: 'USD',
    deltaSymbol: 'BTCUSD',
    deltaProductId: 27,
    tickSize: 0.5,
    binanceSymbol: 'BTCUSDT',
    coinDcxPair: 'B-BTC_USDT',
    coinGeckoId: 'bitcoin',
    sector: 'Layer 1',
  },
  {
    symbol: 'ETHUSDT',
    displayName: 'Ethereum / USD (Delta)',
    market: 'CRYPTO',
    exchange: 'DELTA',
    baseAsset: 'ETH',
    quoteCurrency: 'USD',
    deltaSymbol: 'ETHUSD',
    deltaProductId: 3136,
    tickSize: 0.05,
    binanceSymbol: 'ETHUSDT',
    coinDcxPair: 'B-ETH_USDT',
    coinGeckoId: 'ethereum',
    sector: 'Smart Contracts',
  },
  {
    symbol: 'SOLUSDT',
    displayName: 'Solana / USD (Delta)',
    market: 'CRYPTO',
    exchange: 'DELTA',
    baseAsset: 'SOL',
    quoteCurrency: 'USD',
    deltaSymbol: 'SOLUSD',
    deltaProductId: 14823,
    tickSize: 0.0001,
    binanceSymbol: 'SOLUSDT',
    coinDcxPair: 'B-SOL_USDT',
    coinGeckoId: 'solana',
    sector: 'Layer 1',
  },
  {
    symbol: 'BNBUSDT',
    displayName: 'BNB / USD (Delta)',
    market: 'CRYPTO',
    exchange: 'DELTA',
    baseAsset: 'BNB',
    quoteCurrency: 'USD',
    deltaSymbol: 'BNBUSD',
    deltaProductId: 15042,
    tickSize: 0.001,
    binanceSymbol: 'BNBUSDT',
    coinDcxPair: 'B-BNB_USDT',
    coinGeckoId: 'binancecoin',
    sector: 'Exchange Token',
  },
  {
    symbol: 'XRPUSDT',
    displayName: 'XRP / USD (Delta)',
    market: 'CRYPTO',
    exchange: 'DELTA',
    baseAsset: 'XRP',
    quoteCurrency: 'USD',
    deltaSymbol: 'XRPUSD',
    deltaProductId: 14969,
    tickSize: 0.0001,
    binanceSymbol: 'XRPUSDT',
    coinDcxPair: 'B-XRP_USDT',
    coinGeckoId: 'ripple',
    sector: 'Payments',
  },
  {
    symbol: 'ADAUSDT',
    displayName: 'Cardano / USD (Delta)',
    market: 'CRYPTO',
    exchange: 'DELTA',
    baseAsset: 'ADA',
    quoteCurrency: 'USD',
    deltaSymbol: 'ADAUSD',
    deltaProductId: 16614,
    tickSize: 0.00001,
    binanceSymbol: 'ADAUSDT',
    coinGeckoId: 'cardano',
    sector: 'Layer 1',
  },
  {
    symbol: 'AVAXUSDT',
    displayName: 'Avalanche / USD (Delta)',
    market: 'CRYPTO',
    exchange: 'DELTA',
    baseAsset: 'AVAX',
    quoteCurrency: 'USD',
    deltaSymbol: 'AVAXUSD',
    deltaProductId: 14830,
    tickSize: 0.0001,
    binanceSymbol: 'AVAXUSDT',
    coinGeckoId: 'avalanche-2',
    sector: 'Layer 1',
  },
  {
    symbol: 'LINKUSDT',
    displayName: 'Chainlink / USD (Delta)',
    market: 'CRYPTO',
    exchange: 'DELTA',
    baseAsset: 'LINK',
    quoteCurrency: 'USD',
    deltaSymbol: 'LINKUSD',
    deltaProductId: 15041,
    tickSize: 0.001,
    binanceSymbol: 'LINKUSDT',
    coinGeckoId: 'chainlink',
    sector: 'Oracle',
  },

  // Indian Indices (Requires licensed Indian market feed or personal BYOK)
  {
    symbol: 'NIFTY50',
    displayName: 'NIFTY 50 Index',
    market: 'INDIA_INDEX',
    exchange: 'NSE',
    baseAsset: 'NIFTY 50',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'NIFTY:NSE',
    upstoxInstrumentKey: 'NSE_INDEX|Nifty 50',
    dhanSecurityId: 13,
    angelToken: '99926000',
    kiteSymbol: 'NSE:NIFTY 50',
    sector: 'Benchmark Index',
  },
  {
    symbol: 'BANKNIFTY',
    displayName: 'NIFTY Bank Index',
    market: 'INDIA_INDEX',
    exchange: 'NSE',
    baseAsset: 'BANKNIFTY',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'BANKNIFTY:NSE',
    upstoxInstrumentKey: 'NSE_INDEX|Nifty Bank',
    dhanSecurityId: 25,
    angelToken: '99926009',
    kiteSymbol: 'NSE:NIFTY BANK',
    sector: 'Banking Index',
  },
  {
    symbol: 'SENSEX',
    displayName: 'BSE SENSEX 30',
    market: 'INDIA_INDEX',
    exchange: 'BSE',
    baseAsset: 'SENSEX',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'SENSEX:BSE',
    upstoxInstrumentKey: 'BSE_INDEX|SENSEX',
    sector: 'Benchmark Index',
  },
  {
    symbol: 'NIFTYIT',
    displayName: 'NIFTY IT Index',
    market: 'INDIA_INDEX',
    exchange: 'NSE',
    baseAsset: 'NIFTY IT',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'CNXIT:NSE',
    upstoxInstrumentKey: 'NSE_INDEX|Nifty IT',
    sector: 'IT Index',
  },

  // NSE Stocks
  {
    symbol: 'RELIANCE.NSE',
    displayName: 'Reliance Industries Ltd',
    market: 'NSE_STOCK',
    exchange: 'NSE',
    baseAsset: 'RELIANCE',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'RELIANCE:NSE',
    alphaVantageSymbol: 'RELIANCE.NS',
    upstoxInstrumentKey: 'NSE_EQ|INE002A01018',
    dhanSecurityId: 2885,
    angelToken: '2885',
    kiteSymbol: 'NSE:RELIANCE',
    sector: 'Energy & Conglomerate',
  },
  {
    symbol: 'TCS.NSE',
    displayName: 'Tata Consultancy Services',
    market: 'NSE_STOCK',
    exchange: 'NSE',
    baseAsset: 'TCS',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'TCS:NSE',
    alphaVantageSymbol: 'TCS.NS',
    upstoxInstrumentKey: 'NSE_EQ|INE467B01029',
    dhanSecurityId: 11536,
    angelToken: '11536',
    kiteSymbol: 'NSE:TCS',
    sector: 'IT Services',
  },
  {
    symbol: 'HDFCBANK.NSE',
    displayName: 'HDFC Bank Ltd',
    market: 'NSE_STOCK',
    exchange: 'NSE',
    baseAsset: 'HDFCBANK',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'HDFCBANK:NSE',
    alphaVantageSymbol: 'HDFCBANK.NS',
    upstoxInstrumentKey: 'NSE_EQ|INE040A01034',
    sector: 'Private Banking',
  },
  {
    symbol: 'INFY.NSE',
    displayName: 'Infosys Ltd',
    market: 'NSE_STOCK',
    exchange: 'NSE',
    baseAsset: 'INFY',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'INFY:NSE',
    alphaVantageSymbol: 'INFY.NS',
    upstoxInstrumentKey: 'NSE_EQ|INE009A01021',
    sector: 'IT Services',
  },
  {
    symbol: 'ICICIBANK.NSE',
    displayName: 'ICICI Bank Ltd',
    market: 'NSE_STOCK',
    exchange: 'NSE',
    baseAsset: 'ICICIBANK',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'ICICIBANK:NSE',
    alphaVantageSymbol: 'ICICIBANK.NS',
    upstoxInstrumentKey: 'NSE_EQ|INE090A01021',
    sector: 'Private Banking',
  },
  {
    symbol: 'SBIN.NSE',
    displayName: 'State Bank of India',
    market: 'NSE_STOCK',
    exchange: 'NSE',
    baseAsset: 'SBIN',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'SBIN:NSE',
    alphaVantageSymbol: 'SBIN.NS',
    upstoxInstrumentKey: 'NSE_EQ|INE062A01020',
    sector: 'Public Banking',
  },

  // BSE Stocks
  {
    symbol: 'RELIANCE.BSE',
    displayName: 'Reliance Industries (BSE)',
    market: 'BSE_STOCK',
    exchange: 'BSE',
    baseAsset: 'RELIANCE',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'RELIANCE:BSE',
    alphaVantageSymbol: 'RELIANCE.BSE',
    upstoxInstrumentKey: 'BSE_EQ|INE002A01018',
    sector: 'Energy & Conglomerate',
  },
  {
    symbol: 'TCS.BSE',
    displayName: 'Tata Consultancy Services (BSE)',
    market: 'BSE_STOCK',
    exchange: 'BSE',
    baseAsset: 'TCS',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'TCS:BSE',
    alphaVantageSymbol: 'TCS.BSE',
    upstoxInstrumentKey: 'BSE_EQ|INE467B01029',
    sector: 'IT Services',
  },
  {
    symbol: 'HDFCBANK.BSE',
    displayName: 'HDFC Bank Ltd (BSE)',
    market: 'BSE_STOCK',
    exchange: 'BSE',
    baseAsset: 'HDFCBANK',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'HDFCBANK:BSE',
    alphaVantageSymbol: 'HDFCBANK.BSE',
    upstoxInstrumentKey: 'BSE_EQ|INE040A01034',
    sector: 'Private Banking',
  },
  {
    symbol: 'BHARTIARTL.BSE',
    displayName: 'Bharti Airtel Ltd (BSE)',
    market: 'BSE_STOCK',
    exchange: 'BSE',
    baseAsset: 'BHARTIARTL',
    quoteCurrency: 'INR',
    twelveDataSymbol: 'BHARTIARTL:BSE',
    alphaVantageSymbol: 'BHARTIARTL.BSE',
    upstoxInstrumentKey: 'BSE_EQ|INE397D01024',
    sector: 'Telecom',
  },
];

const dynamicCryptoBySymbol = new Map<string, MarketInstrument>();
const dynamicCryptoByDeltaSymbol = new Map<string, MarketInstrument>();

export function upsertDynamicCryptoInstruments(items: MarketInstrument[]): void {
  for (const item of items) {
    const normSym = item.symbol.trim().toUpperCase();
    // Preserve static curated instruments as primary entries
    if (MARKET_CATALOG.some((m) => m.symbol.toUpperCase() === normSym)) continue;
    dynamicCryptoBySymbol.set(normSym, item);
    if (item.deltaSymbol) {
      dynamicCryptoByDeltaSymbol.set(item.deltaSymbol.trim().toUpperCase(), item);
    }
  }
}

export function getFullCatalog(market?: MarketCategory): MarketInstrument[] {
  const combined = [...MARKET_CATALOG, ...Array.from(dynamicCryptoBySymbol.values())];
  if (!market) return combined;
  return combined.filter((item) => item.market === market);
}

export function findInstrument(symbol: string): MarketInstrument | undefined {
  const normalized = symbol.trim().toUpperCase();
  const staticHit = MARKET_CATALOG.find((item) => item.symbol.toUpperCase() === normalized);
  if (staticHit) return staticHit;
  const dynamicHit = dynamicCryptoBySymbol.get(normalized);
  if (dynamicHit) return dynamicHit;
  return dynamicCryptoByDeltaSymbol.get(normalized);
}

export function findInstrumentByDeltaSymbol(deltaSymbol: string): MarketInstrument | undefined {
  const normalized = deltaSymbol.trim().toUpperCase();
  return (
    MARKET_CATALOG.find((item) => item.deltaSymbol?.toUpperCase() === normalized) ||
    dynamicCryptoByDeltaSymbol.get(normalized)
  );
}
