import { desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { stockPrices, stocks } from '../db/schema.ts';
import { cacheService } from './cacheService.ts';

export interface MarketQuote {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  price: number;
  previousClose: number;
  dayChange: number;
  dayChangePct: number;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  priceTimestamp: string;
  provider: string;
  dataStatus: 'LIVE' | 'DELAYED' | 'CACHED' | 'UNAVAILABLE';
}

export interface HistoricalCandle {
  date: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketSearchResult {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  sector: string;
}

export const KNOWN_STOCK_CATALOG: MarketSearchResult[] = [
  { symbol: 'TCS.NS', name: 'Tata Consultancy Services Ltd.', exchange: 'NSE', currency: 'INR', sector: 'Information Technology' },
  { symbol: 'RELIANCE.NS', name: 'Reliance Industries Ltd.', exchange: 'NSE', currency: 'INR', sector: 'Energy & Conglomerate' },
  { symbol: 'HDFCBANK.NS', name: 'HDFC Bank Ltd.', exchange: 'NSE', currency: 'INR', sector: 'Banking & Finance' },
  { symbol: 'INFY.NS', name: 'Infosys Ltd.', exchange: 'NSE', currency: 'INR', sector: 'Information Technology' },
  { symbol: 'ICICIBANK.NS', name: 'ICICI Bank Ltd.', exchange: 'NSE', currency: 'INR', sector: 'Banking & Finance' },
  { symbol: 'TATAMOTORS.NS', name: 'Tata Motors Ltd.', exchange: 'NSE', currency: 'INR', sector: 'Automobiles' },
  { symbol: 'SBIN.NS', name: 'State Bank of India', exchange: 'NSE', currency: 'INR', sector: 'Banking & Finance' },
  { symbol: 'BHARTIARTL.NS', name: 'Bharti Airtel Ltd.', exchange: 'NSE', currency: 'INR', sector: 'Telecom' },
  { symbol: 'ITC.NS', name: 'ITC Ltd.', exchange: 'NSE', currency: 'INR', sector: 'FMCG' },
  { symbol: 'WIPRO.NS', name: 'Wipro Ltd.', exchange: 'NSE', currency: 'INR', sector: 'Information Technology' },
  { symbol: 'LT.NS', name: 'Larsen & Toubro Ltd.', exchange: 'NSE', currency: 'INR', sector: 'Infrastructure' },
  { symbol: 'SUNPHARMA.NS', name: 'Sun Pharmaceutical Industries', exchange: 'NSE', currency: 'INR', sector: 'Healthcare' },
  { symbol: 'RELIANCE.BO', name: 'Reliance Industries Ltd. (BSE)', exchange: 'BSE', currency: 'INR', sector: 'Energy & Conglomerate' },
  { symbol: 'TCS.BO', name: 'Tata Consultancy Services (BSE)', exchange: 'BSE', currency: 'INR', sector: 'Information Technology' },
  { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', currency: 'USD', sector: 'Information Technology' },
  { symbol: 'MSFT', name: 'Microsoft Corporation', exchange: 'NASDAQ', currency: 'USD', sector: 'Information Technology' },
  { symbol: 'NVDA', name: 'NVIDIA Corporation', exchange: 'NASDAQ', currency: 'USD', sector: 'Semiconductors' },
  { symbol: 'GOOGL', name: 'Alphabet Inc.', exchange: 'NASDAQ', currency: 'USD', sector: 'Technology' },
];

async function fetchWithRetry(url: string, retries = 2): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; EquiPulseTreasury/1.0)',
          Accept: 'application/json',
        },
      });
      clearTimeout(timeout);
      if (res.status === 429 || res.status >= 500) {
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Upstream market request failed');
}

function inferExchangeFromSymbol(symbol: string): string {
  const upper = symbol.toUpperCase();
  if (upper.endsWith('.NS')) return 'NSE';
  if (upper.endsWith('.BO')) return 'BSE';
  return 'NASDAQ';
}

function inferCurrencyFromSymbol(symbol: string, metaCurrency?: string): string {
  if (metaCurrency) return metaCurrency;
  const upper = symbol.toUpperCase();
  if (upper.endsWith('.NS') || upper.endsWith('.BO')) return 'INR';
  return 'USD';
}

