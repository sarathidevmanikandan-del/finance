export interface LedgerTransactionInput {
  type: 'BUY' | 'SELL';
  quantity: number;
  price: number;
  fees?: number;
  tradeDate: string;
}

export interface RecomputedPosition {
  quantity: number;
  averagePurchasePrice: number;
  remainingCostBasis: number;
  realizedPnl: number;
  firstPurchaseDate: string;
  lastTransactionDate: string;
  transactionRealizedPnls: number[];
}

export interface HoldingValuationInput {
  symbol: string;
  name: string;
  exchange: string;
  sector: string;
  currency: string;
  quantity: number;
  averagePurchasePrice: number;
  remainingCostBasis: number;
  realizedPnl: number;
  firstPurchaseDate: string;
  lastTransactionDate: string;
  currentPrice: number | null;
  previousClose: number | null;
  priceTimestamp: string | null;
  dataStatus: 'LIVE' | 'DELAYED' | 'CACHED' | 'UNAVAILABLE';
  provider: string;
  fxToBaseRate: number;
}

export interface HoldingMetrics extends HoldingValuationInput {
  investedValue: number;
  currentValue: number | null;
  unrealizedPnl: number | null;
  unrealizedPnlPct: number | null;
  todayPnl: number | null;
  todayPnlPct: number | null;
  investedValueBase: number;
  currentValueBase: number | null;
  unrealizedPnlBase: number | null;
  todayPnlBase: number | null;
  realizedPnlBase: number;
  allocationPct: number;
}

export interface PortfolioSummaryResult {
  baseCurrency: string;
  fxUsdInr: number;
  totalInvestedBase: number;
  currentPortfolioValueBase: number;
  unrealizedPnlBase: number;
  overallGrowthPct: number;
  realizedPnlBase: number;
  todayProfitBase: number;
  todayLossBase: number;
  todayNetPnlBase: number;
  todayNetPnlPct: number;
  holdingsCount: number;
  profitableCount: number;
  lossMakingCount: number;
  unavailableCount: number;
  lastPriceTimestamp: string | null;
  holdings: HoldingMetrics[];
  topPerformers: HoldingMetrics[];
  worstPerformers: HoldingMetrics[];
  sectorDistribution: Array<{ sector: string; investedBase: number; currentValueBase: number; sharePct: number }>;
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 10000) / 10000;

/**
 * Replays chronological BUY/SELL transactions using weighted-average cost basis.
 * Throws if any SELL exceeds held quantity.
 */
export function recomputePositionFromTransactions(
  txs: LedgerTransactionInput[],
): RecomputedPosition {
  if (txs.length === 0) {
    throw new Error('Cannot compute position from an empty transaction list.');
  }

  const indexed = txs.map((tx, idx) => ({ tx, idx }));
  indexed.sort((a, b) => {
    const cmp = a.tx.tradeDate.localeCompare(b.tx.tradeDate);
    if (cmp !== 0) return cmp;
    // Buys before sells on the same date to support intraday round-trips
    if (a.tx.type !== b.tx.type) return a.tx.type === 'BUY' ? -1 : 1;
    return a.idx - b.idx;
  });

  let quantity = 0;
  let remainingCostBasis = 0;
  let averagePurchasePrice = 0;
  let realizedPnl = 0;
  const transactionRealizedPnls = new Array<number>(txs.length).fill(0);

  for (const { tx, idx } of indexed) {
    if (!Number.isFinite(tx.quantity) || tx.quantity <= 0) {
      throw new Error('Transaction quantity must be greater than zero.');
    }
    if (!Number.isFinite(tx.price) || tx.price <= 0) {
      throw new Error('Transaction price must be greater than zero.');
    }
    const fees = Number.isFinite(tx.fees) && (tx.fees ?? 0) >= 0 ? (tx.fees ?? 0) : 0;

    if (tx.type === 'BUY') {
      const tradeCost = tx.quantity * tx.price + fees;
      remainingCostBasis += tradeCost;
      quantity += tx.quantity;
      averagePurchasePrice = quantity > 0 ? remainingCostBasis / quantity : 0;
      transactionRealizedPnls[idx] = 0;
    } else if (tx.type === 'SELL') {
      if (tx.quantity - quantity > 1e-6) {
        throw new Error(
          `Insufficient holdings to sell ${tx.quantity} shares (available: ${round4(quantity)}).`,
        );
      }
      const soldQty = Math.min(tx.quantity, quantity);
      const soldCostBasis = soldQty * averagePurchasePrice;
      const netProceeds = soldQty * tx.price - fees;
      const txRealized = netProceeds - soldCostBasis;

      realizedPnl += txRealized;
      transactionRealizedPnls[idx] = round2(txRealized);

      quantity = Math.max(0, quantity - soldQty);
      remainingCostBasis = Math.max(0, remainingCostBasis - soldCostBasis);
      if (quantity <= 1e-8) {
        quantity = 0;
        remainingCostBasis = 0;
        averagePurchasePrice = 0;
      } else {
        averagePurchasePrice = remainingCostBasis / quantity;
      }
    } else {
      throw new Error(`Unsupported transaction type: ${String(tx.type)}`);
    }
  }

  return {
    quantity: round4(quantity),
    averagePurchasePrice: round4(averagePurchasePrice),
    remainingCostBasis: round2(remainingCostBasis),
    realizedPnl: round2(realizedPnl),
    firstPurchaseDate: indexed[0].tx.tradeDate,
    lastTransactionDate: indexed[indexed.length - 1].tx.tradeDate,
    transactionRealizedPnls,
  };
}

