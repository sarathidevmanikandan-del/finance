import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  companies,
  investments,
  portfolioHistory,
  stocks,
  transactions,
  watchlists,
} from '../db/schema.ts';
import { type CompanyRole, canMutatePortfolio, logAuditEvent } from './auditService.ts';
import { cacheService } from './cacheService.ts';
import {
  type HoldingValuationInput,
  type PortfolioSummaryResult,
  computePortfolioSummary,
  recomputePositionFromTransactions,
} from './financialEngine.ts';
import {
  ensureStockRecord,
  getHistoricalCandles,
  getQuoteForSymbol,
  getUsdInrRate,
} from './marketDataService.ts';

const STARTER_SYMBOLS: Array<{
  symbol: string;
  quantity: number;
  daysAgo: number;
  fallbackEntryPrice: number;
  notes: string;
}> = [
  { symbol: 'TCS.NS', quantity: 25, daysAgo: 150, fallbackEntryPrice: 3820, notes: 'Core IT Services allocation' },
  { symbol: 'RELIANCE.NS', quantity: 40, daysAgo: 135, fallbackEntryPrice: 1295, notes: 'Energy & Retail blue-chip' },
  { symbol: 'HDFCBANK.NS', quantity: 55, daysAgo: 120, fallbackEntryPrice: 1620, notes: 'Private Banking core holding' },
  { symbol: 'INFY.NS', quantity: 45, daysAgo: 95, fallbackEntryPrice: 1710, notes: 'Enterprise IT & Cloud exposure' },
  { symbol: 'ICICIBANK.NS', quantity: 60, daysAgo: 70, fallbackEntryPrice: 1185, notes: 'Banking growth position' },
];

function dateDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export async function ensureStarterPortfolioIfNew(companyId: number, userId: number): Promise<void> {
  const existingInv = await db
    .select({ id: investments.id })
    .from(investments)
    .where(eq(investments.companyId, companyId))
    .limit(1);

  if (existingInv.length > 0) return;

  const clearedCheck = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(and(eq(auditLogs.companyId, companyId), eq(auditLogs.action, 'PORTFOLIO_INITIALIZED')))
    .limit(1);

  if (clearedCheck.length > 0) return;

  await db.insert(auditLogs).values({
    companyId,
    userId,
    action: 'PORTFOLIO_INITIALIZED',
    entityType: 'company',
    entityId: String(companyId),
    details: { mode: 'starter_nse_basket' },
  });

  for (const item of STARTER_SYMBOLS) {
    const stock = await ensureStockRecord({ symbol: item.symbol });
    const targetDate = dateDaysAgo(item.daysAgo);
    let entryPrice = item.fallbackEntryPrice;
    let tradeDate = targetDate;

    try {
      const candles = await getHistoricalCandles(item.symbol, '6mo');
      if (candles.length > 0) {
        const match = candles.find((c) => c.date >= targetDate) ?? candles[0];
        if (match && match.close > 0) {
          entryPrice = match.close;
          tradeDate = match.date;
        }
      }
    } catch {
      // Fallback entry cost basis preserved cleanly
    }

    const totalAmount = Math.round(item.quantity * entryPrice * 100) / 100;

    const [inv] = await db
      .insert(investments)
      .values({
        companyId,
        stockId: stock.id,
        quantity: item.quantity,
        averagePurchasePrice: entryPrice,
        remainingCostBasis: totalAmount,
        realizedPnl: 0,
        firstPurchaseDate: tradeDate,
        lastTransactionDate: tradeDate,
      })
      .returning();

    await db.insert(transactions).values({
      companyId,
      stockId: stock.id,
      investmentId: inv.id,
      userId,
      type: 'BUY',
      quantity: item.quantity,
      price: entryPrice,
      fees: 0,
      totalAmount,
      realizedPnl: 0,
      tradeDate,
      notes: item.notes,
    });
  }

  await rebuildPortfolioHistory(companyId);
}