async function fetchYahooQuote(symbol: string): Promise<MarketQuote | null> {
  try {
    const encoded = encodeURIComponent(symbol);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=5d&interval=1d`;
    const res = await fetchWithRetry(url, 1);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            symbol?: string;
            longName?: string;
            shortName?: string;
            currency?: string;
            exchangeName?: string;
            regularMarketPrice?: number;
            chartPreviousClose?: number;
            previousClose?: number;
            regularMarketDayHigh?: number;
            regularMarketDayLow?: number;
            regularMarketVolume?: number;
            regularMarketTime?: number;
          };
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };

    const result = json.chart?.result?.[0];
    const meta = result?.meta;
    if (!meta || typeof meta.regularMarketPrice !== 'number') return null;

    const quoteSeries = result?.indicators?.quote?.[0];
    const closes = (quoteSeries?.close ?? []).filter((v): v is number => typeof v === 'number');
    const opens = (quoteSeries?.open ?? []).filter((v): v is number => typeof v === 'number');

    const price = meta.regularMarketPrice;
    const prevClose =
      meta.previousClose ??
      meta.chartPreviousClose ??
      (closes.length >= 2 ? closes[closes.length - 2] : price);

    const dayChange = Math.round((price - prevClose) * 100) / 100;
    const dayChangePct = prevClose > 0 ? Math.round(((price - prevClose) / prevClose) * 10000) / 100 : 0;

    const tsSec = meta.regularMarketTime ?? Math.floor(Date.now() / 1000);
    const catalogMatch = KNOWN_STOCK_CATALOG.find(
      (c) => c.symbol.toUpperCase() === symbol.toUpperCase(),
    );

    return {
      symbol: symbol.toUpperCase(),
      name: meta.longName || meta.shortName || catalogMatch?.name || symbol.toUpperCase(),
      exchange: catalogMatch?.exchange || inferExchangeFromSymbol(symbol),
      currency: inferCurrencyFromSymbol(symbol, meta.currency),
      price,
      previousClose: prevClose,
      dayChange,
      dayChangePct,
      open: opens.length > 0 ? opens[opens.length - 1] : null,
      high: meta.regularMarketDayHigh ?? null,
      low: meta.regularMarketDayLow ?? null,
      volume: meta.regularMarketVolume ?? null,
      priceTimestamp: new Date(tsSec * 1000).toISOString(),
      provider: 'YAHOO_FINANCE',
      dataStatus: 'DELAYED',
    };
  } catch (error) {
    console.warn(`Yahoo Finance quote fetch failed for ${symbol}:`, error);
    return null;
  }
}

async function fetchTwelveDataQuote(symbol: string): Promise<MarketQuote | null> {
  const apiKey = process.env['TWELVE_DATA_API_KEY'];
  if (!apiKey) return null;

  // Twelve Data uses TCS:NSE instead of TCS.NS
  const tdSymbol = symbol.endsWith('.NS')
    ? `${symbol.slice(0, -3)}:NSE`
    : symbol.endsWith('.BO')
      ? `${symbol.slice(0, -3)}:BSE`
      : symbol;

  try {
    const url = `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(tdSymbol)}&apikey=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithRetry(url, 1);
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, string | undefined>;
    if (data.status === 'error' || !data.close) return null;

    const price = Number(data.close);
    const prevClose = Number(data.previous_close ?? data.close);
    if (!Number.isFinite(price) || price <= 0) return null;

    return {
      symbol: symbol.toUpperCase(),
      name: data.name || symbol.toUpperCase(),
      exchange: inferExchangeFromSymbol(symbol),
      currency: data.currency || inferCurrencyFromSymbol(symbol),
      price,
      previousClose: prevClose,
      dayChange: Number(data.change ?? price - prevClose),
      dayChangePct: Number(data.percent_change ?? 0),
      open: data.open ? Number(data.open) : null,
      high: data.high ? Number(data.high) : null,
      low: data.low ? Number(data.low) : null,
      volume: data.volume ? Number(data.volume) : null,
      priceTimestamp: data.datetime ? new Date(data.datetime).toISOString() : new Date().toISOString(),
      provider: 'TWELVE_DATA',
      dataStatus: 'LIVE',
    };
  } catch {
    return null;
  }
}

