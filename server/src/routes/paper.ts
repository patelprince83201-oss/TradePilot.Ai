import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../security.js';
import {
  cancelPaperOrder,
  getPaperPortfolio,
  placePaperOrder,
  resetPaperAccount,
} from '../services/paperTrading.js';

export const paperRouter = Router();
paperRouter.use(requireAuth);

const orderSchema = z.object({
  symbol: z.string().trim().min(1),
  side: z.enum(['BUY', 'SELL']),
  orderType: z.enum(['MARKET', 'LIMIT']),
  quantity: z.number().positive().max(1000000),
  limitPrice: z.number().positive().optional(),
});

paperRouter.get('/portfolio', async (req: AuthenticatedRequest, res) => {
  const portfolio = await getPaperPortfolio(req.user!.userId);
  res.json(portfolio);
});

paperRouter.post('/orders', async (req: AuthenticatedRequest, res) => {
  const parsed = orderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid paper order.' });
    return;
  }
  try {
    const result = await placePaperOrder({
      userId: req.user!.userId,
      ...parsed.data,
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Paper order failed.' });
  }
});

paperRouter.delete('/orders/:id', (req: AuthenticatedRequest, res) => {
  const cancelled = cancelPaperOrder(req.user!.userId, String(req.params.id));
  if (!cancelled) {
    res.status(404).json({ error: 'Open paper order not found.' });
    return;
  }
  res.json({ ok: true });
});

paperRouter.post('/reset', (req: AuthenticatedRequest, res) => {
  resetPaperAccount(req.user!.userId);
  res.json({ ok: true, message: 'Paper trading wallet reset to ₹10,00,000 INR and $25,000 USD.' });
});
