import { computeAtr } from './indicators.js';
function fitSlope(pts) {
    const n = pts.length;
    if (n < 2)
        return { slope: 0, intercept: pts[0]?.y ?? 0 };
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumXY = 0;
    for (const p of pts) {
        sumX += p.x;
        sumY += p.y;
        sumXX += p.x * p.x;
        sumXY += p.x * p.y;
    }
    const denom = n * sumXX - sumX * sumX;
    if (Math.abs(denom) < 1e-12)
        return { slope: 0, intercept: sumY / n };
    const slope = (n * sumXY - sumX * sumY) / denom;
    const intercept = (sumY - slope * sumX) / n;
    return { slope, intercept };
}
function extractSwingPivots(bars, lookback = 2) {
    const pivots = [];
    for (let i = lookback; i < bars.length - lookback; i++) {
        let isHigh = true;
        let isLow = true;
        for (let j = 1; j <= lookback; j++) {
            if (bars[i].high <= bars[i - j].high || bars[i].high < bars[i + j].high) {
                isHigh = false;
            }
            if (bars[i].low >= bars[i - j].low || bars[i].low > bars[i + j].low) {
                isLow = false;
            }
        }
        if (isHigh) {
            pivots.push({ idx: i, time: bars[i].time, price: bars[i].high, kind: 'HIGH' });
        }
        if (isLow) {
            pivots.push({ idx: i, time: bars[i].time, price: bars[i].low, kind: 'LOW' });
        }
    }
    return pivots;
}
function clusterLevels(values, tolerancePct = 0.008) {
    if (values.length === 0)
        return [];
    const sorted = [...values].sort((a, b) => a - b);
    const clusters = [];
    for (const v of sorted) {
        const lastCluster = clusters[clusters.length - 1];
        if (lastCluster) {
            const avg = lastCluster.reduce((a, b) => a + b, 0) / lastCluster.length;
            if (Math.abs(v - avg) / Math.max(avg, 1e-6) <= tolerancePct) {
                lastCluster.push(v);
                continue;
            }
        }
        clusters.push([v]);
    }
    return clusters.map((c) => Number((c.reduce((a, b) => a + b, 0) / c.length).toFixed(4)));
}
export function detectCandlestickPatterns(bars, timeframe) {
    if (bars.length < 15)
        return [];
    const atrSeries = computeAtr(bars, 14);
    const atr = atrSeries[atrSeries.length - 1] ?? bars[bars.length - 1].close * 0.01;
    const detected = [];
    const n = bars.length;
    const c0 = bars[n - 1];
    const c1 = bars[n - 2];
    const c2 = bars[n - 3];
    const body = (b) => Math.abs(b.close - b.open);
    const range = (b) => Math.max(1e-9, b.high - b.low);
    const upperWick = (b) => b.high - Math.max(b.open, b.close);
    const lowerWick = (b) => Math.min(b.open, b.close) - b.low;
    const recentPriorCloses = bars.slice(-7, -1).map((b) => b.close);
    const priorDownMove = c1.close < recentPriorCloses[0];
    const priorUpMove = c1.close > recentPriorCloses[0];
    // 1. Bullish Engulfing
    if (c1.close < c1.open &&
        c0.close > c0.open &&
        c0.open <= c1.close &&
        c0.close >= c1.open &&
        body(c0) >= body(c1) * 1.05 &&
        body(c0) >= atr * 0.35) {
        detected.push({
            id: `cs-bull-engulf-${c0.time}`,
            name: 'Bullish Engulfing',
            category: 'CANDLESTICK',
            bias: 'BULLISH',
            timeframe,
            confidence: 76,
            explanation: `Bullish candle cleanly engulfed prior bearish body (${c1.open.toFixed(2)} → ${c0.close.toFixed(2)}).`,
            confirmationCondition: `Follow-through close above ${c0.high.toFixed(2)}`,
            invalidationCondition: `Break below engulfing low ${c0.low.toFixed(2)}`,
            markers: [{ time: c0.time, price: c0.low, label: 'Bull Engulfing' }],
        });
    }
    // 2. Bearish Engulfing
    if (c1.close > c1.open &&
        c0.close < c0.open &&
        c0.open >= c1.close &&
        c0.close <= c1.open &&
        body(c0) >= body(c1) * 1.05 &&
        body(c0) >= atr * 0.35) {
        detected.push({
            id: `cs-bear-engulf-${c0.time}`,
            name: 'Bearish Engulfing',
            category: 'CANDLESTICK',
            bias: 'BEARISH',
            timeframe,
            confidence: 76,
            explanation: `Bearish candle completely engulfed prior bullish body, signaling supply absorption.`,
            confirmationCondition: `Follow-through close below ${c0.low.toFixed(2)}`,
            invalidationCondition: `Break above engulfing high ${c0.high.toFixed(2)}`,
            markers: [{ time: c0.time, price: c0.high, label: 'Bear Engulfing' }],
        });
    }
    // 3. Morning Star (3-candle reversal)
    if (c2.close < c2.open &&
        body(c2) >= atr * 0.45 &&
        body(c1) <= body(c2) * 0.45 &&
        c0.close > c0.open &&
        c0.close > (c2.open + c2.close) / 2) {
        detected.push({
            id: `cs-morning-star-${c0.time}`,
            name: 'Morning Star',
            category: 'CANDLESTICK',
            bias: 'BULLISH',
            timeframe,
            confidence: 78,
            explanation: `3-bar bullish reversal closed above midpoint of initial bearish candle.`,
            confirmationCondition: `Sustained hold above ${(c2.open + c2.close) / 2}`,
            invalidationCondition: `Close below 3-bar trough ${Math.min(c2.low, c1.low, c0.low).toFixed(2)}`,
            markers: [{ time: c0.time, price: c1.low, label: 'Morning Star' }],
        });
    }
    // 4. Evening Star (3-candle reversal)
    if (c2.close > c2.open &&
        body(c2) >= atr * 0.45 &&
        body(c1) <= body(c2) * 0.45 &&
        c0.close < c0.open &&
        c0.close < (c2.open + c2.close) / 2) {
        detected.push({
            id: `cs-evening-star-${c0.time}`,
            name: 'Evening Star',
            category: 'CANDLESTICK',
            bias: 'BEARISH',
            timeframe,
            confidence: 78,
            explanation: `3-bar bearish reversal closed below midpoint of prior bullish expansion candle.`,
            confirmationCondition: `Downside follow-through below ${c0.low.toFixed(2)}`,
            invalidationCondition: `Close above peak ${Math.max(c2.high, c1.high, c0.high).toFixed(2)}`,
            markers: [{ time: c0.time, price: c1.high, label: 'Evening Star' }],
        });
    }
    // 5. Hammer & Bullish Pin Bar
    const rng0 = range(c0);
    const b0 = body(c0);
    const lw0 = lowerWick(c0);
    const uw0 = upperWick(c0);
    if (rng0 >= atr * 0.5 && lw0 >= rng0 * 0.6 && uw0 <= rng0 * 0.18 && b0 > 0) {
        const isHammer = priorDownMove && lw0 >= b0 * 2;
        detected.push({
            id: `cs-pin-bull-${c0.time}`,
            name: isHammer ? 'Hammer / Bullish Pin Bar' : 'Pin Bar (Bullish)',
            category: 'CANDLESTICK',
            bias: 'BULLISH',
            timeframe,
            confidence: isHammer ? 74 : 69,
            explanation: `Long lower rejection wick (${((lw0 / rng0) * 100).toFixed(0)}% of candle) defended downside liquidity.`,
            confirmationCondition: `Break above pin high ${c0.high.toFixed(2)}`,
            invalidationCondition: `Break below rejection wick ${c0.low.toFixed(2)}`,
            markers: [{ time: c0.time, price: c0.low, label: isHammer ? 'Hammer' : 'Pin Bar' }],
        });
    }
    // 6. Shooting Star & Bearish Pin Bar
    if (rng0 >= atr * 0.5 && uw0 >= rng0 * 0.6 && lw0 <= rng0 * 0.18 && b0 > 0) {
        const isStar = priorUpMove && uw0 >= b0 * 2;
        detected.push({
            id: `cs-pin-bear-${c0.time}`,
            name: isStar ? 'Shooting Star / Bearish Pin Bar' : 'Pin Bar (Bearish)',
            category: 'CANDLESTICK',
            bias: 'BEARISH',
            timeframe,
            confidence: isStar ? 74 : 69,
            explanation: `Extended upper rejection wick (${((uw0 / rng0) * 100).toFixed(0)}% of candle) shows seller supply.`,
            confirmationCondition: `Break below pin low ${c0.low.toFixed(2)}`,
            invalidationCondition: `Break above rejection wick ${c0.high.toFixed(2)}`,
            markers: [{ time: c0.time, price: c0.high, label: isStar ? 'Shooting Star' : 'Pin Bar' }],
        });
    }
    // 7. Doji (only on meaningful range vs ATR)
    if (rng0 >= atr * 0.5 && b0 <= rng0 * 0.1) {
        detected.push({
            id: `cs-doji-${c0.time}`,
            name: 'Doji',
            category: 'CANDLESTICK',
            bias: 'NEUTRAL',
            timeframe,
            confidence: 65,
            explanation: `Tight open-close equilibrium (${((b0 / rng0) * 100).toFixed(1)}% body) reflects buyer/seller indecision.`,
            confirmationCondition: `Directional break above ${c0.high.toFixed(2)} or below ${c0.low.toFixed(2)}`,
            invalidationCondition: `Failed breakout reversing across doji midpoint`,
            markers: [{ time: c0.time, price: c0.high, label: 'Doji' }],
        });
    }
    return detected;
}
export function detectChartPatterns(bars, timeframe) {
    if (bars.length < 45)
        return [];
    const slice = bars.slice(-70);
    const pivots = extractSwingPivots(slice, 2);
    const highs = pivots.filter((p) => p.kind === 'HIGH');
    const lows = pivots.filter((p) => p.kind === 'LOW');
    const lastClose = slice[slice.length - 1].close;
    const lastTime = slice[slice.length - 1].time;
    const atr = computeAtr(slice, 14).slice(-1)[0] ?? lastClose * 0.015;
    const patterns = [];
    // 1. Double Bottom
    if (lows.length >= 2) {
        const l1 = lows[lows.length - 2];
        const l2 = lows[lows.length - 1];
        const diffPct = Math.abs(l1.price - l2.price) / Math.max(l1.price, 1);
        if (l2.idx - l1.idx >= 6 && diffPct <= 0.014 && lastClose > l2.price * 1.003) {
            const neckline = Math.max(...slice.slice(l1.idx, l2.idx + 1).map((b) => b.high));
            patterns.push({
                id: `cp-dbl-bot-${l2.time}`,
                name: 'Double Bottom',
                category: 'CHART',
                bias: 'BULLISH',
                timeframe,
                confidence: 75,
                explanation: `Two aligned swing lows near ${((l1.price + l2.price) / 2).toFixed(2)} separated by ${l2.idx - l1.idx} bars.`,
                confirmationCondition: `Break & close above neckline ${neckline.toFixed(2)}`,
                invalidationCondition: `Break below support floor ${Math.min(l1.price, l2.price).toFixed(2)}`,
                markers: [
                    { time: l1.time, price: l1.price, label: 'Bottom 1' },
                    { time: l2.time, price: l2.price, label: 'Bottom 2' },
                ],
            });
        }
    }
    // 2. Double Top
    if (highs.length >= 2) {
        const h1 = highs[highs.length - 2];
        const h2 = highs[highs.length - 1];
        const diffPct = Math.abs(h1.price - h2.price) / Math.max(h1.price, 1);
        if (h2.idx - h1.idx >= 6 && diffPct <= 0.014 && lastClose < h2.price * 0.997) {
            const neckline = Math.min(...slice.slice(h1.idx, h2.idx + 1).map((b) => b.low));
            patterns.push({
                id: `cp-dbl-top-${h2.time}`,
                name: 'Double Top',
                category: 'CHART',
                bias: 'BEARISH',
                timeframe,
                confidence: 75,
                explanation: `Two aligned resistance peaks near ${((h1.price + h2.price) / 2).toFixed(2)} separated by ${h2.idx - h1.idx} bars.`,
                confirmationCondition: `Break & close below neckline ${neckline.toFixed(2)}`,
                invalidationCondition: `Reclaim above resistance peak ${Math.max(h1.price, h2.price).toFixed(2)}`,
                markers: [
                    { time: h1.time, price: h1.price, label: 'Top 1' },
                    { time: h2.time, price: h2.price, label: 'Top 2' },
                ],
            });
        }
    }
    // 3. Head and Shoulders / Inverse Head and Shoulders
    if (highs.length >= 3) {
        const [ls, head, rs] = highs.slice(-3);
        const shouldersDiff = Math.abs(ls.price - rs.price) / Math.max(ls.price, 1);
        if (head.price > ls.price * 1.008 &&
            head.price > rs.price * 1.008 &&
            shouldersDiff <= 0.025 &&
            head.idx - ls.idx >= 4 &&
            rs.idx - head.idx >= 4) {
            const neckline = Math.min(...slice.slice(ls.idx, rs.idx + 1).map((b) => b.low));
            patterns.push({
                id: `cp-hs-${rs.time}`,
                name: 'Head and Shoulders',
                category: 'CHART',
                bias: 'BEARISH',
                timeframe,
                confidence: 77,
                explanation: `Center head (${head.price.toFixed(2)}) flanked by balanced left/right shoulders (${ls.price.toFixed(2)} / ${rs.price.toFixed(2)}).`,
                confirmationCondition: `Breakdown close below neckline ${neckline.toFixed(2)}`,
                invalidationCondition: `Break above right shoulder ${rs.price.toFixed(2)}`,
                markers: [
                    { time: ls.time, price: ls.price, label: 'LS' },
                    { time: head.time, price: head.price, label: 'Head' },
                    { time: rs.time, price: rs.price, label: 'RS' },
                ],
            });
        }
    }
    if (lows.length >= 3) {
        const [ls, head, rs] = lows.slice(-3);
        const shouldersDiff = Math.abs(ls.price - rs.price) / Math.max(ls.price, 1);
        if (head.price < ls.price * 0.992 &&
            head.price < rs.price * 0.992 &&
            shouldersDiff <= 0.025 &&
            head.idx - ls.idx >= 4 &&
            rs.idx - head.idx >= 4) {
            const neckline = Math.max(...slice.slice(ls.idx, rs.idx + 1).map((b) => b.high));
            patterns.push({
                id: `cp-ihs-${rs.time}`,
                name: 'Inverse Head and Shoulders',
                category: 'CHART',
                bias: 'BULLISH',
                timeframe,
                confidence: 77,
                explanation: `Deeper center trough (${head.price.toFixed(2)}) flanked by balanced shoulders (${ls.price.toFixed(2)} / ${rs.price.toFixed(2)}).`,
                confirmationCondition: `Breakout close above neckline ${neckline.toFixed(2)}`,
                invalidationCondition: `Drop below right shoulder ${rs.price.toFixed(2)}`,
                markers: [
                    { time: ls.time, price: ls.price, label: 'LS' },
                    { time: head.time, price: head.price, label: 'Inv Head' },
                    { time: rs.time, price: rs.price, label: 'RS' },
                ],
            });
        }
    }
    // 4. Triangles & Wedges (from last >=3 swing highs and >=3 swing lows)
    if (highs.length >= 3 && lows.length >= 3) {
        const h3 = highs.slice(-3);
        const l3 = lows.slice(-3);
        const upperFit = fitSlope(h3.map((p) => ({ x: p.idx, y: p.price })));
        const lowerFit = fitSlope(l3.map((p) => ({ x: p.idx, y: p.price })));
        const flatThresh = (atr / Math.max(1, h3[2].idx - h3[0].idx)) * 0.18;
        const isUpperFlat = Math.abs(upperFit.slope) <= flatThresh;
        const isLowerFlat = Math.abs(lowerFit.slope) <= flatThresh;
        const currentUpper = upperFit.slope * (slice.length - 1) + upperFit.intercept;
        const currentLower = lowerFit.slope * (slice.length - 1) + lowerFit.intercept;
        const converging = currentUpper > currentLower && upperFit.slope < lowerFit.slope;
        if (converging) {
            if (isUpperFlat && lowerFit.slope > flatThresh) {
                patterns.push({
                    id: `cp-asc-tri-${lastTime}`,
                    name: 'Ascending Triangle',
                    category: 'CHART',
                    bias: 'BULLISH',
                    timeframe,
                    confidence: 74,
                    explanation: `Horizontal ceiling resistance near ${h3[2].price.toFixed(2)} with rising higher lows.`,
                    confirmationCondition: `Impulse breakout close above ${currentUpper.toFixed(2)}`,
                    invalidationCondition: `Break below rising support trendline ${currentLower.toFixed(2)}`,
                    markers: [
                        { time: h3[0].time, price: h3[0].price, endTime: lastTime, endPrice: currentUpper, label: 'Asc Tri Cap' },
                        { time: l3[0].time, price: l3[0].price, endTime: lastTime, endPrice: currentLower, label: 'Asc Tri Base' },
                    ],
                });
            }
            else if (isLowerFlat && upperFit.slope < -flatThresh) {
                patterns.push({
                    id: `cp-desc-tri-${lastTime}`,
                    name: 'Descending Triangle',
                    category: 'CHART',
                    bias: 'BEARISH',
                    timeframe,
                    confidence: 74,
                    explanation: `Flat floor support near ${l3[2].price.toFixed(2)} compressed by declining lower highs.`,
                    confirmationCondition: `Breakdown close below floor ${currentLower.toFixed(2)}`,
                    invalidationCondition: `Breakout above descending resistance ${currentUpper.toFixed(2)}`,
                    markers: [
                        { time: h3[0].time, price: h3[0].price, endTime: lastTime, endPrice: currentUpper, label: 'Desc Tri' },
                    ],
                });
            }
            else if (upperFit.slope < -flatThresh && lowerFit.slope > flatThresh) {
                patterns.push({
                    id: `cp-sym-tri-${lastTime}`,
                    name: 'Symmetrical Triangle',
                    category: 'CHART',
                    bias: 'NEUTRAL',
                    timeframe,
                    confidence: 71,
                    explanation: `Converging lower highs and higher lows indicate volatility coiling before expansion.`,
                    confirmationCondition: `Decisive close outside apex bounds (${currentLower.toFixed(2)} – ${currentUpper.toFixed(2)})`,
                    invalidationCondition: `False breakout returning inside triangle range`,
                    markers: [
                        { time: h3[0].time, price: h3[0].price, endTime: lastTime, endPrice: currentUpper, label: 'Sym Triangle' },
                    ],
                });
            }
            else if (upperFit.slope > flatThresh && lowerFit.slope > upperFit.slope * 1.15) {
                patterns.push({
                    id: `cp-rise-wedge-${lastTime}`,
                    name: 'Rising Wedge',
                    category: 'CHART',
                    bias: 'BEARISH',
                    timeframe,
                    confidence: 72,
                    explanation: `Both highs and lows step up in a narrowing upward-sloping wedge, warning of exhaustion.`,
                    confirmationCondition: `Breakdown below lower wedge rail ${currentLower.toFixed(2)}`,
                    invalidationCondition: `Strong expansion above upper rail ${currentUpper.toFixed(2)}`,
                    markers: [
                        { time: l3[0].time, price: l3[0].price, endTime: lastTime, endPrice: currentLower, label: 'Rising Wedge' },
                    ],
                });
            }
            else if (lowerFit.slope < -flatThresh && upperFit.slope < lowerFit.slope * 1.15) {
                patterns.push({
                    id: `cp-fall-wedge-${lastTime}`,
                    name: 'Falling Wedge',
                    category: 'CHART',
                    bias: 'BULLISH',
                    timeframe,
                    confidence: 72,
                    explanation: `Narrowing downward-sloping wedge shows diminishing selling pressure.`,
                    confirmationCondition: `Breakout above upper wedge rail ${currentUpper.toFixed(2)}`,
                    invalidationCondition: `Breakdown below lower rail ${currentLower.toFixed(2)}`,
                    markers: [
                        { time: h3[0].time, price: h3[0].price, endTime: lastTime, endPrice: currentUpper, label: 'Falling Wedge' },
                    ],
                });
            }
        }
    }
    // 5. Bullish / Bearish Flag (Impulse Pole followed by tight counter-trend consolidation)
    if (slice.length >= 25) {
        const pole = slice.slice(-25, -10);
        const flag = slice.slice(-10);
        const poleMove = pole[pole.length - 1].close - pole[0].open;
        const flagFit = fitSlope(flag.map((b, i) => ({ x: i, y: b.close })));
        const flagRange = Math.max(...flag.map((b) => b.high)) - Math.min(...flag.map((b) => b.low));
        if (poleMove >= atr * 3.0 && flagFit.slope <= 0 && flagRange <= Math.abs(poleMove) * 0.5) {
            const flagHigh = Math.max(...flag.map((b) => b.high));
            const flagLow = Math.min(...flag.map((b) => b.low));
            patterns.push({
                id: `cp-bull-flag-${lastTime}`,
                name: 'Bullish Flag',
                category: 'CHART',
                bias: 'BULLISH',
                timeframe,
                confidence: 73,
                explanation: `Strong upward pole (+${poleMove.toFixed(2)}) followed by orderly downward pullback channel.`,
                confirmationCondition: `Close above flag upper rail ${flagHigh.toFixed(2)}`,
                invalidationCondition: `Close below flag floor ${flagLow.toFixed(2)}`,
                markers: [{ time: flag[0].time, price: flagHigh, endTime: lastTime, endPrice: flagLow, label: 'Bull Flag' }],
            });
        }
        else if (poleMove <= -atr * 3.0 && flagFit.slope >= 0 && flagRange <= Math.abs(poleMove) * 0.5) {
            const flagHigh = Math.max(...flag.map((b) => b.high));
            const flagLow = Math.min(...flag.map((b) => b.low));
            patterns.push({
                id: `cp-bear-flag-${lastTime}`,
                name: 'Bearish Flag',
                category: 'CHART',
                bias: 'BEARISH',
                timeframe,
                confidence: 73,
                explanation: `Sharp downward impulse (${poleMove.toFixed(2)}) followed by shallow upward counter-channel.`,
                confirmationCondition: `Close below flag floor ${flagLow.toFixed(2)}`,
                invalidationCondition: `Close above flag ceiling ${flagHigh.toFixed(2)}`,
                markers: [{ time: flag[0].time, price: flagHigh, endTime: lastTime, endPrice: flagLow, label: 'Bear Flag' }],
            });
        }
    }
    return patterns;
}
export function analyzeMarketStructureDetailed(bars, timeframe) {
    const window = bars.slice(-90);
    const pivots = extractSwingPivots(window, 2);
    const swingHighs = pivots.filter((p) => p.kind === 'HIGH');
    const swingLows = pivots.filter((p) => p.kind === 'LOW');
    const lastClose = window[window.length - 1]?.close ?? 0;
    let trendStructure = 'CONSOLIDATION';
    if (swingHighs.length >= 2 && swingLows.length >= 2) {
        const hh = swingHighs[swingHighs.length - 1].price > swingHighs[swingHighs.length - 2].price;
        const hl = swingLows[swingLows.length - 1].price > swingLows[swingLows.length - 2].price;
        const lh = swingHighs[swingHighs.length - 1].price < swingHighs[swingHighs.length - 2].price;
        const ll = swingLows[swingLows.length - 1].price < swingLows[swingLows.length - 2].price;
        if (hh && hl)
            trendStructure = 'HH/HL UPTREND';
        else if (lh && ll)
            trendStructure = 'LH/LL DOWNTREND';
    }
    const supportLevels = clusterLevels(swingLows.map((l) => l.price).filter((p) => p <= lastClose * 1.005)).slice(-3).reverse();
    const resistanceLevels = clusterLevels(swingHighs.map((h) => h.price).filter((p) => p >= lastClose * 0.995)).slice(0, 3);
    const structureSignals = [];
    if (window.length < 15) {
        return { trendStructure, pivots, swingHighs, swingLows, supportLevels, resistanceLevels, structureSignals };
    }
    const latestBar = window[window.length - 1];
    const atr = computeAtr(window, 14).slice(-1)[0] ?? lastClose * 0.01;
    // Break of Structure (BOS) & Change of Character (CHoCH)
    if (swingHighs.length >= 2 && swingLows.length >= 2) {
        const prevHigh = swingHighs[swingHighs.length - 1];
        const prevLow = swingLows[swingLows.length - 1];
        if (latestBar.close > prevHigh.price && prevHigh.idx < window.length - 2) {
            const isChoch = trendStructure === 'LH/LL DOWNTREND';
            structureSignals.push({
                id: `ms-${isChoch ? 'choch' : 'bos'}-bull-${latestBar.time}`,
                name: isChoch ? 'Change of Character (Bullish CHoCH)' : 'Break of Structure (Bullish BOS)',
                category: 'STRUCTURE',
                bias: 'BULLISH',
                timeframe,
                confidence: isChoch ? 76 : 78,
                explanation: `Price closed above prior swing high (${prevHigh.price.toFixed(2)}), confirming ${isChoch ? 'bearish-to-bullish structural shift' : 'uptrend continuation'}.`,
                confirmationCondition: `Hold above broken swing level ${prevHigh.price.toFixed(2)}`,
                invalidationCondition: `Close back below swing low ${prevLow.price.toFixed(2)}`,
                markers: [
                    {
                        time: prevHigh.time,
                        price: prevHigh.price,
                        endTime: latestBar.time,
                        endPrice: prevHigh.price,
                        label: isChoch ? 'Bullish CHoCH' : 'Bullish BOS',
                    },
                ],
            });
        }
        else if (latestBar.close < prevLow.price && prevLow.idx < window.length - 2) {
            const isChoch = trendStructure === 'HH/HL UPTREND';
            structureSignals.push({
                id: `ms-${isChoch ? 'choch' : 'bos'}-bear-${latestBar.time}`,
                name: isChoch ? 'Change of Character (Bearish CHoCH)' : 'Break of Structure (Bearish BOS)',
                category: 'STRUCTURE',
                bias: 'BEARISH',
                timeframe,
                confidence: isChoch ? 76 : 78,
                explanation: `Price closed below prior swing low (${prevLow.price.toFixed(2)}), confirming ${isChoch ? 'bullish-to-bearish structural shift' : 'downtrend continuation'}.`,
                confirmationCondition: `Stay capped below broken level ${prevLow.price.toFixed(2)}`,
                invalidationCondition: `Reclaim above swing high ${prevHigh.price.toFixed(2)}`,
                markers: [
                    {
                        time: prevLow.time,
                        price: prevLow.price,
                        endTime: latestBar.time,
                        endPrice: prevLow.price,
                        label: isChoch ? 'Bearish CHoCH' : 'Bearish BOS',
                    },
                ],
            });
        }
        // Liquidity Sweep (recent bar pierces swing extremity & rejects back inside)
        if (latestBar.low < prevLow.price && latestBar.close > prevLow.price && prevLow.idx < window.length - 2) {
            structureSignals.push({
                id: `ms-sweep-bull-${latestBar.time}`,
                name: 'Liquidity Sweep (Sell-Side Sweep)',
                category: 'STRUCTURE',
                bias: 'BULLISH',
                timeframe,
                confidence: 73,
                explanation: `Wick swept liquidity below ${prevLow.price.toFixed(2)} and reclaimed back above support.`,
                confirmationCondition: `Bullish close above ${latestBar.high.toFixed(2)}`,
                invalidationCondition: `Decisive close below sweep low ${latestBar.low.toFixed(2)}`,
                markers: [{ time: latestBar.time, price: latestBar.low, label: 'SSL Sweep' }],
            });
        }
        else if (latestBar.high > prevHigh.price && latestBar.close < prevHigh.price && prevHigh.idx < window.length - 2) {
            structureSignals.push({
                id: `ms-sweep-bear-${latestBar.time}`,
                name: 'Liquidity Sweep (Buy-Side Sweep)',
                category: 'STRUCTURE',
                bias: 'BEARISH',
                timeframe,
                confidence: 73,
                explanation: `Wick spiked above resistance ${prevHigh.price.toFixed(2)} and closed back below, trapping breakout buyers.`,
                confirmationCondition: `Bearish follow-through below ${latestBar.low.toFixed(2)}`,
                invalidationCondition: `Clean close above sweep high ${latestBar.high.toFixed(2)}`,
                markers: [{ time: latestBar.time, price: latestBar.high, label: 'BSL Sweep' }],
            });
        }
    }
    // Reliable Fair Value Gap (FVG) — unmitigated 3-candle imbalance >= 0.3 * ATR in last 25 bars
    const fvgStart = Math.max(2, window.length - 25);
    for (let i = window.length - 1; i >= fvgStart; i--) {
        const b0 = window[i - 2];
        const b2 = window[i];
        if (b2.low > b0.high && b2.low - b0.high >= atr * 0.3) {
            const mitigated = window.slice(i + 1).some((after) => after.low <= b0.high);
            if (!mitigated) {
                structureSignals.push({
                    id: `ms-fvg-bull-${b2.time}`,
                    name: 'Fair Value Gap (Bullish FVG)',
                    category: 'STRUCTURE',
                    bias: 'BULLISH',
                    timeframe,
                    confidence: 70,
                    explanation: `Unmitigated 3-bar bullish imbalance zone (${b0.high.toFixed(2)} – ${b2.low.toFixed(2)}).`,
                    confirmationCondition: `Support reaction if price retests FVG zone`,
                    invalidationCondition: `Full close below ${b0.high.toFixed(2)}`,
                    markers: [
                        {
                            time: b0.time,
                            price: b0.high,
                            endTime: latestBar.time,
                            zoneLow: b0.high,
                            zoneHigh: b2.low,
                            label: 'Bull FVG',
                        },
                    ],
                });
                break;
            }
        }
        else if (b2.high < b0.low && b0.low - b2.high >= atr * 0.3) {
            const mitigated = window.slice(i + 1).some((after) => after.high >= b0.low);
            if (!mitigated) {
                structureSignals.push({
                    id: `ms-fvg-bear-${b2.time}`,
                    name: 'Fair Value Gap (Bearish FVG)',
                    category: 'STRUCTURE',
                    bias: 'BEARISH',
                    timeframe,
                    confidence: 70,
                    explanation: `Unmitigated 3-bar bearish imbalance zone (${b2.high.toFixed(2)} – ${b0.low.toFixed(2)}).`,
                    confirmationCondition: `Resistance rejection if price retests FVG zone`,
                    invalidationCondition: `Full close above ${b0.low.toFixed(2)}`,
                    markers: [
                        {
                            time: b0.time,
                            price: b0.low,
                            endTime: latestBar.time,
                            zoneLow: b2.high,
                            zoneHigh: b0.low,
                            label: 'Bear FVG',
                        },
                    ],
                });
                break;
            }
        }
    }
    return {
        trendStructure,
        pivots,
        swingHighs,
        swingLows,
        supportLevels,
        resistanceLevels,
        structureSignals,
    };
}
export function detectAllPatterns(bars, timeframe) {
    const structure = analyzeMarketStructureDetailed(bars, timeframe);
    const candlePatterns = detectCandlestickPatterns(bars, timeframe);
    const chartPatterns = detectChartPatterns(bars, timeframe);
    return {
        patterns: [...candlePatterns, ...chartPatterns, ...structure.structureSignals],
        structure,
    };
}