async function fetchFinnhubQuote(symbol: string): Promise<MarketQuote | null> {
  const apiKey = process.env['FINNHUB_API_KEY'];
  if (!apiKey || symbol.includes('.')) return null; // Free Finnhub focuses on US tickers

  try {
    const url = `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithRetry(url, 1);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      c?: number;
      pc?: number;
      d?: number;
      dp?: number;
      h?: number;
      l?: number;
      o?: number;
      t?: number;
    };
    if (!data.c || data.c <= 0) return null;

    return {
      symbol: symbol.toUpperCase(),
      name: symbol.toUpperCase(),
      exchange: 'NASDAQ',
      currency: 'USD',
      price: data.c,
      previousClose: data.pc ?? data.c,
      dayChange: data.d ?? 0,
      dayChangePct: data.dp ?? 0,
      open: data.o ?? null,
      high: data.h ?? null,
      low: data.l ?? null,
      volume: null,
      priceTimestamp: data.t ? new Date(data.t * 1000).toISOString() : new Date().toISOString(),
      provider: 'FINNHUB',
      dataStatus: 'LIVE',
    };
  } catch {
    return null;
  }
}

export async function getQuoteForSymbol(
  symbol: string,
  stockId?: number,
): Promise<MarketQuote | null> {
  const normalized = symbol.trim().toUpperCase();
  const cacheKey = `quote:${normalized}`;
  const cached = cacheService.get<MarketQuote>(cacheKey);
  if (cached) return cached;

  // Provider abstraction: optional configured paid/keyed providers first, then Yahoo Finance
  let quote =
    (await fetchTwelveDataQuote(normalized)) ??
    (await fetchFinnhubQuote(normalized)) ??
    (await fetchYahooQuote(normalized));

  if (quote) {
    cacheService.set(cacheKey, quote, 60_000); // 60s quote TTL
    if (stockId) {
      try {
        await db.insert(stockPrices).values({
          stockId,
          price: quote.price,
          previousClose: quote.previousClose,
          dayChange: quote.dayChange,
          dayChangePct: quote.dayChangePct,
          open: quote.open,
          high: quote.high,
          low: quote.low,
          volume: quote.volume,
          currency: quote.currency,
          provider: quote.provider,
          dataStatus: quote.dataStatus,
          priceTimestamp: new Date(quote.priceTimestamp),
        });
      } catch (err) {
        console.warn('Failed to persist stock_prices snapshot:', err);
      }
    }
    return quote;
  }

  // Fallback to latest DB cached price if upstream API is temporarily unavailable
  if (stockId) {
    const dbLatest = await db
      .select()
      .from(stockPrices)
      .where(eq(stockPrices.stockId, stockId))
      .orderBy(desc(stockPrices.priceTimestamp))
      .limit(1);

    if (dbLatest.length > 0) {
      const row = dbLatest[0];
      const stockRow = await db.select().from(stocks).where(eq(stocks.id, stockId)).limit(1);
      const fallback: MarketQuote = {
        symbol: normalized,
        name: stockRow[0]?.name ?? normalized,
        exchange: stockRow[0]?.exchange ?? inferExchangeFromSymbol(normalized),
        currency: row.currency,
        price: row.price,
        previousClose: row.previousClose,
        dayChange: row.dayChange,
        dayChangePct: row.dayChangePct,
        open: row.open,
        high: row.high,
        low: row.low,
        volume: row.volume,
        priceTimestamp: row.priceTimestamp.toISOString(),
        provider: row.provider,
        dataStatus: 'CACHED',
      };
      cacheService.set(cacheKey, fallback, 30_000);
      return fallback;
    }
  }

  return null;
}

export async function getHistoricalCandles(
  symbol: string,
  range: '1mo' | '3mo' | '6mo' | '1y' = '1y',
): Promise<HistoricalCandle[]> {
  const normalized = symbol.trim().toUpperCase();
  const cacheKey = `history:${normalized}:${range}`;
  const cached = cacheService.get<HistoricalCandle[]>(cacheKey);
  if (cached) return cached;

  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(normalized)}?range=${range}&interval=1d`;
    const res = await fetchWithRetry(url, 1);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };

    const result = json.chart?.result?.[0];
    const timestamps = result?.timestamp ?? [];
    const quote = result?.indicators?.quote?.[0];
    if (!timestamps.length || !quote) return [];

    const candles: HistoricalCandle[] = [];
    for (let i = 0; i < timestamps.length; i += 1) {
      const close = quote.close?.[i];
      if (typeof close !== 'number' || !Number.isFinite(close)) continue;
      const date = new Date(timestamps[i] * 1000).toISOString().slice(0, 10);
      candles.push({
        date,
        open: typeof quote.open?.[i] === 'number' ? (quote.open[i] as number) : close,
        high: typeof quote.high?.[i] === 'number' ? (quote.high[i] as number) : close,
        low: typeof quote.low?.[i] === 'number' ? (quote.low[i] as number) : close,
        close: Math.round(close * 100) / 100,
        volume: typeof quote.volume?.[i] === 'number' ? (quote.volume[i] as number) : 0,
      });
    }

    cacheService.set(cacheKey, candles, 15 * 60_000); // 15 min TTL
    return candles;
  } catch (error) {
    console.warn(`Historical candles fetch failed for ${normalized}:`, error);
    return [];
  }
}

