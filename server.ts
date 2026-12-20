import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  getAgentExecutionLogsForCompany,
  getChatMessagesForSession,
  listChatSessionsForUser,
  runAgenticConversation,
} from './src/services/agentService.ts';
import {
  type AuthContext,
  getAuditLogsForCompany,
  logAuditEvent,
  syncUserAndCompany,
  updateCompanySettings,
} from './src/services/auditService.ts';
import { getHistoricalCandles, getQuoteForSymbol, searchMarketStocks } from './src/services/marketDataService.ts';
import {
  generateNewsAiSummary,
  listFinancialNews,
  refreshFinancialNews,
} from './src/services/newsService.ts';
import {
  addInvestmentTransaction,
  deleteInvestmentHolding,
  editInvestmentHolding,
  ensureStarterPortfolioIfNew,
  getCompanyPortfolioSummary,
  getPortfolioAnalytics,
  getTransactionsForCompany,
  getWatchlistForCompany,
  importTransactionsFromCsv,
  toggleWatchlistItem,
} from './src/services/portfolioService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Sliding-window API rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip}:${req.path.startsWith('/api/ai') ? 'ai' : 'api'}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxRequests) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait briefly and try again.' });
      return;
    }
    bucket.count += 1;
    return next();
  };
}

app.use('/api', rateLimit(180, 60_000));
app.use('/api/ai', rateLimit(30, 60_000));

interface AuthedContextRequest extends AuthRequest {
  ctx?: AuthContext;
}

const attachContext = async (
  req: AuthedContextRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    req.ctx = await syncUserAndCompany({
      uid: req.user.uid,
      email: req.user.email ?? '',
      displayName: req.user.name ?? '',
      photoUrl: req.user.picture ?? '',
    });
    next();
  } catch (err) {
    console.error('Failed to resolve user context:', err);
    res.status(500).json({ error: 'Failed to load company workspace.' });
  }
};

function handleRouteError(res: Response, error: unknown, fallbackMessage: string) {
  const message = error instanceof Error ? error.message : fallbackMessage;
  if (message.startsWith('FORBIDDEN:')) {
    res.status(403).json({ error: message.replace('FORBIDDEN:', '').trim() });
    return;
  }
  if (
    message.includes('required') ||
    message.includes('must be') ||
    message.includes('Invalid') ||
    message.includes('Cannot sell') ||
    message.includes('CSV') ||
    message.includes('not found')
  ) {
    res.status(400).json({ error: message });
    return;
  }
  console.error(fallbackMessage, error);
  res.status(500).json({ error: fallbackMessage });
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'equipulse-treasury-api', timestamp: new Date().toISOString() });
});

// Auth session sync & initial starter portfolio bootstrap
app.post('/api/auth/session', requireAuth, attachContext, async (req: AuthedContextRequest, res) => {
  try {
    const ctx = req.ctx!;
    await ensureStarterPortfolioIfNew(ctx.companyId, ctx.userId);
    await logAuditEvent({
      companyId: ctx.companyId,
      userId: ctx.userId,
      action: 'USER_LOGIN',
      entityType: 'user',
      entityId: String(ctx.userId),
      ipAddress: req.ip ?? '',
    });
    res.json({ profile: ctx });
  } catch (error) {
    handleRouteError(res, error, 'Failed to initialize session.');
  }
});

app.patch('/api/company', requireAuth, attachContext, async (req: AuthedContextRequest, res) => {
  try {
    const ctx = req.ctx!;
    const { name, baseCurrency } = req.body as { name?: string; baseCurrency?: string };
    if (!name || !name.trim()) {
      res.status(400).json({ error: 'Company name is required.' });
      return;
    }
    const currency = baseCurrency === 'USD' ? 'USD' : 'INR';
    const updated = await updateCompanySettings(ctx.companyId, ctx.userId, name, currency);
    res.json({ company: updated });
  } catch (error) {
    handleRouteError(res, error, 'Failed to update company settings.');
  }
});

app.get('/api/audit-logs', requireAuth, attachContext, async (req: AuthedContextRequest, res) => {
  try {
    const logs = await getAuditLogsForCompany(req.ctx!.companyId, 50);
    res.json({ logs });
  } catch (error) {
    handleRouteError(res, error, 'Failed to load audit logs.');
  }
});

// Dashboard endpoint
app.get('/api/dashboard', requireAuth, attachContext, async (req: AuthedContextRequest, res) => {
  try {
    const ctx = req.ctx!;
    const rawTf = String(req.query.timeframe || 'monthly').toLowerCase();
    const timeframe =
      rawTf === 'daily' || rawTf === 'weekly' || rawTf === 'monthly' || rawTf === 'yearly'
        ? rawTf
        : 'monthly';

    const analytics = await getPortfolioAnalytics(ctx.companyId, timeframe);
    const portfolioSymbols = analytics.summary.holdings.map((h) => h.symbol);
    const latestNews = await listFinancialNews({
      symbols: portfolioSymbols,
      limit: 6,
    });

    res.json({
      profile: ctx,
      analytics,
      latestNews,
    });
  } catch (error) {
    handleRouteError(res, error, 'Failed to load dashboard intelligence.');
  }
});

