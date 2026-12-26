import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  Brain,
  CreditCard,
  FlaskConical,
  Globe2,
  Laptop,
  LayoutDashboard,
  LogOut,
  Moon,
  MoreVertical,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Radio,
  RefreshCw,
  ScanLine,
  Settings,
  ShieldCheck,
  Star,
  Sun,
  UserCircle2,
  Wallet,
  X,
} from 'lucide-react';
import { api, getApiUrl, getStoredSessionToken, getWebSocketUrl } from './api';
import { AdminSecurityView } from './components/AdminSecurityView';
import { AiAnalysisPanel } from './components/AiAnalysisPanel';
import { AlertsView } from './components/AlertsView';
import { AuthModal } from './components/AuthModal';
import { PremiumSubscriptionModal } from './components/PremiumSubscriptionModal';
import { BacktestView } from './components/BacktestView';
import { CryptoMarketSelector } from './components/CryptoMarketSelector';
import { MarketsDirectoryView } from './components/MarketsDirectoryView';
import { MarketScannerView } from './components/MarketScannerView';
import { NewsEventsView } from './components/NewsEventsView';
import { NotificationBell } from './components/NotificationBell';
import { PaperTradingView } from './components/PaperTradingView';
import { ProfileSettingsView } from './components/ProfileSettingsView';
import { SubscriptionsView } from './components/SubscriptionsView';
import { SidebarDrawer } from './components/SidebarDrawer';
import { TradeJournalView } from './components/TradeJournalView';
import { TradingChart } from './components/TradingChart';
import { IconButton, PriceDisplay, SearchInput } from './components/ui';
import { WatchlistView } from './components/WatchlistView';
import { useTheme } from './theme';
import { playAlertNotificationSound } from './utils/notificationSound';
import type { ChartDrawing } from './drawings/types';
import {
  DEFAULT_INDICATOR_CONFIGS,
  type IndicatorConfig,
  type IndicatorPreset,
} from './indicators/types';
import type {
  AiAnalysisResult,
  CandlesResponse,
  ChartOverlaysState,
  HistoricalRangePreset,
  IndicatorBundle,
  MarketCategory,
  MarketInstrument,
  NotificationPreferences,
  OhlcvBar,
  OrderBookSnapshot,
  QuoteSnapshot,
  SavedChartLayout,
  Timeframe,
  UserNotificationRecord,
  UserProfile,
} from './types';

type NavTab =
  | 'DASHBOARD'
  | 'MARKETS'
  | 'AI_ANALYSIS'
  | 'SCANNER'
  | 'NEWS'
  | 'BACKTESTING'
  | 'WATCHLIST'
  | 'ALERTS'
  | 'JOURNAL'
  | 'PAPER_TRADING'
  | 'SUBSCRIPTION'
  | 'SETTINGS'
  | 'ADMIN_SECURITY';

const MARKET_TABS: Array<{ id: MarketCategory; label: string }> = [
  { id: 'CRYPTO', label: 'Crypto' },
];

const LOCAL_LAYOUTS_KEY = 'tradepilot_guest_layouts_v1';
const LOCAL_DRAWINGS_PREFIX = 'tradepilot_drawings_v1_';
const LOCAL_INDICATORS_KEY = 'tradepilot_active_indicators_v1';
const LOCAL_PRESETS_KEY = 'tradepilot_indicator_presets_v1';
const LOCAL_AI_STATE_KEY = 'tradepilot_ai_state_v1';
const LOCAL_ACTIVE_ALERTS_KEY = 'tradepilot_guest_active_alerts_v1';
const ALL_TFS: Timeframe[] = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h'];

interface ChartActiveAlert {
  id: string;
  symbol: string;
  threshold: number;
  referencePrice?: number | null;
}

