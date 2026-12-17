import { Router } from 'express';
import {
  getMarketIntelligenceFeed,
  type NewsCategory,
} from '../services/newsIntelligence.js';

export const newsRouter = Router();

const VALID_CATEGORIES = new Set<NewsCategory>([
  'INDIAN_STOCK_MARKET',
  'GLOBAL_FINANCIAL',
  'CRYPTO',
  'COMPANY_SPECIFIC',
  'SECTOR',
  'ECONOMIC_CALENDAR',
]);

newsRouter.get('/', async (req, res) => {
  const categoryParam = String(req.query.category || '').trim().toUpperCase();
  const { items, sourceStatus } = await getMarketIntelligenceFeed();

  const filtered =
    categoryParam && VALID_CATEGORIES.has(categoryParam as NewsCategory)
      ? items.filter((item) => item.category === categoryParam)
      : items;

  const categoryCounts: Record<NewsCategory, number> = {
    INDIAN_STOCK_MARKET: 0,
    GLOBAL_FINANCIAL: 0,
    CRYPTO: 0,
    COMPANY_SPECIFIC: 0,
    SECTOR: 0,
    ECONOMIC_CALENDAR: 0,
  };
  for (const it of items) {
    categoryCounts[it.category] += 1;
  }

  res.json({
    items: filtered,
    totalCount: items.length,
    categoryCounts,
    sourceStatus,
  });
});