// Investments Module endpoints
app.get('/api/investments', requireAuth, attachContext, async (req: AuthedContextRequest, res) => {
  try {
    const ctx = req.ctx!;
    const [summary, ledger, watchlist] = await Promise.all([
      getCompanyPortfolioSummary(ctx.companyId),
      getTransactionsForCompany(ctx.companyId),
      getWatchlistForCompany(ctx.companyId),
    ]);
    res.json({ summary, transactions: ledger, watchlist });
  } catch (error) {
    handleRouteError(res, error, 'Failed to load investments.');
  }
});

app.post(
  '/api/investments/transactions',
  requireAuth,
  attachContext,
  async (req: AuthedContextRequest, res) => {
    try {
      const ctx = req.ctx!;
      const body = req.body as {
        symbol?: string;
        name?: string;
        exchange?: string;
        sector?: string;
        currency?: string;
        type?: 'BUY' | 'SELL';
        quantity?: number;
        price?: number;
        fees?: number;
        tradeDate?: string;
        notes?: string;
      };

      const result = await addInvestmentTransaction({
        companyId: ctx.companyId,
        userId: ctx.userId,
        role: ctx.role,
        symbol: body.symbol ?? '',
        name: body.name,
        exchange: body.exchange,
        sector: body.sector,
        currency: body.currency,
        type: body.type === 'SELL' ? 'SELL' : 'BUY',
        quantity: Number(body.quantity),
        price: Number(body.price),
        fees: body.fees !== undefined ? Number(body.fees) : 0,
        tradeDate: body.tradeDate ?? new Date().toISOString().slice(0, 10),
        notes: body.notes,
      });

      res.status(201).json(result);
    } catch (error) {
      handleRouteError(res, error, 'Failed to record investment transaction.');
    }
  },
);

app.put(
  '/api/investments/:symbol',
  requireAuth,
  attachContext,
  async (req: AuthedContextRequest, res) => {
    try {
      const ctx = req.ctx!;
      const body = req.body as {
        quantity?: number;
        averagePurchasePrice?: number;
        purchaseDate?: string;
        notes?: string;
      };
      const result = await editInvestmentHolding({
        companyId: ctx.companyId,
        userId: ctx.userId,
        role: ctx.role,
        symbol: req.params.symbol,
        quantity: Number(body.quantity),
        averagePurchasePrice: Number(body.averagePurchasePrice),
        purchaseDate: body.purchaseDate ?? new Date().toISOString().slice(0, 10),
        notes: body.notes,
      });
      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Failed to update investment.');
    }
  },
);

app.delete(
  '/api/investments/:symbol',
  requireAuth,
  attachContext,
  async (req: AuthedContextRequest, res) => {
    try {
      const ctx = req.ctx!;
      const result = await deleteInvestmentHolding({
        companyId: ctx.companyId,
        userId: ctx.userId,
        role: ctx.role,
        symbol: req.params.symbol,
      });
      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Failed to delete investment.');
    }
  },
);

app.post(
  '/api/investments/import-csv',
  requireAuth,
  attachContext,
  async (req: AuthedContextRequest, res) => {
    try {
      const ctx = req.ctx!;
      const { csvText } = req.body as { csvText?: string };
      if (!csvText || typeof csvText !== 'string') {
        res.status(400).json({ error: 'CSV content is required.' });
        return;
      }
      const result = await importTransactionsFromCsv({
        companyId: ctx.companyId,
        userId: ctx.userId,
        role: ctx.role,
        csvText,
      });
      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Failed to import CSV investments.');
    }
  },
);

app.get(
  '/api/investments/:symbol/details',
  requireAuth,
  attachContext,
  async (req: AuthedContextRequest, res) => {
    try {
      const ctx = req.ctx!;
      const symbol = req.params.symbol.toUpperCase();
      const [txHistory, quote, candles] = await Promise.all([
        getTransactionsForCompany(ctx.companyId, symbol),
        getQuoteForSymbol(symbol),
        getHistoricalCandles(symbol, '6mo'),
      ]);
      res.json({ symbol, transactions: txHistory, quote, candles });
    } catch (error) {
      handleRouteError(res, error, 'Failed to load stock details.');
    }
  },
);

app.post('/api/watchlist/toggle', requireAuth, attachContext, async (req: AuthedContextRequest, res) => {
  try {
    const ctx = req.ctx!;
    const { symbol, notes } = req.body as { symbol?: string; notes?: string };
    if (!symbol) {
      res.status(400).json({ error: 'Symbol is required.' });
      return;
    }
    const result = await toggleWatchlistItem({
      companyId: ctx.companyId,
      userId: ctx.userId,
      symbol,
      notes,
    });
    res.json(result);
  } catch (error) {
    handleRouteError(res, error, 'Failed to update watchlist.');
  }
});