export async function getUsdInrRate(): Promise<number> {
  const cached = cacheService.get<number>('fx:USDINR');
  if (cached) return cached;

  const quote = await fetchYahooQuote('USDINR=X');
  if (quote && quote.price > 50 && quote.price < 150) {
    cacheService.set('fx:USDINR', quote.price, 60 * 60_000);
    return quote.price;
  }
  return 84.5;
}

export async function searchMarketStocks(query: string): Promise<MarketSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return KNOWN_STOCK_CATALOG.slice(0, 12);

  const lower = trimmed.toLowerCase();
  const localMatches = KNOWN_STOCK_CATALOG.filter(
    (s) =>
      s.symbol.toLowerCase().includes(lower) ||
      s.name.toLowerCase().includes(lower) ||
      s.sector.toLowerCase().includes(lower),
  );

  try {
    const cacheKey = `search:${lower}`;
    const cached = cacheService.get<MarketSearchResult[]>(cacheKey);
    if (cached) return cached;

    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(trimmed)}&quotesCount=8&newsCount=0`;
    const res = await fetchWithRetry(url, 0);
    if (!res.ok) return localMatches;

    const json = (await res.json()) as {
      quotes?: Array<{
        symbol?: string;
        shortname?: string;
        longname?: string;
        exchange?: string;
        quoteType?: string;
        sector?: string;
      }>;
    };

    const remoteMatches: MarketSearchResult[] = (json.quotes ?? [])
      .filter((q) => q.symbol && (q.quoteType === 'EQUITY' || q.quoteType === 'ETF'))
      .map((q) => {
        const sym = (q.symbol ?? '').toUpperCase();
        return {
          symbol: sym,
          name: q.longname || q.shortname || sym,
          exchange: q.exchange === 'NSI' ? 'NSE' : q.exchange === 'BSE' ? 'BSE' : inferExchangeFromSymbol(sym),
          currency: inferCurrencyFromSymbol(sym),
          sector: q.sector || 'Equities',
        };
      });

    const merged = new Map<string, MarketSearchResult>();
    for (const item of [...localMatches, ...remoteMatches]) {
      if (!merged.has(item.symbol)) merged.set(item.symbol, item);
    }
    const results = Array.from(merged.values()).slice(0, 12);
    cacheService.set(cacheKey, results, 10 * 60_000);
    return results;
  } catch {
    return localMatches;
  }
}

export async function ensureStockRecord(input: {
  symbol: string;
  name?: string;
  exchange?: string;
  sector?: string;
  currency?: string;
}) {
  const symbol = input.symbol.trim().toUpperCase();
  const existing = await db.select().from(stocks).where(eq(stocks.symbol, symbol)).limit(1);
  if (existing.length > 0) return existing[0];

  const catalog = KNOWN_STOCK_CATALOG.find((s) => s.symbol === symbol);
  const [created] = await db
    .insert(stocks)
    .values({
      symbol,
      name: input.name?.trim() || catalog?.name || symbol,
      exchange: input.exchange?.trim() || catalog?.exchange || inferExchangeFromSymbol(symbol),
      sector: input.sector?.trim() || catalog?.sector || 'Equities',
      currency: input.currency?.trim() || catalog?.currency || inferCurrencyFromSymbol(symbol),
    })
    .returning();

  return created;
}
