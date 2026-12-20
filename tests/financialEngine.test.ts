import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeHoldingMetrics,
  computePortfolioSummary,
  recomputePositionFromTransactions,
} from '../src/services/financialEngine.ts';

test('recomputePositionFromTransactions handles multiple buys and partial sale accurately', () => {
  const result = recomputePositionFromTransactions([
    { type: 'BUY', quantity: 10, price: 1000, fees: 0, tradeDate: '2026-01-10' },
    { type: 'BUY', quantity: 10, price: 1200, fees: 0, tradeDate: '2026-02-10' },
    { type: 'SELL', quantity: 5, price: 1300, fees: 0, tradeDate: '2026-03-10' },
  ]);

  assert.equal(result.quantity, 15);
  assert.equal(result.averagePurchasePrice, 1100);
  assert.equal(result.remainingCostBasis, 16500);
  assert.equal(result.realizedPnl, 1000); // 5 * (1300 - 1100)
  assert.equal(result.firstPurchaseDate, '2026-01-10');
  assert.equal(result.lastTransactionDate, '2026-03-10');
});

test('recomputePositionFromTransactions rejects overselling', () => {
  assert.throws(() => {
    recomputePositionFromTransactions([
      { type: 'BUY', quantity: 5, price: 500, tradeDate: '2026-01-01' },
      { type: 'SELL', quantity: 8, price: 600, tradeDate: '2026-01-05' },
    ]);
  }, /Insufficient holdings/);
});

test('computeHoldingMetrics handles unavailable market prices without fabricating numbers', () => {
  const metrics = computeHoldingMetrics({
    symbol: 'TCS.NS',
    name: 'Tata Consultancy Services',
    exchange: 'NSE',
    sector: 'IT',
    currency: 'INR',
    quantity: 20,
    averagePurchasePrice: 3800,
    remainingCostBasis: 76000,
    realizedPnl: 0,
    firstPurchaseDate: '2026-01-01',
    lastTransactionDate: '2026-01-01',
    currentPrice: null,
    previousClose: null,
    priceTimestamp: null,
    dataStatus: 'UNAVAILABLE',
    provider: 'NONE',
    fxToBaseRate: 1,
  });

  assert.equal(metrics.investedValue, 76000);
  assert.equal(metrics.currentValue, null);
  assert.equal(metrics.unrealizedPnl, null);
  assert.equal(metrics.todayPnl, null);
});

test('computePortfolioSummary aggregates multi-currency INR + USD positions accurately', () => {
  const summary = computePortfolioSummary(
    [
      {
        symbol: 'TCS.NS',
        name: 'TCS',
        exchange: 'NSE',
        sector: 'IT',
        currency: 'INR',
        quantity: 10,
        averagePurchasePrice: 4000,
        remainingCostBasis: 40000,
        realizedPnl: 500,
        firstPurchaseDate: '2026-01-01',
        lastTransactionDate: '2026-01-01',
        currentPrice: 4200,
        previousClose: 4100,
        priceTimestamp: '2026-12-16T10:00:00.000Z',
        dataStatus: 'DELAYED',
        provider: 'YAHOO_FINANCE',
        fxToBaseRate: 1,
      },
      {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        exchange: 'NASDAQ',
        sector: 'Tech',
        currency: 'USD',
        quantity: 2,
        averagePurchasePrice: 200,
        remainingCostBasis: 400,
        realizedPnl: 0,
        firstPurchaseDate: '2026-02-01',
        lastTransactionDate: '2026-02-01',
        currentPrice: 190,
        previousClose: 195,
        priceTimestamp: '2026-12-16T10:00:00.000Z',
        dataStatus: 'DELAYED',
        provider: 'YAHOO_FINANCE',
        fxToBaseRate: 85,
      },
    ],
    'INR',
    85,
  );

  // Invested: 40000 + (400 * 85 = 34000) = 74000
  // Current: 42000 + (380 * 85 = 32300) = 74300
  assert.equal(summary.totalInvestedBase, 74000);
  assert.equal(summary.currentPortfolioValueBase, 74300);
  assert.equal(summary.unrealizedPnlBase, 300);
  assert.equal(summary.todayProfitBase, 1000); // 10 * (4200 - 4100)
  assert.equal(summary.todayLossBase, 850); // 2 * (195 - 190) * 85
  assert.equal(summary.todayNetPnlBase, 150);
  assert.equal(summary.holdingsCount, 2);
  assert.equal(summary.profitableCount, 1);
  assert.equal(summary.lossMakingCount, 1);
});
