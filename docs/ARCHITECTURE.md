# TradePilot — System Architecture & Engineering Plan (Step 1)

This document is the canonical Step 1 architectural specification for **TradePilot**, inspected against the current workspace baseline in `client/` and `server/`. Complete Phase 1–5 implementation proceeds only after reviewing and approving this architecture.

For the interactive summary, see the conversation artifact `architecture_plan.md`.

## 1. Existing Workspace Baseline
- **Frontend (`client/`):** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide React, `lightweight-charts` (`4.2.3`).
- **Backend (`server/`):** Node.js, Express, TypeScript, `ws` WebSockets, Zod, Helmet, `node:sqlite` (MVP storage).
- **Host Services Verified:** MongoDB Server (`Running`), Python `3.13.7`, Node.js `v26.4.0`.

## 2. Target Architecture Summary
- **Frontend:** React + TypeScript + Vite + Tailwind + Lucide + TradingView Lightweight Charts with `ISeriesPrimitive` drawing tools (Trendline, Horizontal Ray, Fibonacci Retracement, Parallel Channel, Price Range, Text) persisted per user/symbol.
- **Backend API Gateway:** Node.js + Express + TypeScript managing auth (JWT + rotating `httpOnly` refresh tokens), market data provider adapters, WebSocket live ticks/alerts, paper trading engine (no live execution), and Razorpay billing/webhooks.
- **Python Analytics Service (`analytics-py/`):** FastAPI + Pandas/NumPy/SciPy microservice for vectorized backtesting, parameter optimization, and Monte Carlo risk analysis.
- **Database:** MongoDB + Mongoose (`users`, `refresh_tokens`, `subscriptions`, `payment_transactions`, `api_connections`, `watchlists`, `chart_drawings`, `alerts`, `alert_events`, `paper_accounts`, `paper_orders`, `paper_positions`, `backtest_runs`, `ai_analyses`).
- **Payments:** Razorpay Subscriptions/Orders (`INR`) with HMAC-SHA256 verification and raw-body idempotent webhook processing.
- **Compliance & Safety:** Zero fake market data, zero unauthorized scraping, explicit commercial vs personal-BYOK licensing boundaries, and strict paper-trading-only execution.