export async function getCompanyPortfolioSummary(companyId: number): Promise<PortfolioSummaryResult> {
  const companyRows = await db
    .select()
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);

  const baseCurrency = companyRows[0]?.baseCurrency ?? 'INR';
  const fxUsdInr = await getUsdInrRate();

  const rows = await db
    .select({
      investment: investments,
      stock: stocks,
    })
    .from(investments)
    .innerJoin(stocks, eq(investments.stockId, stocks.id))
    .where(eq(investments.companyId, companyId))
    .orderBy(asc(stocks.symbol));

  const quotes = await Promise.all(
    rows.map((r) => getQuoteForSymbol(r.stock.symbol, r.stock.id)),
  );

  const valuationInputs: HoldingValuationInput[] = rows.map((r, idx) => {
    const q = quotes[idx];
    const currency = r.stock.currency || q?.currency || 'INR';
    const fxToBaseRate =
      currency === baseCurrency
        ? 1
        : currency === 'USD' && baseCurrency === 'INR'
          ? fxUsdInr
          : currency === 'INR' && baseCurrency === 'USD'
            ? 1 / fxUsdInr
            : 1;

    return {
      symbol: r.stock.symbol,
      name: r.stock.name,
      exchange: r.stock.exchange,
      sector: r.stock.sector,
      currency,
      quantity: r.investment.quantity,
      averagePurchasePrice: r.investment.averagePurchasePrice,
      remainingCostBasis: r.investment.remainingCostBasis,
      realizedPnl: r.investment.realizedPnl,
      firstPurchaseDate: r.investment.firstPurchaseDate,
      lastTransactionDate: r.investment.lastTransactionDate,
      currentPrice: q ? q.price : null,
      previousClose: q ? q.previousClose : null,
      priceTimestamp: q ? q.priceTimestamp : null,
      dataStatus: q ? q.dataStatus : 'UNAVAILABLE',
      provider: q ? q.provider : 'NONE',
      fxToBaseRate,
    };
  });

  const summary = computePortfolioSummary(valuationInputs, baseCurrency, fxUsdInr);

  // Upsert today's snapshot in portfolio_history
  const today = new Date().toISOString().slice(0, 10);
  try {
    await db
      .insert(portfolioHistory)
      .values({
        companyId,
        snapshotDate: today,
        investedAmount: summary.totalInvestedBase,
        marketValue: summary.currentPortfolioValueBase,
        dailyPnl: summary.todayNetPnlBase,
        dailyPnlPct: summary.todayNetPnlPct,
        totalPnl: summary.unrealizedPnlBase,
        totalPnlPct: summary.overallGrowthPct,
        holdingsCount: summary.holdingsCount,
      })
      .onConflictDoUpdate({
        target: [portfolioHistory.companyId, portfolioHistory.snapshotDate],
        set: {
          investedAmount: summary.totalInvestedBase,
          marketValue: summary.currentPortfolioValueBase,
          dailyPnl: summary.todayNetPnlBase,
          dailyPnlPct: summary.todayNetPnlPct,
          totalPnl: summary.unrealizedPnlBase,
          totalPnlPct: summary.overallGrowthPct,
          holdingsCount: summary.holdingsCount,
        },
      });
  } catch (err) {
    console.warn('Failed to upsert today portfolio snapshot:', err);
  }

  return summary;
}

