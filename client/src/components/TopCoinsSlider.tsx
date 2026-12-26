import { memo, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { QuoteSnapshot } from '../types';
import { PriceDisplay } from './ui';

export interface TopCryptoCoinItem {
  symbol: string;
  ticker: 'BTC' | 'ETH' | 'BNB' | 'SOL' | 'XRP';
  name: string;
}

export const TOP_5_CRYPTO_COINS: readonly TopCryptoCoinItem[] = [
  { symbol: 'BTCUSDT', ticker: 'BTC', name: 'Bitcoin' },
  { symbol: 'ETHUSDT', ticker: 'ETH', name: 'Ethereum' },
  { symbol: 'BNBUSDT', ticker: 'BNB', name: 'Binance Coin' },
  { symbol: 'SOLUSDT', ticker: 'SOL', name: 'Solana' },
  { symbol: 'XRPUSDT', ticker: 'XRP', name: 'XRP' },
] as const;

interface TopCoinsSliderProps {
  selectedSymbol: string;
  quotesMap: Record<string, QuoteSnapshot>;
  showInr?: boolean;
  onSelectSymbol: (symbol: string) => void;
}

function CoinLogo({ ticker }: { ticker: TopCryptoCoinItem['ticker'] }) {
  switch (ticker) {
    case 'BTC':
      return (
        <span
          className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 shadow-xs"
          style={{ backgroundColor: '#F7931A', color: '#FFFFFF' }}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current">
            <path d="M14.7 11.4c.9-.5 1.4-1.3 1.2-2.4-.3-1.5-1.6-2-3.3-2.2V4.5h-1.4v2.2h-1.1V4.5H8.7v2.2H6.5v1.5h1c.6 0 .8.2.8.7v6.2c0 .4-.2.6-.7.6h-1V17h2.1v2.5h1.4V17h1.1v2.5h1.4V17c2.3-.1 3.9-.8 4.2-2.9.2-1.4-.4-2.2-1.8-2.7zm-4.5-3.3c1.1 0 2.6-.2 2.6 1.2 0 1.4-1.5 1.3-2.6 1.3V8.1zm0 7.4v-3.1c1.3 0 3-.2 3 1.5s-1.7 1.6-3 1.6z" />
          </svg>
        </span>
      );
    case 'ETH':
      return (
        <span
          className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 shadow-xs"
          style={{ backgroundColor: '#627EEA', color: '#FFFFFF' }}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current">
            <path d="M12 2.8L6.4 12.1 12 15.4l5.6-3.3L12 2.8zm0 14L6.4 13.5 12 21.2l5.6-7.7L12 16.8z" />
          </svg>
        </span>
      );
    case 'BNB':
      return (
        <span
          className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 shadow-xs"
          style={{ backgroundColor: '#F3BA2F', color: '#0F172A' }}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current">
            <path d="M12 4.2l3.8 3.8-2.2 2.2-1.6-1.6-1.6 1.6-2.2-2.2L12 4.2zm-5.6 5.6L8.6 12l-2.2 2.2L4.2 12l2.2-2.2zm11.2 0L19.8 12l-2.2 2.2L15.4 12l2.2-2.2zM12 19.8l-3.8-3.8 2.2-2.2 1.6 1.6 1.6-1.6 2.2 2.2L12 19.8zm0-9.6l1.8 1.8L12 13.8 10.2 12 12 10.2z" />
          </svg>
        </span>
      );
    case 'SOL':
      return (
        <span
          className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 shadow-xs"
          style={{
            background: 'linear-gradient(135deg, #14F195 0%, #9945FF 100%)',
            color: '#0F172A',
          }}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current">
            <path d="M6.5 7.5h11l-1.5 2H5l1.5-2zm0 3.7h11l-1.5 2H5l1.5-2zm0 3.8h11l-1.5 2H5l1.5-2z" />
          </svg>
        </span>
      );
    case 'XRP':
      return (
        <span
          className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 shadow-xs"
          style={{ backgroundColor: '#0EA5E9', color: '#FFFFFF' }}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current">
            <path d="M6.2 6h2.7l3.1 3.4L15.1 6h2.7l-4.4 4.8a2 2 0 01-2.8 0L6.2 6zm11.6 12h-2.7L12 14.6 8.9 18H6.2l4.4-4.8a2 2 0 012.8 0L17.8 18z" />
          </svg>
        </span>
      );
  }
}

function formatCoinPrice(q: QuoteSnapshot | undefined, showInr: boolean): {
  numeric: number | null;
  text: string;
} {
  if (!q || q.status !== 'LIVE') return { numeric: null, text: '—' };
  const useInr = showInr && q.inrPrice !== null && q.inrPrice !== undefined;
  const val = useInr ? q.inrPrice : q.price;
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return { numeric: null, text: '—' };
  }
  const prefix = useInr ? '₹' : '$';
  const maxDec = val < 0.01 ? 6 : val < 1 ? 4 : val < 100 ? 3 : 2;
  return {
    numeric: val,
    text: `${prefix}${val.toLocaleString(useInr ? 'en-IN' : 'en-US', {
      minimumFractionDigits: val >= 10 ? 2 : 0,
      maximumFractionDigits: maxDec,
    })}`,
  };
}

