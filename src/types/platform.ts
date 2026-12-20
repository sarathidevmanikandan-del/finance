export type CompanyRole = 'ADMIN' | 'ANALYST' | 'VIEWER';

export interface UserProfile {
  userId: number;
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string;
  companyId: number;
  companyName: string;
  baseCurrency: string;
  role: CompanyRole;
}

export interface HoldingMetric {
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

export interface PortfolioSummary {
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
  holdings: HoldingMetric[];
  topPerformers: HoldingMetric[];
  worstPerformers: HoldingMetric[];
  sectorDistribution: Array<{
    sector: string;
    investedBase: number;
    currentValueBase: number;
    sharePct: number;
  }>;
}

export interface PortfolioAnalytics {
  summary: PortfolioSummary;
  timeframe: 'daily' | 'weekly' | 'monthly' | 'yearly';
  growthSeries: Array<{
    date: string;
    investedAmount: number;
    marketValue: number;
    dailyPnl: number;
    totalPnl: number;
    totalPnlPct: number;
  }>;
  periodPnl: {
    daily: number;
    weekly: number;
    monthly: number;
    yearly: number;
  };
  dailyBuckets: Array<{ label: string; date: string; pnl: number; marketValue: number }>;
  weeklyBuckets: Array<{ label: string; pnl: number; endValue: number }>;
  monthlyBuckets: Array<{ label: string; pnl: number; endValue: number; invested: number }>;
}

export interface TransactionRecord {
  id: number;
  type: 'BUY' | 'SELL';
  quantity: number;
  price: number;
  fees: number;
  totalAmount: number;
  realizedPnl: number;
  tradeDate: string;
  notes: string;
  createdAt: string;
  symbol: string;
  stockName: string;
  exchange: string;
  currency: string;
}

export interface FinancialNewsArticle {
  id: number;
  title: string;
  summary: string;
  aiSummary: string;
  category: string;
  sourceName: string;
  sourceUrl: string;
  relatedSymbol: string;
  publishedAt: string;
}

export interface WatchlistEntry {
  id: number;
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  notes: string;
  quote: {
    price: number;
    dayChange: number;
    dayChangePct: number;
    dataStatus: string;
    priceTimestamp: string;
  } | null;
}

export interface ChatSessionItem {
  id: number;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface StructuredAssistantData {
  agentsUsed?: string[];
  toolsExecuted?: string[];
  tables?: Array<{ title: string; columns: string[]; rows: Array<Array<string | number>> }>;
  charts?: Array<{
    title: string;
    type: 'bar' | 'line';
    data: Array<{ label: string; value: number; secondary?: number }>;
  }>;
  sources?: Array<{ title: string; url: string; sourceName: string }>;
}

export interface ChatMessageItem {
  id: number;
  sessionId: number;
  role: 'user' | 'assistant';
  content: string;
  structuredData: StructuredAssistantData | null;
  createdAt: string;
}

export interface AgentLogItem {
  id: number;
  coordinatorIntent: string;
  routedAgent: string;
  toolName: string;
  toolArgs: Record<string, unknown>;
  status: string;
  latencyMs: number;
  errorMessage: string;
  createdAt: string;
}