export async function rebuildPortfolioHistory(companyId: number): Promise<void> {
  const allTxs = await db
    .select({
      tx: transactions,
      stock: stocks,
    })
    .from(transactions)
    .innerJoin(stocks, eq(transactions.stockId, stocks.id))
    .where(eq(transactions.companyId, companyId))
    .orderBy(asc(transactions.tradeDate), asc(transactions.id));

  if (allTxs.length === 0) {
    await db.delete(portfolioHistory).where(eq(portfolioHistory.companyId, companyId));
    return;
  }

  const companyRows = await db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
  const baseCurrency = companyRows[0]?.baseCurrency ?? 'INR';
  const fxUsdInr = await getUsdInrRate();

  const uniqueSymbols = Array.from(new Set(allTxs.map((t) => t.stock.symbol)));
  const candleMap = new Map<string, Map<string, number>>();

  await Promise.all(
    uniqueSymbols.map(async (sym) => {
      const candles = await getHistoricalCandles(sym, '1y');
      const datePrice = new Map<string, number>();
      for (const c of candles) {
        datePrice.set(c.date, c.close);
      }
      candleMap.set(sym, datePrice);
    }),
  );

  // Collect sorted trading dates from first transaction date up to today
  const firstDate = allTxs[0].tx.tradeDate;
  const today = new Date().toISOString().slice(0, 10);

  const dateSet = new Set<string>();
  for (const symMap of candleMap.values()) {
    for (const d of symMap.keys()) {
      if (d >= firstDate && d <= today) dateSet.add(d);
    }
  }
  for (const t of allTxs) {
    dateSet.add(t.tx.tradeDate);
  }
  dateSet.add(today);

  const sortedDates = Array.from(dateSet).sort();
  if (sortedDates.length === 0) return;

  // Track last known close per symbol and cumulative holdings as we walk forward
  const lastKnownPrice = new Map<string, number>();
  const holdingsBySym = new Map<
    string,
    { qty: number; costBasis: number; avgPrice: number; currency: string }
  >();

  let txPointer = 0;
  let prevMarketValue = 0;
  let prevInvested = 0;

  const snapshots: Array<{
    companyId: number;
    snapshotDate: string;
    investedAmount: number;
    marketValue: number;
    dailyPnl: number;
    dailyPnlPct: number;
    totalPnl: number;
    totalPnlPct: number;
    holdingsCount: number;
  }> = [];

  for (const date of sortedDates) {
    while (txPointer < allTxs.length && allTxs[txPointer].tx.tradeDate <= date) {
      const { tx, stock } = allTxs[txPointer];
      const sym = stock.symbol;
      const cur = holdingsBySym.get(sym) ?? {
        qty: 0,
        costBasis: 0,
        avgPrice: 0,
        currency: stock.currency,
      };
      if (tx.type === 'BUY') {
        cur.costBasis += tx.quantity * tx.price + tx.fees;
        cur.qty += tx.quantity;
        cur.avgPrice = cur.qty > 0 ? cur.costBasis / cur.qty : 0;
      } else if (tx.type === 'SELL') {
        const soldQty = Math.min(tx.quantity, cur.qty);
        cur.costBasis = Math.max(0, cur.costBasis - soldQty * cur.avgPrice);
        cur.qty = Math.max(0, cur.qty - soldQty);
        cur.avgPrice = cur.qty > 0 ? cur.costBasis / cur.qty : 0;
      }
      holdingsBySym.set(sym, cur);
      lastKnownPrice.set(sym, tx.price);
      txPointer += 1;
    }

    // Update prices for any symbol that has a historical candle on this date
    for (const sym of uniqueSymbols) {
      const p = candleMap.get(sym)?.get(date);
      if (typeof p === 'number' && p > 0) {
        lastKnownPrice.set(sym, p);
      }
    }

    let investedAmount = 0;
    let marketValue = 0;
    let holdingsCount = 0;

    for (const [sym, h] of holdingsBySym.entries()) {
      if (h.qty <= 1e-6) continue;
      holdingsCount += 1;
      const fx =
        h.currency === baseCurrency
          ? 1
          : h.currency === 'USD' && baseCurrency === 'INR'
            ? fxUsdInr
            : 1;
      const px = lastKnownPrice.get(sym) ?? h.avgPrice;
      investedAmount += h.costBasis * fx;
      marketValue += h.qty * px * fx;
    }

    investedAmount = Math.round(investedAmount * 100) / 100;
    marketValue = Math.round(marketValue * 100) / 100;

    const netNewCapital = investedAmount - prevInvested;
    const dailyPnl =
      prevMarketValue > 0
        ? Math.round((marketValue - prevMarketValue - netNewCapital) * 100) / 100
        : Math.round((marketValue - investedAmount) * 100) / 100;
    const dailyPnlPct =
      prevMarketValue > 0 ? Math.round((dailyPnl / prevMarketValue) * 10000) / 100 : 0;
    const totalPnl = Math.round((marketValue - investedAmount) * 100) / 100;
    const totalPnlPct =
      investedAmount > 0 ? Math.round((totalPnl / investedAmount) * 10000) / 100 : 0;

    snapshots.push({
      companyId,
      snapshotDate: date,
      investedAmount,
      marketValue,
      dailyPnl,
      dailyPnlPct,
      totalPnl,
      totalPnlPct,
      holdingsCount,
    });

    prevMarketValue = marketValue;
    prevInvested = investedAmount;
  }

  await db.delete(portfolioHistory).where(eq(portfolioHistory.companyId, companyId));
  if (snapshots.length > 0) {
    // Insert in chunks of 100
    for (let i = 0; i < snapshots.length; i += 100) {
      await db.insert(portfolioHistory).values(snapshots.slice(i, i + 100));
    }
  }
}

