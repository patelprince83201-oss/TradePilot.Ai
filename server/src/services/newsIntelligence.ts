import { config } from '../config.js';
import { MARKET_CATALOG } from '../providers/catalog.js';

export type NewsCategory =
  | 'INDIAN_STOCK_MARKET'
  | 'GLOBAL_FINANCIAL'
  | 'CRYPTO'
  | 'COMPANY_SPECIFIC'
  | 'SECTOR'
  | 'ECONOMIC_CALENDAR';

export type NewsSentiment = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type NewsImpact = 'LOW' | 'MEDIUM' | 'HIGH';

export interface MarketNewsItem {
  id: string;
  title: string;
  url: string;
  source: string;
  category: NewsCategory;
  publishedAt: string; // ISO UTC
  publishedAtIst: string; // Formatted IST
  relatedAsset: string;
  sentiment: NewsSentiment;
  impact: NewsImpact;
  confirmedFactSummary: string;
  aiImpactExplanation: string;
}

const IST_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

export function formatToIst(dateInput: Date | string): string | null {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return null;
  return `${IST_FORMATTER.format(d)} IST`;
}

export function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeUrlForDedup(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    const params = new URLSearchParams(u.search);
    for (const key of Array.from(params.keys())) {
      if (key.startsWith('utm_') || key === 'ref' || key === 'source') {
        params.delete(key);
      }
    }
    const qs = params.toString();
    return `${u.hostname.toLowerCase()}${u.pathname.replace(/\/+$/, '').toLowerCase()}${
      qs ? `?${qs}` : ''
    }`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function titleTokens(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const x of setA) {
    if (setB.has(x)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

export function deduplicateNewsItems(items: MarketNewsItem[]): MarketNewsItem[] {
  const seenUrls = new Set<string>();
  const seenTitles: string[][] = [];
  const deduped: MarketNewsItem[] = [];

  for (const item of items) {
    const normUrl = normalizeUrlForDedup(item.url);
    if (seenUrls.has(normUrl)) continue;

    const tokens = titleTokens(item.title);
    const isDuplicateTitle = seenTitles.some(
      (prev) =>
        (tokens.length >= 4 && prev.length >= 4 && jaccardSimilarity(tokens, prev) >= 0.78) ||
        tokens.join(' ') === prev.join(' ')
    );
    if (isDuplicateTitle) continue;

    seenUrls.add(normUrl);
    seenTitles.push(tokens);
    deduped.push(item);
  }
  return deduped;
}

const COMPANY_MATCHERS: Array<{ keywords: string[]; asset: string }> = [
  { keywords: ['reliance', 'ril', 'jio'], asset: 'RELIANCE.NSE' },
  { keywords: ['tcs', 'tata consultancy'], asset: 'TCS.NSE' },
  { keywords: ['hdfc bank', 'hdfcbank'], asset: 'HDFCBANK.NSE' },
  { keywords: ['infosys', 'infy'], asset: 'INFY.NSE' },
  { keywords: ['icici bank', 'icicibank'], asset: 'ICICIBANK.NSE' },
  { keywords: ['state bank', 'sbi', 'sbin'], asset: 'SBIN.NSE' },
  { keywords: ['bharti airtel', 'airtel'], asset: 'BHARTIARTL.BSE' },
  { keywords: ['tata motors', 'adani', 'wipro', 'bajaj', 'l&t', 'maruti', 'nvidia', 'apple', 'tesla', 'microsoft'], asset: 'Corporate Equities' },
];

const SECTOR_KEYWORDS: Array<{ keywords: string[]; sectorLabel: string }> = [
  { keywords: ['banking', 'banks', 'nbfc', 'lender', 'credit growth'], sectorLabel: 'Banking & Financials' },
  { keywords: ['it sector', 'software', 'ai chip', 'semiconductor', 'tech stocks'], sectorLabel: 'IT & Technology' },
  { keywords: ['oil', 'crude', 'opec', 'energy', 'power', 'solar'], sectorLabel: 'Energy & Commodities' },
  { keywords: ['pharma', 'healthcare', 'biotech', 'fda'], sectorLabel: 'Pharma & Healthcare' },
  { keywords: ['auto', 'ev ', 'electric vehicle', 'automaker'], sectorLabel: 'Automobiles & EV' },
  { keywords: ['telecom', '5g', 'spectrum'], sectorLabel: 'Telecom' },
  { keywords: ['realty', 'real estate', 'infrastructure', 'metals', 'steel'], sectorLabel: 'Infra & Metals' },
];

function classifyAssetAndCategory(
  title: string,
  summary: string,
  defaultCategory: NewsCategory
): { category: NewsCategory; relatedAsset: string } {
  const combined = `${title} ${summary}`.toLowerCase();

  // Check Crypto catalog first when in crypto feed or mentioning major tokens
  for (const inst of MARKET_CATALOG) {
    if (inst.market === 'CRYPTO') {
      const nameToken = inst.displayName.split('/')[0].trim().toLowerCase();
      if (
        combined.includes(nameToken) ||
        new RegExp(`\\b${inst.baseAsset.toLowerCase()}\\b`).test(combined)
      ) {
        return {
          category: defaultCategory === 'ECONOMIC_CALENDAR' ? 'ECONOMIC_CALENDAR' : 'CRYPTO',
          relatedAsset: inst.symbol,
        };
      }
    }
  }

  // Check Indian Indices
  if (combined.includes('bank nifty') || combined.includes('banknifty')) {
    return {
      category: defaultCategory === 'GLOBAL_FINANCIAL' ? 'INDIAN_STOCK_MARKET' : defaultCategory,
      relatedAsset: 'BANKNIFTY',
    };
  }
  if (combined.includes('nifty')) {
    return {
      category: defaultCategory === 'GLOBAL_FINANCIAL' ? 'INDIAN_STOCK_MARKET' : defaultCategory,
      relatedAsset: 'NIFTY50',
    };
  }
  if (combined.includes('sensex')) {
    return {
      category: defaultCategory === 'GLOBAL_FINANCIAL' ? 'INDIAN_STOCK_MARKET' : defaultCategory,
      relatedAsset: 'SENSEX',
    };
  }

  // Company-specific detection (unless Economic Calendar)
  if (defaultCategory !== 'ECONOMIC_CALENDAR') {
    for (const cm of COMPANY_MATCHERS) {
      if (cm.keywords.some((kw) => combined.includes(kw))) {
        return { category: 'COMPANY_SPECIFIC', relatedAsset: cm.asset };
      }
    }

    // Sector detection
    for (const sk of SECTOR_KEYWORDS) {
      if (sk.keywords.some((kw) => combined.includes(kw))) {
        return { category: 'SECTOR', relatedAsset: sk.sectorLabel };
      }
    }
  }

  if (defaultCategory === 'CRYPTO') return { category: 'CRYPTO', relatedAsset: 'Crypto Market' };
  if (defaultCategory === 'INDIAN_STOCK_MARKET')
    return { category: 'INDIAN_STOCK_MARKET', relatedAsset: 'NSE / BSE Broad Market' };
  if (defaultCategory === 'ECONOMIC_CALENDAR')
    return { category: 'ECONOMIC_CALENDAR', relatedAsset: 'Macro / Central Banks' };
  return { category: 'GLOBAL_FINANCIAL', relatedAsset: 'Global Equities & Macro' };
}

function analyzeSentimentAndImpact(
  title: string,
  summary: string,
  category: NewsCategory,
  explicitImpact?: NewsImpact
): { sentiment: NewsSentiment; impact: NewsImpact; aiExplanation: string } {
  const text = `${title} ${summary}`.toLowerCase();

  const bullishTerms = [
    'surge', 'rally', 'gain', 'rise', 'jump', 'beat', 'approval', 'inflow',
    'growth', 'record high', 'upgrade', 'expansion', 'rate cut', 'stimulus',
    'profit rises', 'bullish', 'boost', 'rebound',
  ];
  const bearishTerms = [
    'drop', 'fall', 'slump', 'crash', 'hack', 'theft', 'ban', 'lawsuit',
    'penalty', 'fine', 'inflation risk', 'rate hike', 'downgrade', 'selloff',
    'loss', 'decline', 'tariff', 'war', 'recession', 'warning', 'bearish',
  ];
  const highImpactTerms = [
    'rbi', 'fed', 'fomc', 'cpi', 'inflation', 'gdp', 'interest rate', 'repo rate',
    'sebi', 'etf', 'budget', 'earnings', 'tariff', 'hack', 'oil', 'opec', 'payroll',
  ];

  let score = 0;
  for (const w of bullishTerms) if (text.includes(w)) score += 1;
  for (const w of bearishTerms) if (text.includes(w)) score -= 1;

  const sentiment: NewsSentiment =
    score > 0 ? 'BULLISH' : score < 0 ? 'BEARISH' : 'NEUTRAL';

  let impact: NewsImpact = explicitImpact || 'LOW';
  if (!explicitImpact) {
    if (highImpactTerms.some((t) => text.includes(t)) || Math.abs(score) >= 2) {
      impact = 'HIGH';
    } else if (category === 'COMPANY_SPECIFIC' || category === 'SECTOR' || Math.abs(score) === 1) {
      impact = 'MEDIUM';
    }
  }

  const directionNote =
    sentiment === 'BULLISH'
      ? 'leans supportive for near-term risk appetite and upside price discovery'
      : sentiment === 'BEARISH'
        ? 'introduces potential downside volatility or defensive risk-off positioning'
        : 'signals balanced macro/market conditions pending price confirmation';

  const catScope =
    category === 'ECONOMIC_CALENDAR'
      ? 'Macro policy & economic releases typically move index futures, bond yields, and USD/INR liquidity.'
      : category === 'COMPANY_SPECIFIC'
        ? 'Single-issuer headlines can trigger stock-specific gap risk or volume expansion relative to NIFTY/sector benchmarks.'
        : category === 'SECTOR'
          ? 'Sector-wide drivers often cause correlated rotation across constituent NSE/BSE peers.'
          : category === 'CRYPTO'
            ? 'Digital-asset catalysts tend to transmit rapidly into 24/7 BTC/ETH spot and derivatives funding.'
            : 'Broad market developments shape institutional flows and cross-asset correlation.';

  return {
    sentiment,
    impact,
    aiExplanation: `AI Interpretation (${impact} potential impact): Headline tone ${directionNote}. ${catScope}`,
  };
}

function parseRssFeed(
  xml: string,
  sourceName: string,
  defaultCategory: NewsCategory
): MarketNewsItem[] {
  const items: MarketNewsItem[] = [];
  const matches = xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  for (const m of matches) {
    const block = m[1];
    const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i);
    const dateMatch = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i);
    const descMatch = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i);

    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
    const url = linkMatch ? decodeXmlEntities(linkMatch[1]) : '';
    const rawDate = dateMatch ? decodeXmlEntities(dateMatch[1]) : '';
    if (!title || !url || !rawDate) continue;

    const parsedDate = new Date(rawDate);
    const publishedAtIst = formatToIst(parsedDate);
    if (!publishedAtIst) continue; // Never invent timestamps

    const rawDesc = descMatch ? decodeXmlEntities(descMatch[1]) : '';
    const confirmedFactSummary =
      rawDesc.length > 0 ? rawDesc.slice(0, 240) : `Reported by ${sourceName}.`;

    const { category, relatedAsset } = classifyAssetAndCategory(
      title,
      confirmedFactSummary,
      defaultCategory
    );
    const { sentiment, impact, aiExplanation } = analyzeSentimentAndImpact(
      title,
      confirmedFactSummary,
      category
    );

    items.push({
      id: `${sourceName}:${normalizeUrlForDedup(url)}`,
      title,
      url,
      source: sourceName,
      category,
      publishedAt: parsedDate.toISOString(),
      publishedAtIst,
      relatedAsset,
      sentiment,
      impact,
      confirmedFactSummary,
      aiImpactExplanation: aiExplanation,
    });

    if (items.length >= 12) break;
  }
  return items;
}