function readGuestActiveAlerts(): Record<string, ChartActiveAlert> {
  try {
    const raw = localStorage.getItem(LOCAL_ACTIVE_ALERTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ChartActiveAlert>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeGuestActiveAlerts(map: Record<string, ChartActiveAlert>): void {
  try {
    localStorage.setItem(LOCAL_ACTIVE_ALERTS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

interface SymbolAiPersistedEntry {
  analysis: AiAnalysisResult | null;
  drawingsActive: boolean;
  showLevels: boolean;
  showTp1: boolean;
  showTp2: boolean;
  showSl: boolean;
  showBoxes: boolean;
}

interface PersistedAiStore {
  autoHideMs: number;
  bySymbol: Record<string, SymbolAiPersistedEntry>;
}

function getAiStoreKey(symbol: string, timeframe: Timeframe): string {
  return `${symbol.trim().toUpperCase()}|${timeframe}`;
}

function findSavedAiEntry(
  store: PersistedAiStore,
  symbol: string,
  timeframe: Timeframe
): SymbolAiPersistedEntry | undefined {
  const exact = store.bySymbol[getAiStoreKey(symbol, timeframe)];
  if (exact) return exact;
  const legacy = store.bySymbol[symbol.trim().toUpperCase()];
  if (legacy?.analysis?.timeframe === timeframe) return legacy;
  return undefined;
}

function readPersistedAiStore(): PersistedAiStore {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_AI_STATE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        autoHideMs: typeof raw.autoHideMs === 'number' ? raw.autoHideMs : 0,
        bySymbol: raw.bySymbol && typeof raw.bySymbol === 'object' ? raw.bySymbol : {},
      };
    }
  } catch {
    // Ignore storage read failure
  }
  return { autoHideMs: 0, bySymbol: {} };
}

function writePersistedAiStore(store: PersistedAiStore): void {
  try {
    const keys = Object.keys(store.bySymbol);
    const trimmedStore: PersistedAiStore =
      keys.length > 30
        ? {
          autoHideMs: store.autoHideMs,
          bySymbol: Object.fromEntries(keys.slice(-30).map((k) => [k, store.bySymbol[k]])),
        }
        : store;
    localStorage.setItem(LOCAL_AI_STATE_KEY, JSON.stringify(trimmedStore));
  } catch {
    // Ignore quota failure
  }
}

const LiveFreshnessBadge = memo(function LiveFreshnessBadge({
  wsConnected,
  wsStatus,
  marketDataStatus,
  marketStatusReason,
  quoteStatus,
  latestUpdateIso,
}: {
  wsConnected: boolean;
  wsStatus: 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED';
  marketDataStatus: 'CONNECTING' | 'LIVE' | 'UNAVAILABLE';
  marketStatusReason: string | null;
  quoteStatus: string | undefined;
  latestUpdateIso: string | null;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 2000);
    return () => clearInterval(t);
  }, []);

  const freshnessSeconds = latestUpdateIso
    ? Math.max(0, Math.floor((nowMs - new Date(latestUpdateIso).getTime()) / 1000))
    : null;

  let label = 'Connecting';
  let tone = 'bg-amber-500/10 border-amber-500/30 text-amber-500';

  if (wsStatus === 'CONNECTING') {
    label = 'Connecting';
    tone = 'bg-amber-500/10 border-amber-500/30 text-amber-500';
  } else if (wsStatus === 'RECONNECTING') {
    label = 'Reconnecting';
    tone = 'bg-amber-500/10 border-amber-500/30 text-amber-500';
  } else if (!wsConnected || wsStatus === 'DISCONNECTED') {
    label = 'Disconnected';
    tone = 'bg-rose-500/10 border-rose-500/30 text-rose-500';
  } else if (
    marketDataStatus === 'UNAVAILABLE' ||
    quoteStatus === 'UNAVAILABLE'
  ) {
    label = 'Market Data Unavailable';
    tone = 'bg-rose-500/10 border-rose-500/30 text-rose-500';
  } else if (quoteStatus === 'UNCONFIGURED_LICENSED_FEED') {
    label = 'KEY REQ.';
    tone = 'bg-amber-500/10 border-amber-500/30 text-amber-500';
  } else if (marketDataStatus === 'CONNECTING' || !quoteStatus) {
    label = 'Connecting';
    tone = 'bg-amber-500/10 border-amber-500/30 text-amber-500';
  } else if (quoteStatus !== 'LIVE') {
    label = 'Market Data Unavailable';
    tone = 'bg-rose-500/10 border-rose-500/30 text-rose-500';
  } else if (freshnessSeconds !== null && freshnessSeconds > 15) {
    label = `Connected · DELAYED (${freshnessSeconds}s)`;
    tone = 'bg-amber-500/10 border-amber-500/30 text-amber-500';
  } else {
    label = `Connected (${freshnessSeconds ?? 0}s)`;
    tone = 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500';
  }

  return (
    <div
      title={marketStatusReason || undefined}
      className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-mono border ${tone}`}
    >
      <Radio className="w-3 h-3" />
      {label}
    </div>
  );
});

export function App() {
  const { preference, setPreference } = useTheme();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [premiumModalOpen, setPremiumModalOpen] = useState(false);

  const [activeNav, setActiveNav] = useState<NavTab>('DASHBOARD');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Collapsible Dashboard panels
  const [showWatchlistPanel, setShowWatchlistPanel] = useState(false);
  const [showAiPanel, setShowAiPanel] = useState(true);
  const [showNewsPanel, setShowNewsPanel] = useState(true);
  const [rightTab, setRightTab] = useState<'AI' | 'BOOK'>('AI');
  const [quotesLoading, setQuotesLoading] = useState(true);

  // Market & Symbol state
  const [catalog, setCatalog] = useState<MarketInstrument[]>([]);
  const [quotesMap, setQuotesMap] = useState<Record<string, QuoteSnapshot>>({});
  const [quotesError, setQuotesError] = useState<string | null>(null);
  const [marketCategory, setMarketCategory] = useState<MarketCategory>('CRYPTO');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>('1h');
  const [historicalRange, setHistoricalRange] = useState<HistoricalRangePreset>('1Y');
  const [loadingOlderHistory, setLoadingOlderHistory] = useState(false);
  const [showInrForCrypto, setShowInrForCrypto] = useState(false);
  const [watchlistFilterOnly, setWatchlistFilterOnly] = useState(false);

  // Top Search Symbol Selector
  const [topSearch, setTopSearch] = useState('');
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Chart Overlays, Oscillator & Saved Layouts
  const [overlays, setOverlays] = useState<ChartOverlaysState>({
    ema9: true,
    ema21: true,
    sma50: false,
    bollinger: false,
    vwap: false,
  });
  const [oscillator, setOscillator] = useState<'RSI' | 'MACD' | 'NONE'>('RSI');
  const [layouts, setLayouts] = useState<SavedChartLayout[]>([]);
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [indicatorConfigs, setIndicatorConfigs] = useState<IndicatorConfig[]>(
    DEFAULT_INDICATOR_CONFIGS
  );
  const [indicatorPresets, setIndicatorPresets] = useState<IndicatorPreset[]>([]);
  const drawingsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDrawingsRef = useRef<{ symbol: string; drawings: ChartDrawing[] } | null>(null);
  const symbolReqIdRef = useRef<number>(0);
  const symbolAbortRef = useRef<AbortController | null>(null);
  const lastQuoteRefreshAtRef = useRef<number>(0);
  const indicatorsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Candles, Indicators & OrderBook
  const [candles, setCandles] = useState<CandlesResponse | null>(null);
  const [liveBarUpdate, setLiveBarUpdate] = useState<{
    symbol: string;
    timeframe: Timeframe;
    bar: OhlcvBar;
    lastUpdated: string;
  } | null>(null);
  const [indicators, setIndicators] = useState<IndicatorBundle | null>(null);
  const [orderBook, setOrderBook] = useState<OrderBookSnapshot | null>(null);
  const initialAiStore = readPersistedAiStore();
  const initialSymAi = findSavedAiEntry(initialAiStore, 'BTCUSDT', '1h');
  const [aiAnalysis, setAiAnalysis] = useState<AiAnalysisResult | null>(initialSymAi?.analysis ?? null);
  const [aiDrawingsActive, setAiDrawingsActive] = useState<boolean>(initialSymAi?.drawingsActive ?? true);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiNeedsUpgrade, setAiNeedsUpgrade] = useState(false);
  const [showAiLevels, setShowAiLevels] = useState<boolean>(initialSymAi?.showLevels ?? true);
  const [showAiTp1, setShowAiTp1] = useState<boolean>(initialSymAi?.showTp1 ?? true);
  const [showAiTp2, setShowAiTp2] = useState<boolean>(initialSymAi?.showTp2 ?? true);
  const [showAiSl, setShowAiSl] = useState<boolean>(initialSymAi?.showSl ?? true);
  const [showAiBoxes, setShowAiBoxes] = useState<boolean>(initialSymAi?.showBoxes ?? true);
  const [aiAutoHideMs, setAiAutoHideMs] = useState<number>(initialAiStore.autoHideMs);
  const [aiAnalysisRunSeq, setAiAnalysisRunSeq] = useState<number>(0);
  const [aiDrawingNotice, setAiDrawingNotice] = useState<string | null>(null);
  const [focusTimestamp, setFocusTimestamp] = useState<number | null>(null);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);

  // Watchlist & WebSocket
  const [watchlist, setWatchlist] = useState<Set<string>>(new Set());
  const [wsConnected, setWsConnected] = useState(false);
  const [wsStatus, setWsStatus] = useState<'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED'>('CONNECTING');
  const [marketDataStatus, setMarketDataStatus] = useState<'CONNECTING' | 'LIVE' | 'UNAVAILABLE'>('CONNECTING');
  const [marketStatusReason, setMarketStatusReason] = useState<string | null>(null);
  const [wsAttempt, setWsAttempt] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const selectedSymbolRef = useRef(selectedSymbol);
  const timeframeRef = useRef(timeframe);
  const lastSentSubRef = useRef<string | null>(null);
  selectedSymbolRef.current = selectedSymbol;
  timeframeRef.current = timeframe;
  const [alertToast, setAlertToast] = useState<{ title: string; message: string } | null>(null);
  const [notifications, setNotifications] = useState<UserNotificationRecord[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPreferences | null>(null);
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  const handledAlertEventIdsRef = useRef<Set<string>>(new Set());
  const [activeAlertsBySymbol, setActiveAlertsBySymbol] = useState<Record<string, ChartActiveAlert>>(
    () => readGuestActiveAlerts()
  );

  function clearActiveAlertFromState(symbolToClear: string) {
    setActiveAlertsBySymbol((prev) => {
      if (!prev[symbolToClear]) return prev;
      const next = { ...prev };
      delete next[symbolToClear];
      if (!user) writeGuestActiveAlerts(next);
      return next;
    });
  }

  function handleIncomingNotification(
    incoming: UserNotificationRecord,
    soundEnabled: boolean
  ) {
    if (seenNotificationIdsRef.current.has(incoming.id)) return;
    seenNotificationIdsRef.current.add(incoming.id);
    if (incoming.alertEventId) {
      handledAlertEventIdsRef.current.add(incoming.alertEventId);
    }
    if (incoming.symbol) {
      clearActiveAlertFromState(incoming.symbol);
    }
    setNotifications((prev) => {
      if (prev.some((n) => n.id === incoming.id)) return prev;
      return [incoming, ...prev].slice(0, 50);
    });
    if (!incoming.isRead) {
      setUnreadNotifications((c) => c + 1);
    }
    setAlertToast({
      title: incoming.title || 'Price Alert Triggered',
      message: incoming.message,
    });
    setTimeout(() => setAlertToast(null), 8000);
    if (soundEnabled) {
      void playAlertNotificationSound();
    }
  }

  function sendCandleSubscription(ws: WebSocket | null, symbol: string, tf: Timeframe) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const key = `${symbol}|${tf}`;
    if (lastSentSubRef.current === key) return;
    ws.send(JSON.stringify({ type: 'SUBSCRIBE_CANDLE', symbol, timeframe: tf }));
    lastSentSubRef.current = key;
  }

  async function refreshUser() {
    try {
      const res = await api.me();
      setUser(res.user);
      const [wl, lay, indCfg, notifRes, alertsRes] = await Promise.all([
        api.getWatchlist(),
        api.getLayouts(),
        api.getIndicatorConfigs(),
        api.getNotifications(40).catch(() => null),
        api.getAlerts().catch(() => null),
      ]);
      setWatchlist(new Set(wl.items.map((i) => i.symbol)));
      setLayouts(lay.layouts);
      setIndicatorConfigs(Array.isArray(indCfg.active) ? indCfg.active : []);
      setIndicatorPresets(indCfg.presets);
      if (alertsRes) {
        const nextMap: Record<string, ChartActiveAlert> = {};
        for (const a of alertsRes.alerts) {
          if (a.status === 'active' && !nextMap[a.symbol]) {
            nextMap[a.symbol] = {
              id: a.id,
              symbol: a.symbol,
              threshold: a.threshold,
              referencePrice: a.reference_price ?? null,
            };
          }
        }
        setActiveAlertsBySymbol(nextMap);
      }
      if (notifRes) {
        seenNotificationIdsRef.current = new Set(notifRes.notifications.map((n) => n.id));
        setNotifications(notifRes.notifications);
        setUnreadNotifications(notifRes.unreadCount);
        setNotificationPrefs(notifRes.preferences);
      }
    } catch {
      setUser(null);
      seenNotificationIdsRef.current.clear();
      setNotifications([]);
      setUnreadNotifications(0);
      setNotificationPrefs(null);
      setActiveAlertsBySymbol(readGuestActiveAlerts());
      try {
        const guestLayouts = JSON.parse(localStorage.getItem(LOCAL_LAYOUTS_KEY) || '[]');
        setLayouts(Array.isArray(guestLayouts) ? guestLayouts : []);
      } catch {
        setLayouts([]);
      }
      try {
        const guestInd = JSON.parse(localStorage.getItem(LOCAL_INDICATORS_KEY) || 'null');
        setIndicatorConfigs(Array.isArray(guestInd) ? guestInd : []);
        const guestPresets = JSON.parse(localStorage.getItem(LOCAL_PRESETS_KEY) || '[]');
        if (Array.isArray(guestPresets)) setIndicatorPresets(guestPresets);
      } catch {
        setIndicatorConfigs([]);
      }
    }
  }

  async function refreshQuotes() {
    lastQuoteRefreshAtRef.current = Date.now();
    setQuotesLoading(true);
    setQuotesError(null);
    try {
      const res = await api.getQuotes('CRYPTO');
      const next: Record<string, QuoteSnapshot> = {};
      let hasLive = false;
      for (const q of res.quotes) {
        if (q.market === 'CRYPTO') {
          next[q.symbol] = q;
          if (q.status === 'LIVE') hasLive = true;
        }
      }
      setQuotesMap(next);
      if (hasLive) {
        setMarketDataStatus((prev) => (prev === 'UNAVAILABLE' ? 'LIVE' : prev));
        setMarketStatusReason(null);
      } else {
        setMarketDataStatus('UNAVAILABLE');
        setMarketStatusReason('Market Data Unavailable: No live crypto quotes returned.');
      }
    } catch (err) {
      setMarketDataStatus('UNAVAILABLE');
      const msg = err instanceof Error ? err.message : 'Failed to fetch market quotes.';
      setMarketStatusReason(msg);
      setQuotesError(msg);
    } finally {
      setQuotesLoading(false);
    }
  }

  async function loadSymbolDetails(
    symbol: string,
    tf: Timeframe,
    range: HistoricalRangePreset = historicalRange
  ) {
    if (symbolAbortRef.current) {
      symbolAbortRef.current.abort();
    }
    const abortCtrl = new AbortController();
    symbolAbortRef.current = abortCtrl;
    const reqId = ++symbolReqIdRef.current;
    setChartLoading(true);
    setChartError(null);
    setCandles((prev) => (prev && prev.symbol === symbol ? prev : null));
    setIndicators((prev) => (prev && candles?.symbol === symbol ? prev : null));
    setOrderBook((prev) => (prev && prev.symbol === symbol ? prev : null));
    setLiveBarUpdate(null);
    try {
      const [cRes, indSettled, obSettled] = await Promise.all([
        api.getCandles(symbol, tf, { range, signal: abortCtrl.signal }),
        Promise.allSettled([api.getIndicators(symbol, tf, abortCtrl.signal)]).then((r) => r[0]),
        Promise.allSettled([api.getOrderBook(symbol, abortCtrl.signal)]).then((r) => r[0]),
      ]);
      if (abortCtrl.signal.aborted || reqId !== symbolReqIdRef.current) return;
      setCandles(cRes);
      setIndicators(indSettled.status === 'fulfilled' ? indSettled.value.bundle : null);
      setOrderBook(obSettled.status === 'fulfilled' ? obSettled.value : null);
      if (cRes.status !== 'LIVE' || cRes.bars.length === 0) {
        setMarketDataStatus('UNAVAILABLE');
        const reason =
          cRes.message || 'Market Data Unavailable: Empty historical candle response.';
        setMarketStatusReason(reason);
        setChartError(reason);
      } else {
        setMarketDataStatus((prev) => (prev === 'UNAVAILABLE' ? 'LIVE' : prev));
        setMarketStatusReason(null);
      }
    } catch (err) {
      if (
        abortCtrl.signal.aborted ||
        reqId !== symbolReqIdRef.current ||
        (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === 'REQUEST_ABORTED')
      ) {
        return;
      }
      setCandles(null);
      setIndicators(null);
      setOrderBook(null);
      const reason = err instanceof Error ? err.message : 'Unable to load chart candles.';
      setMarketDataStatus('UNAVAILABLE');
      setMarketStatusReason(reason);
      setChartError(reason);
    } finally {
      if (reqId === symbolReqIdRef.current) {
        setChartLoading(false);
      }
    }
  }

  async function handleLoadOlderHistory(beforeTimeSec: number) {
    if (loadingOlderHistory || !candles || candles.status !== 'LIVE') return;
    setLoadingOlderHistory(true);
    try {
      const older = await api.getCandles(selectedSymbol, timeframe, {
        limit: 12000,
        beforeTime: beforeTimeSec,
      });
      if (older.status === 'LIVE' && older.bars.length > 0) {
        setCandles((prev) => {
          if (!prev || prev.symbol !== selectedSymbol || prev.timeframe !== timeframe) return prev;
          const byTime = new Map<number, OhlcvBar>();
          for (const b of older.bars) byTime.set(b.time, b);
          for (const b of prev.bars) byTime.set(b.time, b);
          const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
          return {
            ...prev,
            bars: merged,
            historicalCoverage: {
              requestedRange: historicalRange,
              requestedStartSec: prev.historicalCoverage?.requestedStartSec,
              earliestTimestamp: merged[0]?.time ?? null,
              latestTimestamp: merged[merged.length - 1]?.time ?? null,
              barsCount: merged.length,
              hasMoreHistory: Boolean(older.historicalCoverage?.hasMoreHistory),
              partialCoverage: prev.historicalCoverage?.partialCoverage,
              batchesFetched:
                (prev.historicalCoverage?.batchesFetched ?? 0) +
                (older.historicalCoverage?.batchesFetched ?? 0),
              gapCount: prev.historicalCoverage?.gapCount,
              advisory: prev.historicalCoverage?.advisory ?? older.historicalCoverage?.advisory,
              coverageNote: `Loaded ${merged.length.toLocaleString()} real ${timeframe} candles (${new Date(
                merged[0].time * 1000
              )
                .toISOString()
                .slice(0, 10)} → ${new Date(merged[merged.length - 1].time * 1000)
                  .toISOString()
                  .slice(0, 10)}).`,
            },
          };
        });
      }
    } finally {
      setLoadingOlderHistory(false);
    }
  }

  async function handleRunAiAnalysis() {
    if (aiLoading) return;
    if (!user) {
      setAuthModalOpen(true);
      return;
    }
    const credits = user.subscription.credits;
    const isAdminUser = user.role === 'admin' || credits?.mode === 'ADMIN_UNLIMITED';
    if (!isAdminUser && credits && !credits.canRunAnalysis) {
      setAiError(
        credits.blockedReason ||
        'Free AI Analyses Used: 10 / 10 (Remaining: 0). Upgrade to Monthly (₹1,999) or Yearly (₹23,599) to continue.'
      );
      setAiNeedsUpgrade(credits.mode === 'EXHAUSTED_FREE');
      if (credits.mode === 'EXHAUSTED_FREE') {
        setPremiumModalOpen(true);
      }
      setShowAiPanel(true);
      setRightTab('AI');
      return;
    }

    setAiLoading(true);
    setAiError('');
    setAiNeedsUpgrade(false);
    setShowAiPanel(true);
    setRightTab('AI');

    const reqSymbol = selectedSymbol;
    const reqTimeframe = timeframe;
    const requestId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    try {
      const res = await api.analyzeMarket(reqSymbol, reqTimeframe, requestId);
      const store = readPersistedAiStore();
      store.bySymbol[getAiStoreKey(reqSymbol, reqTimeframe)] = {
        analysis: res.analysis,
        drawingsActive: true,
        showLevels: true,
        showTp1: true,
        showTp2: true,
        showSl: true,
        showBoxes: true,
      };
      writePersistedAiStore(store);

      if (selectedSymbolRef.current === reqSymbol && timeframeRef.current === reqTimeframe) {
        setAiAnalysis(res.analysis);
        setAiDrawingsActive(true);
        setShowAiLevels(true);
        setShowAiTp1(true);
        setShowAiTp2(true);
        setShowAiSl(true);
        setShowAiBoxes(true);
        setAiDrawingNotice(null);
        setAiAnalysisRunSeq((n) => n + 1);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to run AI analysis.';
      setAiError(msg);
      if (msg.toLowerCase().includes('subscribe') || msg.toLowerCase().includes('lifetime free')) {
        setAiNeedsUpgrade(true);
        if (user.role !== 'admin') {
          setPremiumModalOpen(true);
        }
      }
    } finally {
      setAiLoading(false);
      refreshUser();
    }
  }

  useEffect(() => {
    refreshUser();
    api
      .getCatalog()
      .then((res) =>
        setCatalog(res.instruments.filter((inst) => inst.market === 'CRYPTO'))
      )
      .catch(() => { });
    refreshQuotes();
  }, []);

  useEffect(() => {
    loadSymbolDetails(selectedSymbol, timeframe, historicalRange);
    sendCandleSubscription(wsRef.current, selectedSymbol, timeframe);
  }, [selectedSymbol, timeframe, historicalRange, user?.id]);

  // Load persisted drawings per symbol (DB when authenticated, localStorage fallback)
  useEffect(() => {
    let active = true;
    // Immediately reflect local cached drawings for the newly selected symbol so zero previous-coin drawings flash
    try {
      const immediateRaw = localStorage.getItem(`${LOCAL_DRAWINGS_PREFIX}${selectedSymbol}`);
      const immediateParsed = immediateRaw ? JSON.parse(immediateRaw) : [];
      setDrawings(Array.isArray(immediateParsed) ? immediateParsed : []);
    } catch {
      setDrawings([]);
    }

    async function loadDrawings() {
      if (user) {
        try {
          const res = await api.getDrawings(selectedSymbol);
          if (active) setDrawings(res.drawings);
          return;
        } catch {
          // Fall back to local
        }
      }
    }
    loadDrawings();
    return () => {
      active = false;
    };
  }, [selectedSymbol, user?.id]);

  function handleDrawingsChange(next: ChartDrawing[]) {
    setDrawings(next);
    try {
      localStorage.setItem(`${LOCAL_DRAWINGS_PREFIX}${selectedSymbol}`, JSON.stringify(next));
    } catch {
      // Ignore storage quota
    }
    if (user) {
      if (drawingsSaveTimerRef.current) clearTimeout(drawingsSaveTimerRef.current);
      const targetSym = selectedSymbol;
      pendingDrawingsRef.current = { symbol: targetSym, drawings: next };
      drawingsSaveTimerRef.current = setTimeout(() => {
        pendingDrawingsRef.current = null;
        api.saveDrawings(targetSym, next).catch(() => { });
      }, 300);
    }
  }

  // Close top search dropdown on outside click
  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // WebSocket live stream with exponential backoff (no 2s App-level timer re-rendering charts)
  const [remoteSearchResults, setRemoteSearchResults] = useState<MarketInstrument[] | null>(null);

  useEffect(() => {
    const q = topSearch.trim();
    if (!q) {
      setRemoteSearchResults(null);
      return;
    }
    const t = setTimeout(() => {
      api
        .searchMarkets(q, 'CRYPTO')
        .then((res) =>
          setRemoteSearchResults(res.instruments.filter((inst) => inst.market === 'CRYPTO'))
        )
        .catch(() => setRemoteSearchResults(null));
    }, 180);
    return () => clearTimeout(t);
  }, [topSearch]);

  useEffect(() => {
    const wsUrl = getWebSocketUrl();
    let ws: WebSocket | null = null;
    let connectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let wsFlushRafId: number | null = null;
    const pendingQuotePatches: Record<string, QuoteSnapshot> = {};
    let hasPendingQuotes = false;
    let pendingCandle: {
      symbol: string;
      timeframe: Timeframe;
      bar: OhlcvBar;
      lastUpdated: string;
    } | null = null;
    let attempt = 0;
    let disposed = false;
    let lastServerActivity = Date.now();
    let healthAbortController: AbortController | null = null;
    let isConnectingAttempt = false;

    function scheduleReconnect(reason: string) {
      if (disposed) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setWsStatus('DISCONNECTED');
        return;
      }
      const baseDelay = Math.min(30000, Math.pow(2, Math.min(attempt, 4)) * 1000 + 500);
      const jitter = Math.floor(Math.random() * 400);
      const delayMs = baseDelay + jitter;
      attempt += 1;
      setWsStatus('RECONNECTING');
      console.warn(`[TradePilot WS] ${reason}; reconnecting in ${delayMs}ms (attempt ${attempt})`);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        void connect();
      }, delayMs);
    }

    async function isBackendHealthy(): Promise<boolean> {
      if (healthAbortController) {
        healthAbortController.abort();
      }
      const controller = new AbortController();
      healthAbortController = controller;
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(getApiUrl('/health'), {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) return false;
        const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        return Boolean(data?.ok);
      } catch {
        return false;
      } finally {
        clearTimeout(timeoutId);
        if (healthAbortController === controller) {
          healthAbortController = null;
        }
      }
    }

    function stopTimers() {
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    }

    async function connect() {
      if (disposed || isConnectingAttempt) return;
      if (
        wsRef.current &&
        (wsRef.current.readyState === WebSocket.OPEN ||
          wsRef.current.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }

      setWsStatus(attempt > 0 ? 'RECONNECTING' : 'CONNECTING');
      isConnectingAttempt = true;
      try {
        const healthy = await isBackendHealthy();
        if (disposed) return;
        if (!healthy) {
          setWsConnected(false);
          scheduleReconnect('Backend /api/health not ready');
          return;
        }

        if (
          wsRef.current &&
          (wsRef.current.readyState === WebSocket.OPEN ||
            wsRef.current.readyState === WebSocket.CONNECTING)
        ) {
          return;
        }

        const socket = new WebSocket(wsUrl);
        ws = socket;
        wsRef.current = socket;

        socket.onopen = () => {
          if (disposed) {
            socket.close(1000, 'Client unmounted');
            return;
          }
          const wasReconnect = attempt > 0;
          attempt = 0;
          lastServerActivity = Date.now();
          lastSentSubRef.current = null;
          setWsConnected(true);
          setWsStatus('CONNECTED');
          console.info(`[TradePilot WS] Connected (${wsUrl})${wasReconnect ? ' [reconnected]' : ''}`);

          const sessionToken = getStoredSessionToken();
          if (sessionToken) {
            socket.send(JSON.stringify({ type: 'AUTH', token: sessionToken }));
          }

          const activeSym = selectedSymbolRef.current;
          const activeTf = timeframeRef.current;
          sendCandleSubscription(socket, activeSym, activeTf);

          if (heartbeatTimer) clearInterval(heartbeatTimer);
          heartbeatTimer = setInterval(() => {
            if (disposed || socket.readyState !== WebSocket.OPEN) return;
            if (Date.now() - lastServerActivity > 65000) {
              console.warn('[TradePilot WS] Heartbeat timeout; recycling connection.');
              socket.close(4000, 'Heartbeat timeout');
              return;
            }
            socket.send(JSON.stringify({ type: 'PING' }));
          }, 25000);

          if (wasReconnect) {
            void refreshQuotes();
            // Reconcile missed recent candles via REST without resetting zoom or drawings
            api
              .getCandles(activeSym, activeTf, { limit: 60 })
              .then((fresh) => {
                if (disposed || fresh.status !== 'LIVE' || fresh.bars.length === 0) return;
                setCandles((prev) => {
                  if (!prev || prev.symbol !== fresh.symbol || prev.timeframe !== fresh.timeframe) {
                    return prev;
                  }
                  const byTime = new Map<number, OhlcvBar>();
                  for (const b of prev.bars) byTime.set(b.time, b);
                  for (const b of fresh.bars) byTime.set(b.time, b);
                  const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
                  return { ...prev, bars: merged, lastUpdated: fresh.lastUpdated };
                });
              })
              .catch(() => { });
          }
        };

        socket.onclose = (evt) => {
          if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
          }
          if (wsRef.current === socket) {
            wsRef.current = null;
            lastSentSubRef.current = null;
          }
          setWsConnected(false);
          setWsStatus('DISCONNECTED');
          if (disposed) return;

          scheduleReconnect(`Closed (code=${evt.code})`);
        };

        socket.onerror = () => {
          if (disposed) return;
          setWsConnected(false);
          setWsStatus('DISCONNECTED');
          console.warn('[TradePilot WS] Socket error encountered.');
        };

        socket.onmessage = (evt) => {
          lastServerActivity = Date.now();
          try {
            const msg = JSON.parse(evt.data) as {
              type: string;
              status?: 'CONNECTING' | 'LIVE' | 'UNAVAILABLE';
              reason?: string | null;
              quotes?: QuoteSnapshot[];
              symbol?: string;
              timeframe?: Timeframe;
              bar?: OhlcvBar;
              bars?: OhlcvBar[];
              lastUpdated?: string;
              event?: { id?: string; symbol?: string; message: string };
              notification?: UserNotificationRecord;
              soundEnabled?: boolean;
            };
            if (msg.type === 'HEARTBEAT' || msg.type === 'PONG' || msg.type === 'WELCOME') {
              return;
            }
            if (msg.type === 'MARKET_STATUS' && msg.status) {
              setMarketDataStatus(msg.status);
              setMarketStatusReason(msg.reason ?? null);
              return;
            }
            if (msg.type === 'QUOTES_UPDATE' && msg.quotes) {
              setMarketDataStatus('LIVE');
              setMarketStatusReason(null);
              for (const q of msg.quotes) {
                pendingQuotePatches[q.symbol] = q;
              }
              hasPendingQuotes = true;
              if (wsFlushRafId === null) {
                wsFlushRafId = requestAnimationFrame(() => {
                  wsFlushRafId = null;
                  if (disposed) return;
                  if (hasPendingQuotes) {
                    hasPendingQuotes = false;
                    const batch = { ...pendingQuotePatches };
                    for (const k of Object.keys(pendingQuotePatches)) delete pendingQuotePatches[k];
                    setQuotesMap((prev) => ({ ...prev, ...batch }));
                  }
                  if (pendingCandle) {
                    const nextBar = pendingCandle;
                    pendingCandle = null;
                    setLiveBarUpdate(nextBar);
                  }
                });
              }
            } else if (msg.type === 'CANDLE_UPDATE' && msg.symbol && msg.timeframe && msg.bar) {
              setMarketDataStatus('LIVE');
              setMarketStatusReason(null);
              pendingCandle = {
                symbol: msg.symbol,
                timeframe: msg.timeframe,
                bar: msg.bar,
                lastUpdated: msg.lastUpdated || new Date().toISOString(),
              };
              if (wsFlushRafId === null) {
                wsFlushRafId = requestAnimationFrame(() => {
                  wsFlushRafId = null;
                  if (disposed) return;
                  if (hasPendingQuotes) {
                    hasPendingQuotes = false;
                    const batch = { ...pendingQuotePatches };
                    for (const k of Object.keys(pendingQuotePatches)) delete pendingQuotePatches[k];
                    setQuotesMap((prev) => ({ ...prev, ...batch }));
                  }
                  if (pendingCandle) {
                    const nextBar = pendingCandle;
                    pendingCandle = null;
                    setLiveBarUpdate(nextBar);
                  }
                });
              }
            } else if (
              msg.type === 'WS_RECONCILED' &&
              msg.symbol &&
              msg.timeframe &&
              Array.isArray(msg.bars) &&
              msg.bars.length > 0
            ) {
              const sym = msg.symbol;
              const tf = msg.timeframe;
              const incomingBars = msg.bars;
              setCandles((prev) => {
                if (!prev || prev.symbol !== sym || prev.timeframe !== tf) return prev;
                const byTime = new Map<number, OhlcvBar>();
                for (const b of prev.bars) byTime.set(b.time, b);
                for (const b of incomingBars) byTime.set(b.time, b);
                return {
                  ...prev,
                  bars: Array.from(byTime.values()).sort((a, b) => a.time - b.time),
                  lastUpdated: msg.lastUpdated || new Date().toISOString(),
                };
              });
            } else if (msg.type === 'NOTIFICATION' && msg.notification) {
              handleIncomingNotification(msg.notification, msg.soundEnabled !== false);
            } else if (msg.type === 'ALERT_TRIGGERED' && msg.event) {
              if (msg.event.symbol) {
                clearActiveAlertFromState(msg.event.symbol);
              }
              const evtId = msg.event.id;
              if (!evtId || !handledAlertEventIdsRef.current.has(evtId)) {
                if (evtId) handledAlertEventIdsRef.current.add(evtId);
                setAlertToast({
                  title: 'Price Alert Triggered',
                  message: msg.event.message,
                });
                setTimeout(() => setAlertToast(null), 8000);
              }
            }
          } catch {
            // Ignore malformed WS message
          }
        };
      } finally {
        isConnectingAttempt = false;
      }
    }

    function handleVisibilityOrOnline() {
      if (disposed) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      const activeSocket = wsRef.current;
      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        activeSocket.send(JSON.stringify({ type: 'PING' }));
        lastSentSubRef.current = null;
        sendCandleSubscription(activeSocket, selectedSymbolRef.current, timeframeRef.current);
        if (Date.now() - lastQuoteRefreshAtRef.current >= 4000) {
          void refreshQuotes();
        }
        return;
      }

      if (!isConnectingAttempt && (!activeSocket || activeSocket.readyState !== WebSocket.CONNECTING)) {
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        attempt = 0;
        setWsStatus('RECONNECTING');
        void connect();
      }
    }

    function handleOffline() {
      if (disposed) return;
      stopTimers();
      setWsConnected(false);
      setWsStatus('DISCONNECTED');
      if (wsRef.current) {
        wsRef.current.close(4001, 'Browser offline');
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityOrOnline);
    window.addEventListener('online', handleVisibilityOrOnline);
    window.addEventListener('offline', handleOffline);

    // Small defer prevents React 19 StrictMode dev double-mount from aborting mid-handshake (ECONNABORTED/ECONNRESET)
    connectTimer = setTimeout(() => {
      void connect();
    }, 60);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
      window.removeEventListener('online', handleVisibilityOrOnline);
      window.removeEventListener('offline', handleOffline);
      stopTimers();
      if (wsFlushRafId !== null) {
        cancelAnimationFrame(wsFlushRafId);
        wsFlushRafId = null;
      }
      if (healthAbortController) {
        healthAbortController.abort();
        healthAbortController = null;
      }
      lastSentSubRef.current = null;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close(1000, 'Client cleanup');
      }
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };
  }, [user?.id, wsAttempt]);

  const topSearchMatches = useMemo(() => {
    if (remoteSearchResults) return remoteSearchResults.filter((c) => c.market === 'CRYPTO');
    const q = topSearch.trim().toLowerCase();
    const cryptoCatalog = catalog.filter((c) => c.market === 'CRYPTO');
    if (!q) return cryptoCatalog.slice(0, 10);
    return cryptoCatalog.filter(
      (c) =>
        c.symbol.toLowerCase().includes(q) ||
        c.displayName.toLowerCase().includes(q) ||
        c.exchange.toLowerCase().includes(q)
    );
  }, [catalog, topSearch, remoteSearchResults]);

  const watchlistInstruments = useMemo(() => {
    const cryptoCatalog = catalog.filter((inst) => inst.market === 'CRYPTO');
    if (watchlistFilterOnly) {
      return cryptoCatalog.filter((inst) => watchlist.has(inst.symbol));
    }
    return cryptoCatalog;
  }, [catalog, watchlistFilterOnly, watchlist]);

  const selectedInstrument = useMemo(
    () =>
      catalog.find((c) => c.symbol === selectedSymbol) || {
        symbol: 'BTCUSDT',
        displayName: 'Bitcoin / USD (Delta)',
        market: 'CRYPTO' as MarketCategory,
        exchange: 'DELTA' as const,
        baseAsset: 'BTC',
        quoteCurrency: 'USD' as const,
      },
    [catalog, selectedSymbol]
  );

  const selectedQuote = quotesMap[selectedInstrument.symbol];
  const latestUpdateIso =
    liveBarUpdate && liveBarUpdate.symbol === selectedInstrument.symbol
      ? liveBarUpdate.lastUpdated
      : selectedQuote?.timestamp || candles?.lastUpdated || null;

  const freshnessStatus: 'LIVE' | 'DELAYED' | 'DISCONNECTED' | 'UNCONFIGURED' = !wsConnected
    ? 'DISCONNECTED'
    : marketDataStatus === 'UNAVAILABLE'
      ? 'DISCONNECTED'
      : !selectedQuote || selectedQuote.status === 'UNCONFIGURED_LICENSED_FEED'
        ? 'UNCONFIGURED'
        : selectedQuote.status !== 'LIVE'
          ? 'DISCONNECTED'
          : 'LIVE';
  const freshnessSeconds: number | null = null;

  const supportedTimeframes = useMemo(
    () => candles?.supportedTimeframes || selectedQuote?.supportedTimeframes || ALL_TFS,
    [candles?.supportedTimeframes, selectedQuote?.supportedTimeframes]
  );

  async function handleSaveSymbolAlert(threshold: number, referencePrice?: number) {
    const targetSym = selectedSymbol;
    const liveRef =
      referencePrice ??
      (liveBarUpdate && liveBarUpdate.symbol === targetSym ? liveBarUpdate.bar.close : undefined) ??
      quotesMap[targetSym]?.price ??
      undefined;

    if (user) {
      const res = await api.createAlert({
        symbol: targetSym,
        conditionType: 'PRICE_CROSS',
        threshold,
        ...(liveRef !== undefined && liveRef > 0 ? { referencePrice: liveRef } : {}),
      });
      setActiveAlertsBySymbol((prev) => ({
        ...prev,
        [targetSym]: {
          id: res.alert.id,
          symbol: res.alert.symbol,
          threshold: res.alert.threshold,
          referencePrice: res.alert.reference_price ?? liveRef ?? null,
        },
      }));
      return;
    }

    const guestAlert: ChartActiveAlert = {
      id: `guest-alert-${targetSym}`,
      symbol: targetSym,
      threshold,
      referencePrice: liveRef ?? null,
    };
    setActiveAlertsBySymbol((prev) => {
      const next = { ...prev, [targetSym]: guestAlert };
      writeGuestActiveAlerts(next);
      return next;
    });
  }

  async function handleClearSymbolAlert() {
    const targetSym = selectedSymbol;
    clearActiveAlertFromState(targetSym);
    if (user) {
      await api.deleteActiveAlertForSymbol(targetSym).catch(() => {});
    }
  }

  // Evaluate guest active chart alerts cleanly against real-time WebSocket candle & quote updates
  useEffect(() => {
    if (user) return;
    const activeList = Object.values(activeAlertsBySymbol);
    if (activeList.length === 0) return;

    let changed = false;
    const nextMap: Record<string, ChartActiveAlert> = { ...activeAlertsBySymbol };

    for (const alert of activeList) {
      const liveTickPrice =
        liveBarUpdate && liveBarUpdate.symbol === alert.symbol
          ? liveBarUpdate.bar.close
          : quotesMap[alert.symbol]?.status === 'LIVE'
            ? quotesMap[alert.symbol]?.price
            : null;

      if (liveTickPrice === null || liveTickPrice === undefined || !Number.isFinite(liveTickPrice)) {
        continue;
      }

      const baseline = alert.referencePrice;
      if (baseline === null || baseline === undefined || !Number.isFinite(baseline)) {
        nextMap[alert.symbol] = { ...alert, referencePrice: liveTickPrice };
        changed = true;
        continue;
      }

      const crossedUp = baseline < alert.threshold && liveTickPrice >= alert.threshold;
      const crossedDown = baseline > alert.threshold && liveTickPrice <= alert.threshold;
      if (crossedUp || crossedDown) {
        const directionText = crossedUp ? 'crossed above' : 'dropped below';
        const qInfo = quotesMap[alert.symbol];
        const currency = qInfo?.currency || 'USD';
        const msg = `${alert.symbol} ${directionText} ${alert.threshold} (real price: ${liveTickPrice} ${currency})`;
        delete nextMap[alert.symbol];
        changed = true;
        setAlertToast({
          title: 'Price Alert Triggered',
          message: msg,
        });
        setTimeout(() => setAlertToast(null), 8000);
        void playAlertNotificationSound();
      } else if (liveTickPrice !== alert.threshold && baseline !== liveTickPrice) {
        nextMap[alert.symbol] = { ...alert, referencePrice: liveTickPrice };
        changed = true;
      }
    }

    if (changed) {
      writeGuestActiveAlerts(nextMap);
      setActiveAlertsBySymbol(nextMap);
    }
  }, [user, quotesMap, liveBarUpdate, activeAlertsBySymbol]);

  const chartHandlersRef = useRef({
    loadSymbolDetails,
    handleLoadOlderHistory,
    handleIndicatorConfigsChange,
    handleSaveIndicatorPreset,
    handleLoadIndicatorPreset,
    handleDeleteIndicatorPreset,
    handleDrawingsChange,
    handleSaveLayout,
    handleLoadLayout,
    handleDeleteLayout,
    handleResetLayout,
    handleDefaultLayout,
    handleHideAiDrawings,
    handleShowAiDrawings,
    handleRemoveAiDrawings,
    handleSaveSymbolAlert,
    handleClearSymbolAlert,
    selectSymbolAndOpenChart,
    toggleWatchlist,
    refreshQuotes,
    selectedSymbol,
    timeframe,
    historicalRange,
  });
  chartHandlersRef.current = {
    loadSymbolDetails,
    handleLoadOlderHistory,
    handleIndicatorConfigsChange,
    handleSaveIndicatorPreset,
    handleLoadIndicatorPreset,
    handleDeleteIndicatorPreset,
    handleDrawingsChange,
    handleSaveLayout,
    handleLoadLayout,
    handleDeleteLayout,
    handleResetLayout,
    handleDefaultLayout,
    handleHideAiDrawings,
    handleShowAiDrawings,
    handleRemoveAiDrawings,
    handleSaveSymbolAlert,
    handleClearSymbolAlert,
    selectSymbolAndOpenChart,
    toggleWatchlist,
    refreshQuotes,
    selectedSymbol,
    timeframe,
    historicalRange,
  };

  function restoreAiStateForSymbolTimeframe(symbol: string, tf: Timeframe) {
    const saved = findSavedAiEntry(readPersistedAiStore(), symbol, tf);
    if (saved?.analysis && saved.analysis.symbol === symbol && saved.analysis.timeframe === tf) {
      setAiAnalysis(saved.analysis);
      setAiDrawingsActive(saved.drawingsActive);
      setShowAiLevels(saved.showLevels);
      setShowAiTp1(saved.showTp1);
      setShowAiTp2(saved.showTp2);
      setShowAiSl(saved.showSl);
      setShowAiBoxes(saved.showBoxes);
    } else {
      setAiAnalysis(null);
      setAiDrawingsActive(true);
      setShowAiLevels(true);
      setShowAiTp1(true);
      setShowAiTp2(true);
      setShowAiSl(true);
      setShowAiBoxes(true);
    }
    setAiDrawingNotice(null);
  }

  const onChartTimeframeChange = useCallback((tf: Timeframe) => {
    setFocusTimestamp(null);
    restoreAiStateForSymbolTimeframe(chartHandlersRef.current.selectedSymbol, tf);
    setTimeframe(tf);
  }, []);
  const onChartHistoricalRangeChange = useCallback((r: HistoricalRangePreset) => {
    setFocusTimestamp(null);
    setHistoricalRange(r);
  }, []);
  const onChartLoadOlderHistory = useCallback(
    (beforeTimeSec: number) => chartHandlersRef.current.handleLoadOlderHistory(beforeTimeSec),
    []
  );
  const onChartIndicatorConfigsChange = useCallback(
    (next: IndicatorConfig[]) => chartHandlersRef.current.handleIndicatorConfigsChange(next),
    []
  );
  const onChartSaveIndicatorPreset = useCallback(
    (name: string) => chartHandlersRef.current.handleSaveIndicatorPreset(name),
    []
  );
  const onChartLoadIndicatorPreset = useCallback(
    (preset: IndicatorPreset) => chartHandlersRef.current.handleLoadIndicatorPreset(preset),
    []
  );
  const onChartDeleteIndicatorPreset = useCallback(
    (id: string) => chartHandlersRef.current.handleDeleteIndicatorPreset(id),
    []
  );
  const onChartDrawingsChange = useCallback(
    (next: ChartDrawing[]) => chartHandlersRef.current.handleDrawingsChange(next),
    []
  );
  const onChartSaveLayout = useCallback(
    (name: string) => chartHandlersRef.current.handleSaveLayout(name),
    []
  );
  const onChartLoadLayout = useCallback(
    (layout: SavedChartLayout) => chartHandlersRef.current.handleLoadLayout(layout),
    []
  );
  const onChartDeleteLayout = useCallback(
    (id: string) => chartHandlersRef.current.handleDeleteLayout(id),
    []
  );
  const onChartResetLayout = useCallback(() => chartHandlersRef.current.handleResetLayout(), []);
  const onChartDefaultLayout = useCallback(() => chartHandlersRef.current.handleDefaultLayout(), []);
  const onChartToggleSidebar = useCallback(() => setSidebarOpen((v) => !v), []);
  const onChartRetry = useCallback(() => {
    const h = chartHandlersRef.current;
    return h.loadSymbolDetails(h.selectedSymbol, h.timeframe, h.historicalRange);
  }, []);
  const onChartOpenLicensing = useCallback(() => setActiveNav('SETTINGS'), []);
  const onChartHideAiDrawings = useCallback(() => chartHandlersRef.current.handleHideAiDrawings(), []);
  const onChartShowAiDrawings = useCallback(() => chartHandlersRef.current.handleShowAiDrawings(), []);
  const onChartRemoveAiDrawings = useCallback(() => chartHandlersRef.current.handleRemoveAiDrawings(), []);
  const onChartToggleAiLevels = useCallback(() => setShowAiLevels((v) => !v), []);
  const onChartToggleAiBoxes = useCallback(() => setShowAiBoxes((v) => !v), []);
  const onChartSaveSymbolAlert = useCallback(
    (threshold: number, referencePrice?: number) =>
      chartHandlersRef.current.handleSaveSymbolAlert(threshold, referencePrice),
    []
  );
  const onChartClearSymbolAlert = useCallback(
    () => chartHandlersRef.current.handleClearSymbolAlert(),
    []
  );
  const onSelectorSelectSymbol = useCallback(
    (sym: string) => chartHandlersRef.current.selectSymbolAndOpenChart(sym),
    []
  );
  const onSelectorToggleWatchlist = useCallback(
    (sym: string) => chartHandlersRef.current.toggleWatchlist(sym),
    []
  );
  const onSelectorToggleCurrency = useCallback(() => setShowInrForCrypto((v) => !v), []);
  const onSelectorRefreshQuotes = useCallback(() => chartHandlersRef.current.refreshQuotes(), []);

  useEffect(() => {
    if (supportedTimeframes.length > 0 && !supportedTimeframes.includes(timeframe)) {
      const fallback = supportedTimeframes.includes('1h')
        ? '1h'
        : supportedTimeframes.includes('4h')
          ? '4h'
          : supportedTimeframes[0];
      restoreAiStateForSymbolTimeframe(selectedSymbol, fallback);
      setTimeframe(fallback);
    }
  }, [supportedTimeframes, timeframe, selectedSymbol]);

  function handleHideAiDrawings() {
    setShowAiLevels(false);
    setShowAiBoxes(false);
    setAiDrawingNotice('AI drawings hidden cleanly. Click Show Drawings anytime to restore.');
  }

  function handleShowAiDrawings() {
    setShowAiLevels(true);
    setShowAiTp1(true);
    setShowAiTp2(true);
    setShowAiSl(true);
    setShowAiBoxes(true);
    setAiDrawingNotice(null);
  }

  function handleRemoveAiDrawings() {
    setAiDrawingsActive(false);
    setFocusTimestamp(null);
    if (drawings.some((d) => d.source === 'ai')) {
      handleDrawingsChange(drawings.filter((d) => d.source !== 'ai'));
    }
    setAiDrawingNotice('AI chart drawings removed. Analysis report & manual drawings preserved.');
  }

  // Persist AI analysis & drawing visibility state separately per (symbol, timeframe) across switches & refresh
  useEffect(() => {
    const store = readPersistedAiStore();
    store.autoHideMs = aiAutoHideMs;
    if (
      aiAnalysis &&
      aiAnalysis.symbol === selectedSymbol &&
      aiAnalysis.timeframe === timeframe
    ) {
      store.bySymbol[getAiStoreKey(selectedSymbol, timeframe)] = {
        analysis: aiAnalysis,
        drawingsActive: aiDrawingsActive,
        showLevels: showAiLevels,
        showTp1: showAiTp1,
        showTp2: showAiTp2,
        showSl: showAiSl,
        showBoxes: showAiBoxes,
      };
    }
    writePersistedAiStore(store);
  }, [
    selectedSymbol,
    timeframe,
    aiAnalysis,
    aiDrawingsActive,
    showAiLevels,
    showAiTp1,
    showAiTp2,
    showAiSl,
    showAiBoxes,
    aiAutoHideMs,
  ]);

  // Auto-clear notification pill after 4 seconds
  useEffect(() => {
    if (!aiDrawingNotice) return;
    const t = setTimeout(() => setAiDrawingNotice(null), 4000);
    return () => clearTimeout(t);
  }, [aiDrawingNotice]);

  // Optional Automatic Visibility Timer ("Automatically hide AI drawings after X")
  useEffect(() => {
    const anyAiVisible =
      (showAiLevels && (showAiTp1 || showAiTp2 || showAiSl)) || showAiBoxes;
    if (
      aiAutoHideMs <= 0 ||
      !aiDrawingsActive ||
      !anyAiVisible ||
      !aiAnalysis ||
      aiAnalysis.symbol !== selectedSymbol ||
      aiAnalysis.timeframe !== timeframe ||
      aiAnalysis.signal === 'WAIT'
    ) {
      return;
    }
    const timer = setTimeout(() => {
      setShowAiLevels(false);
      setShowAiBoxes(false);
      setAiDrawingNotice('AI drawings auto-hidden by timer. Click Show Drawings to restore.');
    }, aiAutoHideMs);
    return () => clearTimeout(timer);
  }, [
    aiAutoHideMs,
    aiDrawingsActive,
    aiAnalysis,
    selectedSymbol,
    timeframe,
    showAiLevels,
    showAiTp1,
    showAiTp2,
    showAiSl,
    showAiBoxes,
    aiAnalysisRunSeq,
  ]);

  function selectSymbolAndOpenChart(symbol: string, goDashboard = false) {
    // Flush any pending debounced drawing save for the previous coin before switching
    if (user && pendingDrawingsRef.current) {
      const pending = pendingDrawingsRef.current;
      pendingDrawingsRef.current = null;
      if (drawingsSaveTimerRef.current) clearTimeout(drawingsSaveTimerRef.current);
      api.saveDrawings(pending.symbol, pending.drawings).catch(() => { });
    }

    const normQuery = symbol.trim().toUpperCase();
    const inst = catalog.find(
      (c) => c.symbol.toUpperCase() === normQuery || c.deltaSymbol?.toUpperCase() === normQuery
    );
    const resolvedSymbol = inst ? inst.symbol : normQuery;
    if (inst) setMarketCategory(inst.market);
    setFocusTimestamp(null);
    setSelectedSymbol(resolvedSymbol);
    restoreAiStateForSymbolTimeframe(resolvedSymbol, timeframe);
    setSearchDropdownOpen(false);
    setTopSearch('');
    if (goDashboard) setActiveNav('DASHBOARD');
  }

  async function toggleWatchlist(symbol: string) {
    if (!user) {
      setAuthModalOpen(true);
      return;
    }
    if (watchlist.has(symbol)) {
      await api.removeWatchlist(symbol);
      setWatchlist((prev) => {
        const next = new Set(prev);
        next.delete(symbol);
        return next;
      });
    } else {
      await api.addWatchlist(symbol);
      setWatchlist((prev) => new Set(prev).add(symbol));
    }
  }

  async function handleSaveLayout(name: string) {
    const payload = {
      name,
      symbol: selectedSymbol,
      timeframe,
      overlays,
      oscillator,
      panels: {
        showWatchlist: showWatchlistPanel,
        showAiPanel: showAiPanel,
        showNewsPanel: showNewsPanel,
      },
      drawings,
      indicators: indicatorConfigs,
    };
    if (user) {
      const res = await api.saveLayout(payload);
      setLayouts((prev) => [res.layout, ...prev]);
    } else {
      const guestLayout: SavedChartLayout = {
        id: `local-${Date.now()}`,
        ...payload,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const updated = [guestLayout, ...layouts];
      setLayouts(updated);
      localStorage.setItem(LOCAL_LAYOUTS_KEY, JSON.stringify(updated));
    }
  }

  function handleLoadLayout(layout: SavedChartLayout) {
    selectSymbolAndOpenChart(layout.symbol, true);
    setTimeframe(ALL_TFS.includes(layout.timeframe) ? layout.timeframe : '1h');
    setOverlays(layout.overlays);
    setOscillator(layout.oscillator);
    if (layout.panels) {
      setShowWatchlistPanel(layout.panels.showWatchlist);
      setShowAiPanel(layout.panels.showAiPanel);
      setShowNewsPanel(layout.panels.showNewsPanel);
    }
    if (Array.isArray(layout.drawings)) {
      handleDrawingsChange(layout.drawings);
    }
    if (Array.isArray(layout.indicators)) {
      handleIndicatorConfigsChange(layout.indicators);
    }
  }

  function handleResetLayout() {
    handleIndicatorConfigsChange([]);
    handleDrawingsChange([]);
    setShowWatchlistPanel(false);
    setShowAiPanel(true);
    setShowNewsPanel(true);
  }

  function handleDefaultLayout() {
    handleIndicatorConfigsChange([]);
    setOverlays({
      ema9: false,
      ema21: false,
      sma50: false,
      bollinger: false,
      vwap: false,
    });
    setOscillator('NONE');
    setShowWatchlistPanel(false);
    setShowAiPanel(true);
    setShowNewsPanel(true);
    setTimeframe('1h');
  }

  function handleIndicatorConfigsChange(next: IndicatorConfig[]) {
    setIndicatorConfigs(next);
    try {
      localStorage.setItem(LOCAL_INDICATORS_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
    if (user) {
      if (indicatorsSaveTimerRef.current) clearTimeout(indicatorsSaveTimerRef.current);
      indicatorsSaveTimerRef.current = setTimeout(() => {
        api.saveActiveIndicatorConfigs(next).catch(() => { });
      }, 300);
    }
  }

  async function handleSaveIndicatorPreset(name: string) {
    if (user) {
      const res = await api.saveIndicatorPreset(name, indicatorConfigs);
      setIndicatorPresets((prev) => [res.preset, ...prev]);
    } else {
      const localPreset: IndicatorPreset = {
        id: `local-preset-${Date.now()}`,
        name,
        configs: indicatorConfigs,
        createdAt: new Date().toISOString(),
      };
      const updated = [localPreset, ...indicatorPresets];
      setIndicatorPresets(updated);
      localStorage.setItem(LOCAL_PRESETS_KEY, JSON.stringify(updated));
    }
  }

  function handleLoadIndicatorPreset(preset: IndicatorPreset) {
    handleIndicatorConfigsChange(preset.configs);
  }

  async function handleDeleteIndicatorPreset(id: string) {
    if (user && !id.startsWith('local-preset-')) {
      await api.deleteIndicatorPreset(id);
    }
    const remaining = indicatorPresets.filter((p) => p.id !== id);
    setIndicatorPresets(remaining);
    if (!user) {
      localStorage.setItem(LOCAL_PRESETS_KEY, JSON.stringify(remaining));
    }
  }

  function renderAiPanelComponent(compactMode: boolean) {
    return (
      <AiAnalysisPanel
        instrument={selectedInstrument}
        timeframe={timeframe}
        compact={compactMode}
        user={user}
        analysis={aiAnalysis}
        loading={aiLoading}
        error={aiError}
        needsUpgrade={aiNeedsUpgrade}
        onRunAnalysis={handleRunAiAnalysis}
        aiDrawingsActive={aiDrawingsActive}
        onHideAiDrawings={handleHideAiDrawings}
        onShowAiDrawings={handleShowAiDrawings}
        onRemoveAiAnalysis={handleRemoveAiDrawings}
        autoHideMs={aiAutoHideMs}
        onChangeAutoHideMs={setAiAutoHideMs}
        aiDrawingNotice={aiDrawingNotice}
        showAiLevels={showAiLevels}
        onToggleAiLevels={() => setShowAiLevels((v) => !v)}
        showAiTp1={showAiTp1}
        onToggleAiTp1={() => {
          setShowAiLevels(true);
          setShowAiTp1((v) => !v);
        }}
        showAiTp2={showAiTp2}
        onToggleAiTp2={() => {
          setShowAiLevels(true);
          setShowAiTp2((v) => !v);
        }}
        showAiSl={showAiSl}
        onToggleAiSl={() => {
          setShowAiLevels(true);
          setShowAiSl((v) => !v);
        }}
        showAiBoxes={showAiBoxes}
        onToggleAiBoxes={() => setShowAiBoxes((v) => !v)}
        onOpenLicensing={() => setActiveNav('SETTINGS')}
        onRequireAuth={() => setAuthModalOpen(true)}
        onOpenSubscription={() => {
          if (user?.role !== 'admin') {
            if (compactMode) setPremiumModalOpen(true);
            else setActiveNav('SUBSCRIPTION');
          }
        }}
        onLocateTimestamp={(ts) => {
          setFocusTimestamp(ts);
          if (!compactMode) setActiveNav('DASHBOARD');
        }}
      />
    );
  }

  function renderDepthAndSpecsContent() {
    return (
      <div className="space-y-3">
        <div className="rounded-xl border tp-surface p-4 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-mono uppercase tp-muted">
            <Activity className="w-3.5 h-3.5 text-sky-500" />
            Market Stats & Indicators ({timeframe})
          </div>
          <div className="space-y-1 text-xs font-mono">
            {[
              ['24H Volume', selectedQuote?.volume24h?.toLocaleString()],
              ['24H High', formatDisplayPrice(selectedQuote ? { ...selectedQuote, price: selectedQuote.high24h, inrPrice: null } : undefined)],
              ['24H Low', formatDisplayPrice(selectedQuote ? { ...selectedQuote, price: selectedQuote.low24h, inrPrice: null } : undefined)],
              ['EMA 9', indicators?.summary.ema9?.toFixed(2)],
              ['EMA 21', indicators?.summary.ema21?.toFixed(2)],
              ['SMA 50', indicators?.summary.sma50?.toFixed(2)],
              ['RSI (14)', indicators?.summary.rsi14?.toFixed(2)],
              ['VWAP', indicators?.summary.vwap?.toFixed(2)],
            ].map(([k, v]) => (
              <div key={String(k)} className="flex justify-between py-1 border-b tp-border">
                <span className="tp-muted">{k}</span>
                <span className="tp-text">{v ?? '—'}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border tp-surface p-4 space-y-2">
          <div className="text-xs font-mono uppercase tp-muted">Order Book ({selectedSymbol})</div>
          {orderBook && orderBook.status === 'LIVE' ? (
            <div className="space-y-1.5 text-[11px] font-mono">
              {orderBook.asks
                .slice(0, 6)
                .reverse()
                .map((lvl, i) => (
                  <div key={i} className="flex justify-between text-rose-500">
                    <span>{lvl.price.toLocaleString()}</span>
                    <span className="tp-muted">{lvl.quantity.toFixed(4)}</span>
                  </div>
                ))}
              <div className="border-y tp-border py-1 text-center font-semibold tp-text">
                {formatDisplayPrice(selectedQuote)}
              </div>
              {orderBook.bids.slice(0, 6).map((lvl, i) => (
                <div key={i} className="flex justify-between text-emerald-500">
                  <span>{lvl.price.toLocaleString()}</span>
                  <span className="tp-muted">{lvl.quantity.toFixed(4)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs tp-muted">{orderBook?.message || 'Depth unavailable.'}</p>
          )}
        </div>
      </div>
    );
  }

  async function handleDeleteLayout(id: string) {
    if (user && !id.startsWith('local-')) {
      await api.deleteLayout(id);
    }
    const remaining = layouts.filter((l) => l.id !== id);
    setLayouts(remaining);
    if (!user) {
      localStorage.setItem(LOCAL_LAYOUTS_KEY, JSON.stringify(remaining));
    }
  }

  function formatDisplayPrice(q?: QuoteSnapshot): string {
    if (!q || q.status !== 'LIVE' || q.price === null) return '—';
    if (q.market === 'CRYPTO' && showInrForCrypto && q.inrPrice !== null) {
      return `₹${q.inrPrice.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    }
    const prefix = q.currency === 'INR' ? '₹' : '$';
    return `${prefix}${q.price.toLocaleString(undefined, {
      minimumFractionDigits: q.price < 10 ? 4 : 2,
      maximumFractionDigits: q.price < 10 ? 4 : 2,
    })}`;
  }

  function cycleTheme() {
    if (preference === 'dark') setPreference('light');
    else if (preference === 'light') setPreference('system');
    else setPreference('dark');
  }

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'DASHBOARD', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'MARKETS', label: 'Markets', icon: <Globe2 className="w-4 h-4" /> },
    { id: 'AI_ANALYSIS', label: 'AI Analysis', icon: <Brain className="w-4 h-4" /> },
    { id: 'SCANNER', label: 'Market Scanner', icon: <ScanLine className="w-4 h-4" /> },
    { id: 'NEWS', label: 'News', icon: <Newspaper className="w-4 h-4" /> },
    { id: 'BACKTESTING', label: 'Backtesting', icon: <FlaskConical className="w-4 h-4" /> },
    { id: 'WATCHLIST', label: 'Watchlist', icon: <Star className="w-4 h-4" /> },
    { id: 'JOURNAL', label: 'Trade Journal', icon: <BookOpen className="w-4 h-4" /> },
    { id: 'PAPER_TRADING', label: 'Paper Trading', icon: <Wallet className="w-4 h-4" /> },
    ...(user?.role !== 'admin'
      ? [{ id: 'SUBSCRIPTION' as NavTab, label: 'Subscription', icon: <CreditCard className="w-4 h-4" /> }]
      : []),
    { id: 'SETTINGS', label: 'Profile and Settings', icon: <Settings className="w-4 h-4" /> },
    ...(user?.role === 'admin'
      ? [
        {
          id: 'ADMIN_SECURITY' as NavTab,
          label: 'Admin Dashboard',
          icon: <ShieldCheck className="w-4 h-4 text-emerald-400" />,
        },
      ]
      : []),
  ];

  return (
    <div className="min-h-screen flex flex-col tp-bg tp-text">
      {/* Top Bar: Brand, Global Asset Search, Live Stream Status, Theme & Auth */}
      <header className="sticky top-0 z-40 border-b tp-border tp-surface/95 backdrop-blur-md h-14 px-2.5 sm:px-4 flex items-center justify-between gap-2 sm:gap-3 overflow-x-clip">
        <div className="flex items-center gap-2 shrink-0">
          <IconButton
            active={sidebarOpen}
            onClick={() => setSidebarOpen((v) => !v)}
            aria-label="Toggle navigation sidebar"
            title="Navigation Menu"
          >
            <MoreVertical className="w-4 h-4" />
          </IconButton>

          <button
            onClick={() => setActiveNav('DASHBOARD')}
            className="tp-press flex items-center gap-2 cursor-pointer"
          >
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-400 to-sky-500 flex items-center justify-center text-slate-950 font-bold text-xs shadow-sm shrink-0">
              TP
            </div>
            <div className="text-left hidden sm:block">
              <div className="text-sm font-bold tracking-tight tp-text flex items-center gap-2">
                TradePilot
                <span className="hidden xl:inline-block text-[10px] font-mono font-medium px-2 py-0.5 rounded-md bg-sky-500/12 text-sky-400 border border-sky-500/25">
                  TERMINAL
                </span>
              </div>
            </div>
          </button>
        </div>

        {/* Top Market Search & Quick Switcher */}
        <div ref={searchBoxRef} className="relative flex-1 min-w-0 max-w-md">
          <SearchInput
            value={topSearch}
            onFocus={() => setSearchDropdownOpen(true)}
            onChange={(e) => {
              setTopSearch(e.target.value);
              setSearchDropdownOpen(true);
            }}
            onClear={() => setTopSearch('')}
            placeholder={`Search cryptocurrencies (Active: ${selectedInstrument.symbol})...`}
            aria-label="Global cryptocurrency search"
          />

          {searchDropdownOpen && (
            <div className="tp-animate-scale-in absolute left-0 right-0 mt-1.5 rounded-xl border tp-border tp-surface shadow-2xl max-h-80 overflow-y-auto z-50 divide-y tp-border">
              {topSearchMatches.length === 0 ? (
                <div className="p-4 text-center text-xs tp-muted">
                  No matching instruments found.
                </div>
              ) : (
                topSearchMatches.map((inst) => {
                  const q = quotesMap[inst.symbol];
                  return (
                    <button
                      key={inst.symbol}
                      type="button"
                      onClick={() => selectSymbolAndOpenChart(inst.symbol, true)}
                      className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-slate-500/10 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 pr-2">
                        <div className="text-xs font-mono font-semibold tp-text flex items-center gap-1.5">
                          <span>{inst.symbol}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded tp-inset border tp-border tp-dim font-normal">
                            {inst.exchange}
                          </span>
                        </div>
                        <div className="text-[11px] tp-muted truncate">{inst.displayName}</div>
                      </div>
                      <div className="text-right font-mono text-xs shrink-0">
                        <div className="tp-text font-semibold">{formatDisplayPrice(q)}</div>
                        <div
                          className={`text-[10px] font-medium ${q?.changePercent === null || q?.changePercent === undefined
                              ? 'text-amber-500'
                              : q.changePercent >= 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                        >
                          {q?.changePercent !== null && q?.changePercent !== undefined
                            ? `${q.changePercent >= 0 ? '+' : ''}${q.changePercent.toFixed(2)}%`
                            : '—'}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Right Header Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={cycleTheme}
            title={`Theme: ${preference} (click to switch)`}
            className="tp-press h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg border tp-border tp-inset text-xs tp-muted hover:tp-text hover:border-sky-500/40 cursor-pointer"
          >
            {preference === 'dark' ? (
              <Moon className="w-3.5 h-3.5" />
            ) : preference === 'light' ? (
              <Sun className="w-3.5 h-3.5" />
            ) : (
              <Laptop className="w-3.5 h-3.5" />
            )}
            <span className="hidden md:inline capitalize">{preference}</span>
          </button>

          <LiveFreshnessBadge
            wsConnected={wsConnected}
            wsStatus={wsStatus}
            marketDataStatus={marketDataStatus}
            marketStatusReason={marketStatusReason}
            quoteStatus={selectedQuote?.status}
            latestUpdateIso={latestUpdateIso}
          />

          <NotificationBell
            isAuthenticated={Boolean(user)}
            notifications={notifications}
            unreadCount={unreadNotifications}
            preferences={notificationPrefs}
            onMarkRead={async (id) => {
              const res = await api.markNotificationRead(id);
              setUnreadNotifications(res.unreadCount);
              setNotifications((prev) =>
                prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
              );
            }}
            onMarkAllRead={async () => {
              await api.markAllNotificationsRead();
              setUnreadNotifications(0);
              setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
            }}
            onDeleteNotification={async (id) => {
              const res = await api.deleteNotification(id);
              setUnreadNotifications(res.unreadCount);
              setNotifications((prev) => prev.filter((n) => n.id !== id));
            }}
            onToggleSound={async (next) => {
              const res = await api.updateNotificationPreferences({ soundEnabled: next });
              setNotificationPrefs(res.preferences);
            }}
            onSendTest={async () => {
              const res = await api.sendTestNotification(selectedSymbol);
              if (res.notification) {
                handleIncomingNotification(
                  res.notification,
                  notificationPrefs?.soundEnabled ?? true
                );
              }
            }}
            onOpenSettings={() => setActiveNav('ALERTS')}
            onSelectSymbol={(sym) => {
              selectSymbolAndOpenChart(sym, true);
            }}
            onRequireAuth={() => setAuthModalOpen(true)}
          />

          {user ? (
            <div className="flex items-center gap-2">
              <button
                onClick={() =>
                  setActiveNav(user.role === 'admin' ? 'ADMIN_SECURITY' : 'SUBSCRIPTION')
                }
                className="tp-press text-right cursor-pointer leading-tight px-2 py-1 rounded-lg hover:bg-slate-500/10"
                title={
                  user.role === 'admin'
                    ? 'Open Admin Control Dashboard'
                    : 'View Subscription & AI Analysis Credits'
                }
              >
                <div className="flex items-center justify-end gap-1.5">
                  <span className="hidden sm:inline text-xs font-medium tp-text">{user.name}</span>
                  <span
                    className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border uppercase ${user.role === 'admin'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                        : 'border-sky-500/40 bg-sky-500/15 text-sky-400'
                      }`}
                  >
                    {user.role === 'admin' ? 'ADMIN' : 'USER'}
                  </span>
                </div>
                <div
                  className={`hidden sm:block text-[10px] font-mono uppercase ${user.role === 'admin' || user.subscription.isPaidActive
                      ? 'text-emerald-400'
                      : (user.subscription.credits?.freeRemaining ?? 10) > 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                >
                  {user.role === 'admin' || user.subscription.credits?.mode === 'ADMIN_UNLIMITED'
                    ? 'UNLIMITED ANALYSIS'
                    : user.subscription.isPaidActive
                      ? `${user.subscription.plan.name} · UNLIMITED AI`
                      : `${user.subscription.credits?.freeRemaining ?? 10}/${user.subscription.credits?.freeTotal ?? 10} ANALYSES REMAINING`}
                </div>
              </button>
              <IconButton
                onClick={async () => {
                  await api.logout();
                  setUser(null);
                  seenNotificationIdsRef.current.clear();
                  setNotifications([]);
                  setUnreadNotifications(0);
                  setNotificationPrefs(null);
                  setActiveNav((prev) => (prev === 'ADMIN_SECURITY' ? 'DASHBOARD' : prev));
                }}
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </IconButton>
            </div>
          ) : (
            <button
              onClick={() => setAuthModalOpen(true)}
              className="tp-press h-8 inline-flex items-center gap-1.5 px-3 rounded-lg bg-gradient-to-r from-sky-500 to-emerald-500 hover:from-sky-400 hover:to-emerald-400 text-slate-950 font-semibold text-xs cursor-pointer shadow-sm"
            >
              <UserCircle2 className="w-4 h-4" />
              Sign In
            </button>
          )}
        </div>
      </header>

      {/* Connection & Market Data Status Banner */}
      {(wsStatus === 'DISCONNECTED' ||
        wsStatus === 'RECONNECTING' ||
        (wsStatus === 'CONNECTED' && marketDataStatus === 'UNAVAILABLE')) && (
        <div
          data-testid="connection-status-banner"
          className={`border-b px-4 py-2 flex items-center justify-between gap-3 text-xs ${
            wsStatus === 'CONNECTED' && marketDataStatus === 'UNAVAILABLE'
              ? 'border-rose-500/35 bg-rose-500/10 text-rose-400'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-500'
          }`}
        >
          <span>
            {wsStatus === 'CONNECTED' && marketDataStatus === 'UNAVAILABLE'
              ? marketStatusReason ||
                'Market Data Unavailable: Live market provider feed is currently unreachable.'
              : wsStatus === 'RECONNECTING'
                ? 'Reconnecting to live WebSocket stream...'
                : 'Live WebSocket stream disconnected. Quotes may be stale until connection is restored.'}
          </span>
          <button
            onClick={() => {
              setWsStatus('RECONNECTING');
              setWsAttempt((n) => n + 1);
              refreshQuotes();
              void loadSymbolDetails(selectedSymbol, timeframe);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-500/20 font-medium cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Reconnect
          </button>
        </div>
      )}

      {/* Alert Triggered Toast */}
      {alertToast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-xl border border-amber-500/40 tp-surface p-4 shadow-2xl flex items-start gap-3">
          <Bell className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
          <div className="text-xs tp-text flex-1">
            <div className="font-semibold text-amber-500 mb-0.5">{alertToast.title}</div>
            <div>{alertToast.message}</div>
          </div>
          <button onClick={() => setAlertToast(null)} className="tp-dim hover:tp-text cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* App Shell: Collapsible Three-Dot Sidebar Drawer + Full-Width Main Workspace */}
      <div className="flex-1 flex relative">
        <SidebarDrawer
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          navItems={navItems}
          activeNav={activeNav}
          onSelectNav={setActiveNav}
        />

        {/* Main Workspace Area */}
        <main className="flex-1 min-w-0 p-2.5 sm:p-3.5 space-y-3">
          {/* Active Instrument Strip + Panel Controls */}
          <div className="rounded-xl border tp-surface px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-base sm:text-lg font-bold font-mono tp-text tracking-tight">
                    {selectedInstrument.symbol}
                  </h1>
                  <span className="text-[10px] px-2 py-0.5 rounded-md border tp-border tp-inset font-mono font-semibold text-sky-400">
                    {selectedInstrument.exchange}
                  </span>
                  <button
                    onClick={() => toggleWatchlist(selectedInstrument.symbol)}
                    className={`tp-press p-1 rounded-md cursor-pointer ${watchlist.has(selectedInstrument.symbol)
                        ? 'text-amber-400 bg-amber-500/10'
                        : 'tp-dim hover:text-amber-400'
                      }`}
                    title="Star / Watchlist"
                  >
                    <Star className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs tp-muted truncate">{selectedInstrument.displayName}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 sm:gap-5 font-mono">
              <div>
                <div className="text-[10px] tp-dim uppercase tracking-wider">Last Price</div>
                <PriceDisplay
                  price={selectedQuote?.price}
                  formatted={formatDisplayPrice(selectedQuote)}
                  className="text-base sm:text-lg font-bold tp-text"
                />
              </div>
              <div>
                <div className="text-[10px] tp-dim uppercase tracking-wider">24h Change</div>
                <div
                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold tabular-nums ${selectedQuote?.changePercent === null || selectedQuote?.changePercent === undefined
                      ? 'tp-dim tp-inset border tp-border'
                      : selectedQuote.changePercent >= 0
                        ? 'bg-emerald-500/12 text-emerald-400 border border-emerald-500/30'
                        : 'bg-rose-500/12 text-rose-400 border border-rose-500/30'
                    }`}
                >
                  {selectedQuote?.changePercent !== null &&
                    selectedQuote?.changePercent !== undefined
                    ? `${selectedQuote.changePercent >= 0 ? '+' : ''}${selectedQuote.changePercent.toFixed(2)}%`
                    : '—'}
                </div>
              </div>
              <div className="hidden md:block">
                <div className="text-[10px] tp-dim uppercase tracking-wider">24h Range</div>
                <div className="text-xs tp-muted tabular-nums">
                  {selectedQuote?.high24h !== null && selectedQuote?.high24h !== undefined
                    ? `${selectedQuote.high24h.toLocaleString()} / ${selectedQuote.low24h?.toLocaleString()}`
                    : '—'}
                </div>
              </div>

              {activeNav === 'DASHBOARD' && (
                <div className="flex items-center gap-1.5 border-l tp-border pl-3">
                  <IconButton
                    active={showWatchlistPanel}
                    onClick={() => setShowWatchlistPanel((v) => !v)}
                    title="Toggle Watchlist Panel"
                    aria-label="Toggle Watchlist Panel"
                  >
                    {showWatchlistPanel ? (
                      <PanelLeftClose className="w-4 h-4" />
                    ) : (
                      <PanelLeftOpen className="w-4 h-4" />
                    )}
                  </IconButton>
                  <IconButton
                    active={showAiPanel}
                    onClick={() => setShowAiPanel((v) => !v)}
                    title="Toggle Right AI Panel"
                    aria-label="Toggle Right AI Panel"
                  >
                    {showAiPanel ? (
                      <PanelRightClose className="w-4 h-4" />
                    ) : (
                      <PanelRightOpen className="w-4 h-4" />
                    )}
                  </IconButton>
                  <button
                    onClick={() => setShowNewsPanel((v) => !v)}
                    title="Toggle News Panel"
                    className={`tp-press h-8 px-2.5 rounded-lg border text-[11px] font-sans font-medium cursor-pointer ${showNewsPanel
                        ? 'border-sky-500/45 text-sky-400 bg-sky-500/12'
                        : 'tp-border tp-inset tp-dim hover:tp-text'
                      }`}
                  >
                    News
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* VIEW: DASHBOARD */}
          {activeNav === 'DASHBOARD' && (
            <div className="space-y-4">
              {/* Centralized Scrollable Crypto Market Selector directly above main chart */}
              <CryptoMarketSelector
                instruments={catalog}
                quotesMap={quotesMap}
                selectedSymbol={selectedSymbol}
                watchlist={watchlist}
                showInr={showInrForCrypto}
                loading={quotesLoading}
                onSelectSymbol={onSelectorSelectSymbol}
                onToggleWatchlist={onSelectorToggleWatchlist}
                onToggleCurrency={onSelectorToggleCurrency}
                onRefreshQuotes={onSelectorRefreshQuotes}
              />

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* Collapsible Watchlist Panel */}
                {showWatchlistPanel && (
                  <section className="lg:col-span-2 rounded-xl border tp-surface p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wider tp-text">
                        Watchlist
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => setWatchlistFilterOnly((v) => !v)}
                          className={`px-2 py-0.5 rounded text-[10px] font-medium border cursor-pointer ${watchlistFilterOnly
                              ? 'bg-amber-500/15 border-amber-500/40 text-amber-500'
                              : 'tp-border tp-muted'
                            }`}
                        >
                          Starred
                        </button>
                        {marketCategory === 'CRYPTO' && (
                          <button
                            onClick={() => setShowInrForCrypto((v) => !v)}
                            className="px-2 py-0.5 rounded text-[10px] font-mono border tp-border tp-inset text-sky-500 cursor-pointer"
                          >
                            {showInrForCrypto ? 'INR' : 'USD'}
                          </button>
                        )}
                      </div>
                    </div>

                    {!watchlistFilterOnly && MARKET_TABS.length > 1 && (
                      <div className="grid grid-cols-4 gap-1">
                        {MARKET_TABS.map((tab) => (
                          <button
                            key={tab.id}
                            onClick={() => setMarketCategory(tab.id)}
                            className={`py-1 rounded text-[11px] font-medium border cursor-pointer ${marketCategory === tab.id
                                ? 'bg-sky-500/15 border-sky-500/40 text-sky-500'
                                : 'tp-inset tp-border tp-muted'
                              }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {quotesError && (
                      <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-[11px] text-rose-500 flex items-center justify-between">
                        <span>{quotesError}</span>
                        <button onClick={refreshQuotes} className="underline cursor-pointer">
                          Retry
                        </button>
                      </div>
                    )}

                    {watchlistInstruments.length === 0 ? (
                      <div className="py-8 text-center text-xs tp-muted">
                        {watchlistFilterOnly
                          ? 'No starred instruments yet.'
                          : 'No instruments available.'}
                      </div>
                    ) : (
                      <div className="divide-y tp-border max-h-[455px] overflow-y-auto">
                        {watchlistInstruments.map((inst) => {
                          const q = quotesMap[inst.symbol];
                          const isSelected = inst.symbol === selectedSymbol;
                          const pct = q?.changePercent;
                          return (
                            <button
                              key={inst.symbol}
                              onClick={() => selectSymbolAndOpenChart(inst.symbol)}
                              className={`w-full py-2 px-2 rounded flex items-center justify-between text-left cursor-pointer ${isSelected ? 'bg-sky-500/10' : 'hover:bg-slate-500/5'
                                }`}
                            >
                              <div className="min-w-0 pr-2">
                                <div className="text-xs font-mono font-semibold tp-text truncate">
                                  {inst.symbol}
                                </div>
                                <div className="text-[10px] tp-dim truncate">
                                  {inst.exchange} · {inst.displayName}
                                </div>
                              </div>
                              <div className="text-right font-mono shrink-0">
                                <div className="text-xs font-semibold tp-text tabular-nums">
                                  {formatDisplayPrice(q)}
                                </div>
                                <div
                                  className={`text-[10px] tabular-nums ${pct === null || pct === undefined
                                      ? 'text-amber-500'
                                      : pct >= 0
                                        ? 'text-emerald-500'
                                        : 'text-rose-500'
                                    }`}
                                >
                                  {pct !== null && pct !== undefined
                                    ? `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`
                                    : '—'}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

                {/* Large Central Candlestick Chart */}
                <section
                  className={
                    showWatchlistPanel && showAiPanel
                      ? 'lg:col-span-6'
                      : showWatchlistPanel
                        ? 'lg:col-span-10'
                        : showAiPanel
                          ? 'lg:col-span-8'
                          : 'lg:col-span-12'
                  }
                >
                  <TradingChart
                    symbol={selectedSymbol}
                    candles={candles}
                    liveBarUpdate={liveBarUpdate}
                    wsConnected={wsConnected}
                    freshnessStatus={freshnessStatus}
                    freshnessSeconds={freshnessSeconds}
                    timeframe={timeframe}
                    supportedTimeframes={supportedTimeframes}
                    onTimeframeChange={onChartTimeframeChange}
                    historicalRange={historicalRange}
                    onHistoricalRangeChange={onChartHistoricalRangeChange}
                    loadingOlderHistory={loadingOlderHistory}
                    onLoadOlderHistory={onChartLoadOlderHistory}
                    indicatorConfigs={indicatorConfigs}
                    onIndicatorConfigsChange={onChartIndicatorConfigsChange}
                    indicatorPresets={indicatorPresets}
                    onSaveIndicatorPreset={onChartSaveIndicatorPreset}
                    onLoadIndicatorPreset={onChartLoadIndicatorPreset}
                    onDeleteIndicatorPreset={onChartDeleteIndicatorPreset}
                    drawings={drawings}
                    onDrawingsChange={onChartDrawingsChange}
                    layouts={layouts}
                    onSaveLayout={onChartSaveLayout}
                    onLoadLayout={onChartLoadLayout}
                    onDeleteLayout={onChartDeleteLayout}
                    onResetLayout={onChartResetLayout}
                    onDefaultLayout={onChartDefaultLayout}
                    sidebarOpen={sidebarOpen}
                    onToggleSidebar={onChartToggleSidebar}
                    loading={chartLoading}
                    fetchError={chartError}
                    onRetry={onChartRetry}
                    onOpenLicensing={onChartOpenLicensing}
                    aiAnalysis={aiAnalysis}
                    aiDrawingsActive={aiDrawingsActive}
                    focusTimestamp={focusTimestamp}
                    onHideAiDrawings={onChartHideAiDrawings}
                    onShowAiDrawings={onChartShowAiDrawings}
                    onRemoveAiAnalysis={onChartRemoveAiDrawings}
                    showAiLevels={showAiLevels}
                    onToggleAiLevels={onChartToggleAiLevels}
                    showAiTp1={showAiTp1}
                    showAiTp2={showAiTp2}
                    showAiSl={showAiSl}
                    showAiBoxes={showAiBoxes}
                    onToggleAiBoxes={onChartToggleAiBoxes}
                    instrument={selectedInstrument}
                    activeSymbolAlert={activeAlertsBySymbol[selectedSymbol] ?? null}
                    onSaveSymbolAlert={onChartSaveSymbolAlert}
                    onClearSymbolAlert={onChartClearSymbolAlert}
                    quotesMap={quotesMap}
                    showInrForCrypto={showInrForCrypto}
                    onSelectSymbolFromSlider={onSelectorSelectSymbol}
                  />
                </section>

                {/* Fixed / Sticky Right-Side AI Analysis & Order Book Panel */}
                {showAiPanel && (
                  <aside className="lg:col-span-4 lg:sticky lg:top-16 space-y-2.5 tp-animate-fade-up">
                    <div className="grid grid-cols-2 gap-1 rounded-xl border tp-border tp-surface p-1">
                      <button
                        type="button"
                        onClick={() => setRightTab('AI')}
                        className={`tp-press h-8 rounded-lg text-xs font-semibold cursor-pointer ${rightTab === 'AI'
                            ? 'bg-sky-500/15 text-sky-400 border border-sky-500/35 shadow-xs'
                            : 'tp-muted hover:tp-text border border-transparent'
                          }`}
                      >
                        AI Analysis
                      </button>
                      <button
                        type="button"
                        onClick={() => setRightTab('BOOK')}
                        className={`tp-press h-8 rounded-lg text-xs font-semibold cursor-pointer ${rightTab === 'BOOK'
                            ? 'bg-sky-500/15 text-sky-400 border border-sky-500/35 shadow-xs'
                            : 'tp-muted hover:tp-text border border-transparent'
                          }`}
                      >
                        Depth & Specs
                      </button>
                    </div>

                    {rightTab === 'AI' ? renderAiPanelComponent(true) : renderDepthAndSpecsContent()}
                  </aside>
                )}
              </div>

              {/* Collapsible News & Market Events Strip */}
              {showNewsPanel && (
                <NewsEventsView
                  compact
                  activeSymbol={selectedSymbol}
                  baseAsset={selectedInstrument.baseAsset}
                  onOpenSettings={() => setActiveNav('SETTINGS')}
                />
              )}
            </div>
          )}

          {activeNav === 'MARKETS' && (
            <MarketsDirectoryView
              catalog={catalog}
              quotesMap={quotesMap}
              watchlist={watchlist}
              onToggleWatchlist={toggleWatchlist}
              onOpenChart={(sym) => selectSymbolAndOpenChart(sym, true)}
            />
          )}

          {activeNav === 'AI_ANALYSIS' && renderAiPanelComponent(false)}

          {activeNav === 'SCANNER' && (
            <MarketScannerView
              onSelectSymbol={(sym) => selectSymbolAndOpenChart(sym, true)}
            />
          )}

          {activeNav === 'NEWS' && (
            <NewsEventsView onOpenSettings={() => setActiveNav('SETTINGS')} />
          )}

          {activeNav === 'BACKTESTING' && (
            <BacktestView
              instrument={selectedInstrument}
              catalog={catalog}
              user={user}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeNav === 'WATCHLIST' && (
            <WatchlistView
              user={user}
              catalog={catalog}
              quotesMap={quotesMap}
              watchlist={watchlist}
              onToggleWatchlist={toggleWatchlist}
              onOpenChart={(sym) => selectSymbolAndOpenChart(sym, true)}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeNav === 'ALERTS' && (
            <AlertsView
              instrument={selectedInstrument}
              quote={selectedQuote}
              user={user}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeNav === 'JOURNAL' && (
            <TradeJournalView
              instrument={selectedInstrument}
              user={user}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeNav === 'PAPER_TRADING' && (
            <PaperTradingView
              instrument={selectedInstrument}
              quote={selectedQuote}
              user={user}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}

          {activeNav === 'SUBSCRIPTION' && (
            <SubscriptionsView
              user={user}
              onRequireAuth={() => setAuthModalOpen(true)}
              onUserRefresh={refreshUser}
            />
          )}

          {activeNav === 'SETTINGS' && (
            <ProfileSettingsView
              user={user}
              onRequireAuth={() => setAuthModalOpen(true)}
              onUserUpdated={(updated) => setUser(updated)}
              onConnectionsUpdated={() => {
                refreshQuotes();
                loadSymbolDetails(selectedSymbol, timeframe);
              }}
            />
          )}

          {activeNav === 'ADMIN_SECURITY' && <AdminSecurityView user={user} />}
        </main>
      </div>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={(u) => {
          setUser(u);
          setAiError('');
          setAiNeedsUpgrade(false);
          if (u.role === 'admin') {
            setPremiumModalOpen(false);
            setActiveNav((prev) => (prev === 'SUBSCRIPTION' ? 'ADMIN_SECURITY' : prev));
          }
          const sessionToken = getStoredSessionToken();
          if (sessionToken && wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: 'AUTH', token: sessionToken }));
          }
          refreshUser();
          refreshQuotes();
        }}
      />

      <PremiumSubscriptionModal
        open={premiumModalOpen && user?.role !== 'admin'}
        onClose={() => setPremiumModalOpen(false)}
        user={user}
        onUserRefresh={() => {
          refreshUser();
          setAiError('');
          setAiNeedsUpgrade(false);
        }}
        onRequireAuth={() => {
          setPremiumModalOpen(false);
          setAuthModalOpen(true);
        }}
        onOpenFullBilling={() => setActiveNav('SUBSCRIPTION')}
      />
    </div>
  );
}

export default App;