export function computeHoldingMetrics(input: HoldingValuationInput): HoldingMetrics {
  const investedValue = round2(input.remainingCostBasis);
  const investedValueBase = round2(investedValue * input.fxToBaseRate);
  const realizedPnlBase = round2(input.realizedPnl * input.fxToBaseRate);

  if (input.currentPrice === null || !Number.isFinite(input.currentPrice)) {
    return {
      ...input,
      investedValue,
      currentValue: null,
      unrealizedPnl: null,
      unrealizedPnlPct: null,
      todayPnl: null,
      todayPnlPct: null,
      investedValueBase,
      currentValueBase: null,
      unrealizedPnlBase: null,
      todayPnlBase: null,
      realizedPnlBase,
      allocationPct: 0,
    };
  }

  const currentValue = round2(input.quantity * input.currentPrice);
  const unrealizedPnl = round2(currentValue - investedValue);
  const unrealizedPnlPct = investedValue > 0 ? round2((unrealizedPnl / investedValue) * 100) : 0;

  let todayPnl: number | null = null;
  let todayPnlPct: number | null = null;
  if (input.previousClose !== null && Number.isFinite(input.previousClose) && input.previousClose > 0) {
    todayPnl = round2(input.quantity * (input.currentPrice - input.previousClose));
    todayPnlPct = round2(((input.currentPrice - input.previousClose) / input.previousClose) * 100);
  }

  const currentValueBase = round2(currentValue * input.fxToBaseRate);
  const unrealizedPnlBase = round2(unrealizedPnl * input.fxToBaseRate);
  const todayPnlBase = todayPnl !== null ? round2(todayPnl * input.fxToBaseRate) : null;

  return {
    ...input,
    investedValue,
    currentValue,
    unrealizedPnl,
    unrealizedPnlPct,
    todayPnl,
    todayPnlPct,
    investedValueBase,
    currentValueBase,
    unrealizedPnlBase,
    todayPnlBase,
    realizedPnlBase,
    allocationPct: 0,
  };
}