interface CacheEntry {
  items: MarketNewsItem[];
  sourceStatus: Record<string, boolean>;
  expiresAt: number;
}

let intelligenceCache: CacheEntry | null = null;

export async function getMarketIntelligenceFeed(): Promise<{
  items: MarketNewsItem[];
  sourceStatus: Record<string, boolean>;
}> {
  const now = Date.now();
  if (intelligenceCache && intelligenceCache.expiresAt > now) {
    return {
      items: intelligenceCache.items,
      sourceStatus: intelligenceCache.sourceStatus,
    };
  }

  const rssSources: Array<{
    key: string;
    url: string;
    sourceName: string;
    defaultCategory: NewsCategory;
  }> = [
    {
      key: 'et_markets',
      url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms',
      sourceName: 'Economic Times Markets',
      defaultCategory: 'INDIAN_STOCK_MARKET',
    },
    {
      key: 'livemint_markets',
      url: 'https://www.livemint.com/rss/markets',
      sourceName: 'LiveMint Markets',
      defaultCategory: 'INDIAN_STOCK_MARKET',
    },
    {
      key: 'cnbc_finance',
      url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664',
      sourceName: 'CNBC Finance',
      defaultCategory: 'GLOBAL_FINANCIAL',
    },
    {
      key: 'bbc_business',
      url: 'https://feeds.bbci.co.uk/news/business/rss.xml',
      sourceName: 'BBC Business',
      defaultCategory: 'GLOBAL_FINANCIAL',
    },
    {
      key: 'coindesk',
      url: 'https://www.coindesk.com/arc/outboundfeeds/rss/',
      sourceName: 'CoinDesk',
      defaultCategory: 'CRYPTO',
    },
    {
      key: 'cointelegraph',
      url: 'https://cointelegraph.com/rss',
      sourceName: 'Cointelegraph',
      defaultCategory: 'CRYPTO',
    },
    {
      key: 'rbi_releases',
      url: 'https://www.rbi.org.in/pressreleases_rss.xml',
      sourceName: 'Reserve Bank of India (RBI)',
      defaultCategory: 'ECONOMIC_CALENDAR',
    },
  ];

  const sourceStatus: Record<string, boolean> = {};
  const collected: MarketNewsItem[] = [];

  const rssResults = await Promise.allSettled(
    rssSources.map(async (src) => {
      const res = await fetch(src.url, {
        headers: { 'User-Agent': 'TradePilot/1.0' },
        signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      return { key: src.key, items: parseRssFeed(xml, src.sourceName, src.defaultCategory) };
    })
  );

  for (let i = 0; i < rssResults.length; i++) {
    const r = rssResults[i];
    const key = rssSources[i].key;
    if (r.status === 'fulfilled' && r.value.items.length > 0) {
      sourceStatus[key] = true;
      collected.push(...r.value.items);
    } else {
      sourceStatus[key] = false;
    }
  }

  // Economic Calendar JSON feed (FairEconomy weekly macro calendar)
  try {
    const calRes = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
      headers: { 'User-Agent': 'TradePilot/1.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (calRes.ok) {
      const events = (await calRes.json()) as Array<{
        title?: string;
        country?: string;
        date?: string;
        impact?: string;
        forecast?: string;
        previous?: string;
      }>;
      sourceStatus.economic_calendar = true;
      for (const ev of events.slice(0, 20)) {
        if (!ev.title || !ev.date) continue;
        const d = new Date(ev.date);
        const ist = formatToIst(d);
        if (!ist) continue;

        const impactNorm: NewsImpact =
          ev.impact === 'High' ? 'HIGH' : ev.impact === 'Medium' ? 'MEDIUM' : 'LOW';
        const factParts = [
          `Country/Currency: ${ev.country || 'Global'}`,
          ev.forecast ? `Forecast: ${ev.forecast}` : '',
          ev.previous ? `Previous: ${ev.previous}` : '',
        ]
          .filter(Boolean)
          .join(' · ');

        const { aiExplanation } = analyzeSentimentAndImpact(
          ev.title,
          factParts,
          'ECONOMIC_CALENDAR',
          impactNorm
        );

        collected.push({
          id: `econcal:${ev.country || 'all'}:${ev.title}:${ev.date}`,
          title: `[${ev.country || 'Global'}] ${ev.title}`,
          url: 'https://www.forexfactory.com/calendar',
          source: 'FairEconomy Economic Calendar',
          category: 'ECONOMIC_CALENDAR',
          publishedAt: d.toISOString(),
          publishedAtIst: ist,
          relatedAsset:
            ev.country === 'USD'
              ? 'USD / NIFTY / BTCUSDT'
              : ev.country === 'INR'
                ? 'INR / NIFTY50 / BANKNIFTY'
                : `${ev.country || 'Global'} Macro`,
          sentiment: 'NEUTRAL',
          impact: impactNorm,
          confirmedFactSummary: factParts || 'Scheduled macroeconomic calendar release.',
          aiImpactExplanation: aiExplanation,
        });
      }
    } else {
      sourceStatus.economic_calendar = false;
    }
  } catch {
    sourceStatus.economic_calendar = false;
  }

  // Optional Alpha Vantage News Sentiment (when backend key is configured)
  if (config.providers.alphaVantageApiKey) {
    try {
      const avRes = await fetch(
        `https://www.alphavantage.co/query?function=NEWS_SENTIMENT&topics=financial_markets&limit=10&apikey=${encodeURIComponent(
          config.providers.alphaVantageApiKey
        )}`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (avRes.ok) {
        const avJson = (await avRes.json()) as {
          feed?: Array<{
            title?: string;
            url?: string;
            source?: string;
            time_published?: string;
            summary?: string;
          }>;
        };
        sourceStatus.alphavantage_news = Boolean(avJson.feed?.length);
        for (const item of avJson.feed || []) {
          if (!item.title || !item.url || !item.time_published) continue;
          // AV format: YYYYMMDDTHHMMSS
          const tp = item.time_published;
          const iso = `${tp.slice(0, 4)}-${tp.slice(4, 6)}-${tp.slice(6, 8)}T${tp.slice(
            9,
            11
          )}:${tp.slice(11, 13)}:${tp.slice(13, 15)}Z`;
          const d = new Date(iso);
          const ist = formatToIst(d);
          if (!ist) continue;

          const summary = (item.summary || '').slice(0, 240);
          const { category, relatedAsset } = classifyAssetAndCategory(
            item.title,
            summary,
            'GLOBAL_FINANCIAL'
          );
          const { sentiment, impact, aiExplanation } = analyzeSentimentAndImpact(
            item.title,
            summary,
            category
          );
          collected.push({
            id: `av:${normalizeUrlForDedup(item.url)}`,
            title: item.title,
            url: item.url,
            source: item.source || 'Alpha Vantage News',
            category,
            publishedAt: d.toISOString(),
            publishedAtIst: ist,
            relatedAsset,
            sentiment,
            impact,
            confirmedFactSummary: summary || 'Reported via Alpha Vantage News feed.',
            aiImpactExplanation: aiExplanation,
          });
        }
      }
    } catch {
      sourceStatus.alphavantage_news = false;
    }
  }

  const deduped = deduplicateNewsItems(collected).sort(
    (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
  );

  if (deduped.length > 0) {
    intelligenceCache = {
      items: deduped,
      sourceStatus,
      expiresAt: now + 5 * 60 * 1000,
    };
  }

  return { items: deduped, sourceStatus };
}