export const TopCoinsSlider = memo(function TopCoinsSlider({
  selectedSymbol,
  quotesMap,
  showInr = false,
  onSelectSymbol,
}: TopCoinsSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);

  function slideBy(dx: number) {
    trackRef.current?.scrollBy({ left: dx, behavior: 'smooth' });
  }

  return (
    <div
      data-testid="top-coins-slider"
      aria-label="Top 5 Crypto Coins Quick Slider"
      className="flex items-center gap-1.5 px-2.5 py-1.5 border-b tp-border tp-inset"
    >
      <button
        type="button"
        onClick={() => slideBy(-220)}
        aria-label="Scroll top coins left"
        className="tp-press h-7 w-6 shrink-0 inline-flex items-center justify-center rounded-md border tp-border tp-surface tp-muted hover:tp-text hover:border-sky-500/40 cursor-pointer"
      >
        <ChevronLeft className="w-3.5 h-3.5" />
      </button>

      <div
        ref={trackRef}
        role="listbox"
        aria-label="Top 5 Cryptocurrencies"
        className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto scroll-smooth py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {TOP_5_CRYPTO_COINS.map((coin) => {
          const quote = quotesMap[coin.symbol];
          const isSelected = selectedSymbol === coin.symbol;
          const pct = quote?.changePercent;
          const price = formatCoinPrice(quote, showInr);

          return (
            <button
              key={coin.symbol}
              type="button"
              role="option"
              aria-selected={isSelected}
              data-testid={`top-coin-slide-${coin.ticker}`}
              onClick={() => onSelectSymbol(coin.symbol)}
              className={`tp-press shrink-0 flex items-center gap-2 px-2.5 py-1 rounded-lg border text-left transition-all cursor-pointer ${
                isSelected
                  ? 'border-sky-500 bg-sky-500/14 ring-1 ring-sky-500/35 shadow-xs'
                  : 'tp-border tp-surface hover:border-sky-500/45 hover:bg-slate-500/5'
              }`}
            >
              <CoinLogo ticker={coin.ticker} />

              <div className="leading-tight">
                <div className="flex items-center gap-1">
                  <span className="text-[11px] font-mono font-bold tp-text">
                    {coin.ticker}
                  </span>
                  <span className="text-[10px] tp-dim hidden sm:inline whitespace-nowrap">
                    {coin.name}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[10px]">
                  <PriceDisplay
                    price={price.numeric}
                    formatted={price.text}
                    className="tp-text font-semibold"
                  />
                  {pct !== null && pct !== undefined && (
                    <span
                      className={`font-semibold tabular-nums ${
                        pct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {pct >= 0 ? '+' : ''}
                      {pct.toFixed(2)}%
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => slideBy(220)}
        aria-label="Scroll top coins right"
        className="tp-press h-7 w-6 shrink-0 inline-flex items-center justify-center rounded-md border tp-border tp-surface tp-muted hover:tp-text hover:border-sky-500/40 cursor-pointer"
      >
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );
});
