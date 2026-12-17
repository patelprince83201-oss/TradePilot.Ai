import crypto from 'node:crypto';
import { db } from '../db.js';
import { findInstrument } from '../providers/catalog.js';
import { getQuoteForSymbol, getQuotesForMarket } from '../providers/marketService.js';

export interface PaperOrderInput {
  userId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT';
  quantity: number;
  limitPrice?: number;
}

export function ensurePaperAccount(userId: string): {
  cash_inr: number;
  cash_usd: number;
  updated_at: string;
} {
  let row = db
    .prepare('SELECT cash_inr, cash_usd, updated_at FROM paper_accounts WHERE user_id = ?')
    .get(userId) as { cash_inr: number; cash_usd: number; updated_at: string } | undefined;

  if (!row) {
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO paper_accounts (user_id, cash_inr, cash_usd, updated_at) VALUES (?, ?, ?, ?)'
    ).run(userId, 1000000, 25000, now);
    row = { cash_inr: 1000000, cash_usd: 25000, updated_at: now };
  }
  return row;
}

export function resetPaperAccount(userId: string): void {
  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM paper_positions WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM paper_orders WHERE user_id = ?').run(userId);
    db.prepare(
      `INSERT INTO paper_accounts (user_id, cash_inr, cash_usd, updated_at)
       VALUES (?, 1000000, 25000, ?)
       ON CONFLICT(user_id) DO UPDATE SET cash_inr = 1000000, cash_usd = 25000, updated_at = excluded.updated_at`
    ).run(userId, now);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export async function placePaperOrder(input: PaperOrderInput) {
  const inst = findInstrument(input.symbol);
  if (!inst) {
    throw new Error(`Unsupported symbol: ${input.symbol}`);
  }
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new Error('Quantity must be greater than zero.');
  }
  if (input.orderType === 'LIMIT' && (!input.limitPrice || input.limitPrice <= 0)) {
    throw new Error('Limit price must be positive for LIMIT orders.');
  }

  // Strictly fetch real market quote before paper execution — NEVER invent a price
  const quote = await getQuoteForSymbol(inst.symbol, input.userId);
  if (!quote || quote.status !== 'LIVE' || quote.price === null) {
    throw new Error(
      quote?.message ||
        `Live market price unavailable for ${inst.symbol}. Paper orders only fill against verified real market prices.`
    );
  }

  const realPrice = quote.price;
  const currency = inst.quoteCurrency;
  const account = ensurePaperAccount(input.userId);
  const now = new Date().toISOString();

  // Check immediate limit fill condition against real price
  const canFillNow =
    input.orderType === 'MARKET' ||
    (input.side === 'BUY' && realPrice <= (input.limitPrice ?? 0)) ||
    (input.side === 'SELL' && realPrice >= (input.limitPrice ?? Infinity));

  const execPrice =
    input.orderType === 'MARKET'
      ? realPrice
      : input.side === 'BUY'
        ? Math.min(realPrice, input.limitPrice!)
        : Math.max(realPrice, input.limitPrice!);

  const orderId = crypto.randomUUID();

  if (!canFillNow) {
    // Store open pending paper limit order (never auto-executed on live exchange)
    db.prepare(
      `INSERT INTO paper_orders
       (id, user_id, symbol, market, side, order_type, quantity, limit_price, executed_price, currency, status, data_source, created_at, filled_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'OPEN', ?, ?, NULL)`
    ).run(
      orderId,
      input.userId,
      inst.symbol,
      inst.market,
      input.side,
      input.orderType,
      input.quantity,
      input.limitPrice!,
      currency,
      quote.source,
      now
    );
    return {
      orderId,
      status: 'OPEN',
      executedPrice: null,
      currency,
      dataSource: quote.source,
      executionNotice: 'SIMULATED PAPER LIMIT ORDER — NO LIVE EXCHANGE ORDER PLACED',
    };
  }

  const cashCol = currency === 'INR' ? 'cash_inr' : 'cash_usd';
  const availableCash = currency === 'INR' ? account.cash_inr : account.cash_usd;
  const notional = input.quantity * execPrice;

  db.exec('BEGIN');
  try {
    const existingPos = db
      .prepare('SELECT id, quantity, avg_entry_price FROM paper_positions WHERE user_id = ? AND symbol = ?')
      .get(input.userId, inst.symbol) as
      | { id: string; quantity: number; avg_entry_price: number }
      | undefined;

    if (input.side === 'BUY') {
      if (availableCash < notional) {
        throw new Error(
          `Insufficient virtual ${currency} balance (${availableCash.toFixed(2)} available, ${notional.toFixed(2)} required).`
        );
      }
      db.prepare(`UPDATE paper_accounts SET ${cashCol} = ${cashCol} - ?, updated_at = ? WHERE user_id = ?`).run(
        notional,
        now,
        input.userId
      );

      if (existingPos) {
        const newQty = existingPos.quantity + input.quantity;
        const newAvg =
          (existingPos.quantity * existingPos.avg_entry_price + notional) / newQty;
        db.prepare(
          'UPDATE paper_positions SET quantity = ?, avg_entry_price = ?, updated_at = ? WHERE id = ?'
        ).run(newQty, newAvg, now, existingPos.id);
      } else {
        db.prepare(
          `INSERT INTO paper_positions (id, user_id, symbol, market, quantity, avg_entry_price, currency, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          input.userId,
          inst.symbol,
          inst.market,
          input.quantity,
          execPrice,
          currency,
          now
        );
      }
    } else {
      if (!existingPos || existingPos.quantity < input.quantity) {
        throw new Error(
          `Insufficient paper position in ${inst.symbol} (${existingPos?.quantity ?? 0} held, ${input.quantity} requested).`
        );
      }
      db.prepare(`UPDATE paper_accounts SET ${cashCol} = ${cashCol} + ?, updated_at = ? WHERE user_id = ?`).run(
        notional,
        now,
        input.userId
      );
      const remaining = existingPos.quantity - input.quantity;
      if (remaining <= 1e-8) {
        db.prepare('DELETE FROM paper_positions WHERE id = ?').run(existingPos.id);
      } else {
        db.prepare('UPDATE paper_positions SET quantity = ?, updated_at = ? WHERE id = ?').run(
          remaining,
          now,
          existingPos.id
        );
      }
    }

    db.prepare(
      `INSERT INTO paper_orders
       (id, user_id, symbol, market, side, order_type, quantity, limit_price, executed_price, currency, status, data_source, created_at, filled_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FILLED', ?, ?, ?)`
    ).run(
      orderId,
      input.userId,
      inst.symbol,
      inst.market,
      input.side,
      input.orderType,
      input.quantity,
      input.limitPrice ?? null,
      execPrice,
      currency,
      quote.source,
      now,
      now
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    orderId,
    status: 'FILLED',
    executedPrice: execPrice,
    currency,
    dataSource: quote.source,
    executionNotice: 'SIMULATED PAPER EXECUTION ONLY — NO REAL FUNDS OR LIVE BROKER ORDERS',
  };
}

export async function getPaperPortfolio(userId: string) {
  const account = ensurePaperAccount(userId);
  const positions = db
    .prepare(
      'SELECT id, symbol, market, quantity, avg_entry_price, currency, updated_at FROM paper_positions WHERE user_id = ? ORDER BY updated_at DESC'
    )
    .all(userId) as Array<{
    id: string;
    symbol: string;
    market: string;
    quantity: number;
    avg_entry_price: number;
    currency: 'USD' | 'INR';
    updated_at: string;
  }>;

  const orders = db
    .prepare(
      'SELECT id, symbol, market, side, order_type, quantity, limit_price, executed_price, currency, status, data_source, created_at, filled_at FROM paper_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50'
    )
    .all(userId);

  const quotes = positions.length > 0 ? await getQuotesForMarket(undefined, userId) : [];
  const quoteMap = new Map(quotes.map((q) => [q.symbol, q]));

  const enrichedPositions = positions.map((pos) => {
    const q = quoteMap.get(pos.symbol);
    const currentPrice = q?.status === 'LIVE' ? q.price : null;
    const marketValue = currentPrice !== null ? currentPrice * pos.quantity : null;
    const costBasis = pos.avg_entry_price * pos.quantity;
    const unrealizedPnl = marketValue !== null ? marketValue - costBasis : null;
    const unrealizedPnlPct =
      unrealizedPnl !== null && costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : null;

    return {
      ...pos,
      currentPrice,
      marketValue: marketValue !== null ? Number(marketValue.toFixed(2)) : null,
      unrealizedPnl: unrealizedPnl !== null ? Number(unrealizedPnl.toFixed(2)) : null,
      unrealizedPnlPct: unrealizedPnlPct !== null ? Number(unrealizedPnlPct.toFixed(2)) : null,
      priceStatus: q?.status || 'UPSTREAM_UNAVAILABLE',
    };
  });

  return {
    mode: 'PAPER_TRADING_ONLY',
    cashInr: Number(account.cash_inr.toFixed(2)),
    cashUsd: Number(account.cash_usd.toFixed(2)),
    positions: enrichedPositions,
    orders,
  };
}

export function cancelPaperOrder(userId: string, orderId: string): boolean {
  const result = db
    .prepare(
      "UPDATE paper_orders SET status = 'CANCELLED' WHERE id = ? AND user_id = ? AND status = 'OPEN'"
    )
    .run(orderId, userId);
  return result.changes > 0;
}
