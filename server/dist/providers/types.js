export const ALL_TIMEFRAMES = [
    '1m',
    '3m',
    '5m',
    '15m',
    '30m',
    '1h',
    '2h',
    '4h',
];
export function timeframeToSeconds(tf) {
    switch (tf) {
        case '1m':
            return 60;
        case '3m':
            return 180;
        case '5m':
            return 300;
        case '15m':
            return 900;
        case '30m':
            return 1800;
        case '1h':
            return 3600;
        case '2h':
            return 7200;
        case '4h':
            return 14400;
    }
}
export function getMarketSessionInfo(market) {
    if (market === 'CRYPTO') {
        return { isOpen: true, label: '24/7 Market Open' };
    }
    // Indian market hours: Mon-Fri 09:15 to 15:30 IST (UTC+05:30)
    const nowUtcMs = Date.now();
    const istDate = new Date(nowUtcMs + 330 * 60 * 1000);
    const day = istDate.getUTCDay(); // 0=Sun, 6=Sat
    const minutes = istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
    const isWeekday = day >= 1 && day <= 5;
    const isMarketHours = minutes >= 9 * 60 + 15 && minutes <= 15 * 60 + 30;
    if (isWeekday && isMarketHours) {
        return { isOpen: true, label: 'NSE/BSE Open (IST)' };
    }
    return { isOpen: false, label: 'NSE/BSE Closed (IST)' };
}
export function rangePresetToSeconds(preset) {
    switch (preset) {
        case '1D':
            return 86400;
        case '1W':
            return 7 * 86400;
        case '1M':
            return 30 * 86400;
        case '3M':
            return 90 * 86400;
        case '6M':
            return 180 * 86400;
        case '1Y':
            return 365 * 86400;
        case '2Y':
            return 2 * 365 * 86400;
        case '3Y':
            return 3 * 365 * 86400;
        case '5Y':
            return 5 * 365 * 86400;
        case 'ALL':
            return 10 * 365 * 86400;
    }
}