export async function addInvestmentTransaction(params: {
  companyId: number;
  userId: number;
  role: CompanyRole;
  symbol: string;
  name?: string;
  exchange?: string;
  sector?: string;
  currency?: string;
  type: 'BUY' | 'SELL';
  quantity: number;
  price: number;
  fees?: number;
  tradeDate: string;
  notes?: string;
}) {
  if (!canMutatePortfolio(params.role)) {
    throw new Error('FORBIDDEN: Only ADMIN or ANALYST roles can record investments.');
  }
  if (!params.symbol.trim()) throw new Error('Stock symbol is required.');
  if (!Number.isFinite(params.quantity) || params.quantity <= 0) {
    throw new Error('Quantity must be greater than zero.');
  }
  if (!Number.isFinite(params.price) || params.price <= 0) {
    throw new Error('Price must be greater than zero.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(params.tradeDate)) {
    throw new Error('Trade date must follow YYYY-MM-DD format.');
  }

  const stock = await ensureStockRecord({
    symbol: params.symbol,
    name: params.name,
    exchange: params.exchange,
    sector: params.sector,
    currency: params.currency,
  });

  const fees = Number.isFinite(params.fees) && (params.fees ?? 0) >= 0 ? (params.fees ?? 0) : 0;

  const result = await db.transaction(async (txDb) => {
    const existingInvRows = await txDb
      .select()
      .from(investments)
      .where(and(eq(investments.companyId, params.companyId), eq(investments.stockId, stock.id)))
      .limit(1);

    let investmentId: number;
    if (existingInvRows.length === 0) {
      if (params.type === 'SELL') {
        throw new Error(`Cannot sell ${stock.symbol}: no existing position found.`);
      }
      const [created] = await txDb
        .insert(investments)
        .values({
          companyId: params.companyId,
          stockId: stock.id,
          quantity: 0,
          averagePurchasePrice: 0,
          remainingCostBasis: 0,
          realizedPnl: 0,
          firstPurchaseDate: params.tradeDate,
          lastTransactionDate: params.tradeDate,
        })
        .returning();
      investmentId = created.id;
    } else {
      investmentId = existingInvRows[0].id;
    }

    const existingTxs = await txDb
      .select()
      .from(transactions)
      .where(eq(transactions.investmentId, investmentId))
      .orderBy(asc(transactions.tradeDate), asc(transactions.id));

    const combined = [
      ...existingTxs.map((t) => ({
        type: t.type as 'BUY' | 'SELL',
        quantity: t.quantity,
        price: t.price,
        fees: t.fees,
        tradeDate: t.tradeDate,
      })),
      {
        type: params.type,
        quantity: params.quantity,
        price: params.price,
        fees,
        tradeDate: params.tradeDate,
      },
    ];

    const recomputed = recomputePositionFromTransactions(combined);
    const newTxRealized =
      recomputed.transactionRealizedPnls[recomputed.transactionRealizedPnls.length - 1] ?? 0;

    const [insertedTx] = await txDb
      .insert(transactions)
      .values({
        companyId: params.companyId,
        stockId: stock.id,
        investmentId,
        userId: params.userId,
        type: params.type,
        quantity: params.quantity,
        price: params.price,
        fees,
        totalAmount: Math.round((params.quantity * params.price + fees) * 100) / 100,
        realizedPnl: newTxRealized,
        tradeDate: params.tradeDate,
        notes: params.notes?.trim() ?? '',
      })
      .returning();

    const [updatedInv] = await txDb
      .update(investments)
      .set({
        quantity: recomputed.quantity,
        averagePurchasePrice: recomputed.averagePurchasePrice,
        remainingCostBasis: recomputed.remainingCostBasis,
        realizedPnl: recomputed.realizedPnl,
        firstPurchaseDate: recomputed.firstPurchaseDate,
        lastTransactionDate: recomputed.lastTransactionDate,
        updatedAt: new Date(),
      })
      .where(eq(investments.id, investmentId))
      .returning();

    return { stock, investment: updatedInv, transaction: insertedTx };
  });

  await logAuditEvent({
    companyId: params.companyId,
    userId: params.userId,
    action: `TRANSACTION_${params.type}`,
    entityType: 'transaction',
    entityId: String(result.transaction.id),
    details: {
      symbol: stock.symbol,
      quantity: params.quantity,
      price: params.price,
      tradeDate: params.tradeDate,
    },
  });

  cacheService.invalidatePrefix(`quote:${stock.symbol}`);
  await rebuildPortfolioHistory(params.companyId);

  return result;
}

export async function editInvestmentHolding(params: {
  companyId: number;
  userId: number;
  role: CompanyRole;
  symbol: string;
  quantity: number;
  averagePurchasePrice: number;
  purchaseDate: string;
  notes?: string;
}) {
  if (!canMutatePortfolio(params.role)) {
    throw new Error('FORBIDDEN: Only ADMIN or ANALYST roles can edit investments.');
  }
  if (!Number.isFinite(params.quantity) || params.quantity <= 0) {
    throw new Error('Quantity must be greater than zero.');
  }
  if (!Number.isFinite(params.averagePurchasePrice) || params.averagePurchasePrice <= 0) {
    throw new Error('Average purchase price must be greater than zero.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(params.purchaseDate)) {
    throw new Error('Purchase date must follow YYYY-MM-DD format.');
  }

  const symbol = params.symbol.trim().toUpperCase();
  const stockRows = await db.select().from(stocks).where(eq(stocks.symbol, symbol)).limit(1);
  if (stockRows.length === 0) throw new Error(`Stock ${symbol} not found.`);
  const stock = stockRows[0];

  const invRows = await db
    .select()
    .from(investments)
    .where(and(eq(investments.companyId, params.companyId), eq(investments.stockId, stock.id)))
    .limit(1);

  if (invRows.length === 0) throw new Error(`Investment for ${symbol} not found.`);
  const inv = invRows[0];

  const totalAmount = Math.round(params.quantity * params.averagePurchasePrice * 100) / 100;

  await db.transaction(async (txDb) => {
    await txDb.delete(transactions).where(eq(transactions.investmentId, inv.id));

    await txDb.insert(transactions).values({
      companyId: params.companyId,
      stockId: stock.id,
      investmentId: inv.id,
      userId: params.userId,
      type: 'BUY',
      quantity: params.quantity,
      price: params.averagePurchasePrice,
      fees: 0,
      totalAmount,
      realizedPnl: 0,
      tradeDate: params.purchaseDate,
      notes: params.notes?.trim() || 'Adjusted position entry',
    });

    await txDb
      .update(investments)
      .set({
        quantity: params.quantity,
        averagePurchasePrice: params.averagePurchasePrice,
        remainingCostBasis: totalAmount,
        realizedPnl: 0,
        firstPurchaseDate: params.purchaseDate,
        lastTransactionDate: params.purchaseDate,
        updatedAt: new Date(),
      })
      .where(eq(investments.id, inv.id));
  });

  await logAuditEvent({
    companyId: params.companyId,
    userId: params.userId,
    action: 'INVESTMENT_UPDATE',
    entityType: 'investment',
    entityId: String(inv.id),
    details: {
      symbol,
      quantity: params.quantity,
      averagePurchasePrice: params.averagePurchasePrice,
      purchaseDate: params.purchaseDate,
    },
  });

  await rebuildPortfolioHistory(params.companyId);
  return { success: true, symbol };
}

export async function deleteInvestmentHolding(params: {
  companyId: number;
  userId: number;
  role: CompanyRole;
  symbol: string;
}) {
  if (params.role !== 'ADMIN') {
    throw new Error('FORBIDDEN: Only ADMIN users are authorized to delete investments.');
  }

  const symbol = params.symbol.trim().toUpperCase();
  const stockRows = await db.select().from(stocks).where(eq(stocks.symbol, symbol)).limit(1);
  if (stockRows.length === 0) throw new Error(`Stock ${symbol} not found.`);
  const stock = stockRows[0];

  const deleted = await db
    .delete(investments)
    .where(and(eq(investments.companyId, params.companyId), eq(investments.stockId, stock.id)))
    .returning();

  if (deleted.length === 0) {
    throw new Error(`No holding found for ${symbol}.`);
  }

  await logAuditEvent({
    companyId: params.companyId,
    userId: params.userId,
    action: 'INVESTMENT_DELETE',
    entityType: 'investment',
    entityId: String(deleted[0].id),
    details: { symbol },
  });

  await rebuildPortfolioHistory(params.companyId);
  return { success: true, symbol };
}

export async function getTransactionsForCompany(companyId: number, symbol?: string) {
  const rows = await db
    .select({
      id: transactions.id,
      type: transactions.type,
      quantity: transactions.quantity,
      price: transactions.price,
      fees: transactions.fees,
      totalAmount: transactions.totalAmount,
      realizedPnl: transactions.realizedPnl,
      tradeDate: transactions.tradeDate,
      notes: transactions.notes,
      createdAt: transactions.createdAt,
      symbol: stocks.symbol,
      stockName: stocks.name,
      exchange: stocks.exchange,
      currency: stocks.currency,
    })
    .from(transactions)
    .innerJoin(stocks, eq(transactions.stockId, stocks.id))
    .where(
      symbol
        ? and(
            eq(transactions.companyId, companyId),
            eq(stocks.symbol, symbol.trim().toUpperCase()),
          )
        : eq(transactions.companyId, companyId),
    )
    .orderBy(desc(transactions.tradeDate), desc(transactions.id))
    .limit(200);

  return rows;
}

export async function importTransactionsFromCsv(params: {
  companyId: number;
  userId: number;
  role: CompanyRole;
  csvText: string;
}) {
  if (!canMutatePortfolio(params.role)) {
    throw new Error('FORBIDDEN: Only ADMIN or ANALYST roles can import CSV investments.');
  }

  const lines = params.csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new Error('CSV must contain a header row and at least one investment row.');
  }

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const colIdx = (names: string[]) => headers.findIndex((h) => names.includes(h));

  const symIdx = colIdx(['symbol', 'ticker', 'stock_symbol']);
  const nameIdx = colIdx(['name', 'stock_name', 'company']);
  const exIdx = colIdx(['exchange']);
  const typeIdx = colIdx(['type', 'side', 'action']);
  const qtyIdx = colIdx(['quantity', 'qty', 'shares']);
  const priceIdx = colIdx(['price', 'avg_price', 'purchase_price']);
  const dateIdx = colIdx(['tradedate', 'trade_date', 'date', 'purchase_date']);
  const feesIdx = colIdx(['fees', 'brokerage']);
  const notesIdx = colIdx(['notes', 'memo']);

  if (symIdx === -1 || qtyIdx === -1 || priceIdx === -1) {
    throw new Error('CSV headers must include at least: symbol, quantity, price.');
  }

  let imported = 0;
  const errors: Array<{ row: number; error: string }> = [];

  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const symbol = (cols[symIdx] ?? '').toUpperCase();
    const qty = Number(cols[qtyIdx]);
    const price = Number(cols[priceIdx]);
    const rawType = typeIdx >= 0 ? (cols[typeIdx] ?? 'BUY').toUpperCase() : 'BUY';
    const type: 'BUY' | 'SELL' = rawType === 'SELL' ? 'SELL' : 'BUY';
    const rawDate = dateIdx >= 0 ? cols[dateIdx] : '';
    const tradeDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
      ? rawDate
      : new Date().toISOString().slice(0, 10);
    const fees = feesIdx >= 0 ? Number(cols[feesIdx] || 0) : 0;

    if (!symbol || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
      errors.push({ row: i + 1, error: `Invalid symbol, quantity, or price (${lines[i]}).` });
      continue;
    }

    try {
      await addInvestmentTransaction({
        companyId: params.companyId,
        userId: params.userId,
        role: params.role,
        symbol,
        name: nameIdx >= 0 ? cols[nameIdx] : undefined,
        exchange: exIdx >= 0 ? cols[exIdx] : undefined,
        type,
        quantity: qty,
        price,
        fees: Number.isFinite(fees) ? fees : 0,
        tradeDate,
        notes: notesIdx >= 0 ? cols[notesIdx] : 'CSV Import',
      });
      imported += 1;
    } catch (err) {
      errors.push({
        row: i + 1,
        error: err instanceof Error ? err.message : 'Row failed validation.',
      });
    }
  }

  await logAuditEvent({
    companyId: params.companyId,
    userId: params.userId,
    action: 'CSV_IMPORT',
    entityType: 'portfolio',
    entityId: String(params.companyId),
    details: { imported, errorCount: errors.length },
  });

  return { imported, errors };
}