// Market Search & Quotes
app.get('/api/stocks/search', requireAuth, async (req, res) => {
  try {
    const q = String(req.query.q || '');
    const results = await searchMarketStocks(q);
    res.json({ results });
  } catch (error) {
    handleRouteError(res, error, 'Failed to search stocks.');
  }
});

app.get('/api/stocks/:symbol/quote', requireAuth, async (req, res) => {
  try {
    const quote = await getQuoteForSymbol(req.params.symbol);
    if (!quote) {
      res.status(404).json({ error: 'Market quote currently unavailable for this symbol.' });
      return;
    }
    res.json({ quote });
  } catch (error) {
    handleRouteError(res, error, 'Failed to fetch market quote.');
  }
});

// Financial News Module
app.get('/api/news', requireAuth, attachContext, async (req: AuthedContextRequest, res) => {
  try {
    const ctx = req.ctx!;
    const category = typeof req.query.category === 'string' ? req.query.category : 'All';
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const portfolioOnly = req.query.portfolioOnly === 'true';
    const forceRefresh = req.query.refresh === 'true';

    if (forceRefresh) {
      await refreshFinancialNews(true);
    }

    let symbols: string[] = [];
    if (portfolioOnly) {
      const summary = await getCompanyPortfolioSummary(ctx.companyId);
      symbols = summary.holdings.map((h) => h.symbol);
    }

    const articles = await listFinancialNews({
      category,
      search,
      portfolioOnly,
      symbols,
      limit: 50,
    });

    res.json({ articles });
  } catch (error) {
    handleRouteError(res, error, 'Failed to load financial news.');
  }
});

app.post('/api/news/:id/summarize', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid news article ID.' });
      return;
    }
    const article = await generateNewsAiSummary(id);
    res.json({ article });
  } catch (error) {
    handleRouteError(res, error, 'Failed to summarize news article.');
  }
});

// Analytics Module
app.get('/api/analytics', requireAuth, attachContext, async (req: AuthedContextRequest, res) => {
  try {
    const rawTf = String(req.query.timeframe || 'yearly').toLowerCase();
    const timeframe =
      rawTf === 'daily' || rawTf === 'weekly' || rawTf === 'monthly' || rawTf === 'yearly'
        ? rawTf
        : 'yearly';
    const analytics = await getPortfolioAnalytics(req.ctx!.companyId, timeframe);
    res.json(analytics);
  } catch (error) {
    handleRouteError(res, error, 'Failed to compute portfolio analytics.');
  }
});

// Agentic AI Assistant Module
app.get('/api/ai/sessions', requireAuth, attachContext, async (req: AuthedContextRequest, res) => {
  try {
    const sessions = await listChatSessionsForUser(req.ctx!.companyId, req.ctx!.userId);
    res.json({ sessions });
  } catch (error) {
    handleRouteError(res, error, 'Failed to load chat sessions.');
  }
});

app.get('/api/ai/sessions/:id', requireAuth, attachContext, async (req: AuthedContextRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }
    const data = await getChatMessagesForSession(req.ctx!.companyId, req.ctx!.userId, id);
    res.json(data);
  } catch (error) {
    handleRouteError(res, error, 'Failed to load conversation messages.');
  }
});

app.get('/api/ai/logs', requireAuth, attachContext, async (req: AuthedContextRequest, res) => {
  try {
    const logs = await getAgentExecutionLogsForCompany(req.ctx!.companyId, 30);
    res.json({ logs });
  } catch (error) {
    handleRouteError(res, error, 'Failed to load agent execution logs.');
  }
});

app.post(
  '/api/ai/chat/stream',
  requireAuth,
  attachContext,
  async (req: AuthedContextRequest, res) => {
    const ctx = req.ctx!;
    const { message, sessionId } = req.body as { message?: string; sessionId?: number };

    if (!message || typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ error: 'Message prompt is required.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const result = await runAgenticConversation({
        companyId: ctx.companyId,
        userId: ctx.userId,
        sessionId: typeof sessionId === 'number' ? sessionId : undefined,
        message: message.trim(),
        onStatus: (status) => sendEvent('status', { status }),
        onDelta: (text) => sendEvent('delta', { text }),
      });

      sendEvent('structured', {
        sessionId: result.sessionId,
        structuredData: result.structuredData,
      });
      sendEvent('done', { sessionId: result.sessionId });
      res.end();
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'AI orchestration failed.';
      sendEvent('error', { error: msg });
      res.end();
    }
  },
);

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.get('/{*splat}', async (req, res, next) => {
      try {
        const htmlPath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(htmlPath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e) {
        next(e);
      }
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EquiPulse Treasury server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