export function computePortfolioSummary(
  inputs: HoldingValuationInput[],
  baseCurrency = 'INR',
  fxUsdInr = 84.5,
): PortfolioSummaryResult {
  const activeInputs = inputs.filter((h) => h.quantity > 0);
  const metrics = activeInputs.map(computeHoldingMetrics);

  let totalInvestedBase = 0;
  let currentPortfolioValueBase = 0;
  let realizedPnlBase = 0;
  let todayProfitBase = 0;
  let todayLossBase = 0;
  let previousDayPortfolioBase = 0;
  let profitableCount = 0;
  let lossMakingCount = 0;
  let unavailableCount = 0;
  let latestTs: string | null = null;

  for (const h of metrics) {
    totalInvestedBase += h.investedValueBase;
    realizedPnlBase += h.realizedPnlBase;

    if (h.currentValueBase !== null && h.unrealizedPnlBase !== null) {
      currentPortfolioValueBase += h.currentValueBase;
      if (h.unrealizedPnlBase >= 0) profitableCount += 1;
      else lossMakingCount += 1;
    } else {
      // If market price is temporarily unavailable, carry remaining cost basis so total value doesn't drop falsely,
      // while explicitly counting unavailableCount so the UI flags incomplete pricing.
      currentPortfolioValueBase += h.investedValueBase;
      unavailableCount += 1;
    }

    if (h.todayPnlBase !== null) {
      if (h.todayPnlBase >= 0) todayProfitBase += h.todayPnlBase;
      else todayLossBase += Math.abs(h.todayPnlBase);
      if (h.previousClose && h.previousClose > 0) {
        previousDayPortfolioBase += h.quantity * h.previousClose * h.fxToBaseRate;
      }
    }

    if (h.priceTimestamp && (!latestTs || h.priceTimestamp > latestTs)) {
      latestTs = h.priceTimestamp;
    }
  }

  for (const h of metrics) {
    const val = h.currentValueBase ?? h.investedValueBase;
    h.allocationPct =
      currentPortfolioValueBase > 0 ? round2((val / currentPortfolioValueBase) * 100) : 0;
  }

  const unrealizedPnlBase = round2(currentPortfolioValueBase - totalInvestedBase);
  const overallGrowthPct =
    totalInvestedBase > 0 ? round2((unrealizedPnlBase / totalInvestedBase) * 100) : 0;
  const todayNetPnlBase = round2(todayProfitBase - todayLossBase);
  const todayNetPnlPct =
    previousDayPortfolioBase > 0 ? round2((todayNetPnlBase / previousDayPortfolioBase) * 100) : 0;

  const pricedHoldings = metrics.filter((h) => h.unrealizedPnlPct !== null);
  const sortedDesc = [...pricedHoldings].sort(
    (a, b) => (b.unrealizedPnlPct ?? 0) - (a.unrealizedPnlPct ?? 0),
  );
  const topPerformers = sortedDesc.slice(0, 5);
  const worstPerformers = [...pricedHoldings]
    .sort((a, b) => (a.unrealizedPnlPct ?? 0) - (b.unrealizedPnlPct ?? 0))
    .slice(0, 5);

  const sectorMap = new Map<string, { invested: number; current: number }>();
  for (const h of metrics) {
    const prev = sectorMap.get(h.sector) ?? { invested: 0, current: 0 };
    prev.invested += h.investedValueBase;
    prev.current += h.currentValueBase ?? h.investedValueBase;
    sectorMap.set(h.sector, prev);
  }

  const sectorDistribution = Array.from(sectorMap.entries())
    .map(([sector, vals]) => ({
      sector,
      investedBase: round2(vals.invested),
      currentValueBase: round2(vals.current),
      sharePct:
        currentPortfolioValueBase > 0
          ? round2((vals.current / currentPortfolioValueBase) * 100)
          : 0,
    }))
    .sort((a, b) => b.currentValueBase - a.currentValueBase);

  return {
    baseCurrency,
    fxUsdInr: round2(fxUsdInr),
    totalInvestedBase: round2(totalInvestedBase),
    currentPortfolioValueBase: round2(currentPortfolioValueBase),
    unrealizedPnlBase,
    overallGrowthPct,
    realizedPnlBase: round2(realizedPnlBase),
    todayProfitBase: round2(todayProfitBase),
    todayLossBase: round2(todayLossBase),
    todayNetPnlBase,
    todayNetPnlPct,
    holdingsCount: metrics.length,
    profitableCount,
    lossMakingCount,
    unavailableCount,
    lastPriceTimestamp: latestTs,
    holdings: metrics,
    topPerformers,
    worstPerformers,
    sectorDistribution,
  };
}