export async function getPortfolioAnalytics(
  companyId: number,
  timeframe: 'daily' | 'weekly' | 'monthly' | 'yearly' = 'monthly',
) {
  const summary = await getCompanyPortfolioSummary(companyId);

  const historyRows = await db
    .select()
    .from(portfolioHistory)
    .where(eq(portfolioHistory.companyId, companyId))
    .orderBy(asc(portfolioHistory.snapshotDate));

  const now = new Date();
  const cutoffDate = new Date(now);
  if (timeframe === 'daily') cutoffDate.setUTCDate(now.getUTCDate() - 14);
  else if (timeframe === 'weekly') cutoffDate.setUTCDate(now.getUTCDate() - 56);
  else if (timeframe === 'monthly') cutoffDate.setUTCMonth(now.getUTCMonth() - 6);
  else cutoffDate.setUTCFullYear(now.getUTCFullYear() - 1);

  const cutoffStr = cutoffDate.toISOString().slice(0, 10);
  const filteredSeries = historyRows.filter((r) => r.snapshotDate >= cutoffStr);

  // Aggregate weekly & monthly P&L buckets from portfolio_history
  const monthlyMap = new Map<string, { label: string; pnl: number; endValue: number; invested: number }>();
  const weeklyMap = new Map<string, { label: string; pnl: number; endValue: number }>();

  for (const row of historyRows) {
    const monthKey = row.snapshotDate.slice(0, 7); // YYYY-MM
    const m = monthlyMap.get(monthKey) ?? {
      label: monthKey,
      pnl: 0,
      endValue: row.marketValue,
      invested: row.investedAmount,
    };
    m.pnl = Math.round((m.pnl + row.dailyPnl) * 100) / 100;
    m.endValue = row.marketValue;
    m.invested = row.investedAmount;
    monthlyMap.set(monthKey, m);

    const d = new Date(`${row.snapshotDate}T00:00:00Z`);
    const weekStart = new Date(d);
    weekStart.setUTCDate(d.getUTCDate() - d.getUTCDay());
    const weekKey = weekStart.toISOString().slice(0, 10);
    const w = weeklyMap.get(weekKey) ?? { label: weekKey, pnl: 0, endValue: row.marketValue };
    w.pnl = Math.round((w.pnl + row.dailyPnl) * 100) / 100;
    w.endValue = row.marketValue;
    weeklyMap.set(weekKey, w);
  }

  const dailyBuckets = historyRows.slice(-14).map((r) => ({
    label: r.snapshotDate.slice(5),
    date: r.snapshotDate,
    pnl: r.dailyPnl,
    marketValue: r.marketValue,
  }));

  const weeklyBuckets = Array.from(weeklyMap.values()).slice(-12);
  const monthlyBuckets = Array.from(monthlyMap.values()).slice(-12);

  const latestDailyPnl = summary.todayNetPnlBase;
  const latestWeeklyPnl = weeklyBuckets.length > 0 ? weeklyBuckets[weeklyBuckets.length - 1].pnl : latestDailyPnl;
  const latestMonthlyPnl = monthlyBuckets.length > 0 ? monthlyBuckets[monthlyBuckets.length - 1].pnl : summary.unrealizedPnlBase;
  const yearlyPnl = Math.round((summary.unrealizedPnlBase + summary.realizedPnlBase) * 100) / 100;

  return {
    summary,
    timeframe,
    growthSeries: (filteredSeries.length > 0 ? filteredSeries : historyRows).map((r) => ({
      date: r.snapshotDate,
      investedAmount: r.investedAmount,
      marketValue: r.marketValue,
      dailyPnl: r.dailyPnl,
      totalPnl: r.totalPnl,
      totalPnlPct: r.totalPnlPct,
    })),
    periodPnl: {
      daily: latestDailyPnl,
      weekly: latestWeeklyPnl,
      monthly: latestMonthlyPnl,
      yearly: yearlyPnl,
    },
    dailyBuckets,
    weeklyBuckets,
    monthlyBuckets,
  };
}

export async function getWatchlistForCompany(companyId: number) {
  const rows = await db
    .select({
      id: watchlists.id,
      notes: watchlists.notes,
      stock: stocks,
    })
    .from(watchlists)
    .innerJoin(stocks, eq(watchlists.stockId, stocks.id))
    .where(eq(watchlists.companyId, companyId))
    .orderBy(asc(stocks.symbol));

  const quotes = await Promise.all(rows.map((r) => getQuoteForSymbol(r.stock.symbol, r.stock.id)));

  return rows.map((r, i) => ({
    id: r.id,
    symbol: r.stock.symbol,
    name: r.stock.name,
    exchange: r.stock.exchange,
    currency: r.stock.currency,
    notes: r.notes,
    quote: quotes[i],
  }));
}

export async function toggleWatchlistItem(params: {
  companyId: number;
  userId: number;
  symbol: string;
  notes?: string;
}) {
  const stock = await ensureStockRecord({ symbol: params.symbol });
  const existing = await db
    .select()
    .from(watchlists)
    .where(and(eq(watchlists.companyId, params.companyId), eq(watchlists.stockId, stock.id)))
    .limit(1);

  if (existing.length > 0) {
    await db.delete(watchlists).where(eq(watchlists.id, existing[0].id));
    return { action: 'removed', symbol: stock.symbol };
  }

  await db.insert(watchlists).values({
    companyId: params.companyId,
    stockId: stock.id,
    userId: params.userId,
    notes: params.notes ?? '',
  });
  return { action: 'added', symbol: stock.symbol };
}
