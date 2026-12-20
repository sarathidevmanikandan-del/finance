import { GoogleGenAI } from '@google/genai';
import { desc, eq, ilike, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { financialNews } from '../db/schema.ts';
import { cacheService } from './cacheService.ts';

export const NEWS_CATEGORIES = [
  'Indian Stock Market',
  'NSE',
  'BSE',
  'Global Markets',
  'Company Results',
  'IPO',
  'Banking and Finance',
  'Economy',
  'Mutual Funds',
] as const;

export type NewsCategory = (typeof NEWS_CATEGORIES)[number];

interface RawNewsItem {
  title: string;
  summary: string;
  category: NewsCategory;
  sourceName: string;
  sourceUrl: string;
  relatedSymbol: string;
  publishedAt: Date;
}

const KNOWN_TICKER_KEYWORDS: Array<{ keyword: RegExp; symbol: string }> = [
  { keyword: /\b(tcs|tata consultancy)\b/i, symbol: 'TCS.NS' },
  { keyword: /\b(reliance|jio)\b/i, symbol: 'RELIANCE.NS' },
  { keyword: /\b(hdfc bank|hdfcbank)\b/i, symbol: 'HDFCBANK.NS' },
  { keyword: /\b(infosys|infy)\b/i, symbol: 'INFY.NS' },
  { keyword: /\b(icici bank|icicibank)\b/i, symbol: 'ICICIBANK.NS' },
  { keyword: /\b(tata motors|tatamotors)\b/i, symbol: 'TATAMOTORS.NS' },
  { keyword: /\b(sbi|state bank of india)\b/i, symbol: 'SBIN.NS' },
  { keyword: /\b(airtel|bharti airtel)\b/i, symbol: 'BHARTIARTL.NS' },
  { keyword: /\b(wipro)\b/i, symbol: 'WIPRO.NS' },
  { keyword: /\b(itc)\b/i, symbol: 'ITC.NS' },
  { keyword: /\b(apple|aapl)\b/i, symbol: 'AAPL' },
  { keyword: /\b(nvidia|nvda)\b/i, symbol: 'NVDA' },
  { keyword: /\b(microsoft|msft)\b/i, symbol: 'MSFT' },
];

function classifyNewsCategory(title: string, summary: string, defaultCategory: NewsCategory): NewsCategory {
  const text = `${title} ${summary}`.toLowerCase();
  if (/\bipo\b|initial public|listing|allotment|drhp/.test(text)) return 'IPO';
  if (/q[1-4]\s*(fy|result|profit|net profit|earnings|revenue)|quarterly result/.test(text)) return 'Company Results';
  if (/mutual fund|sip|amfi|nav|aum/.test(text)) return 'Mutual Funds';
  if (/rbi|repo rate|bank|nbfc|credit growth|lending|hdfc|icici|sbi/.test(text)) return 'Banking and Finance';
  if (/gdp|inflation|cpi|fiscal|economy|exports|rupee|fed rate/.test(text)) return 'Economy';
  if (/\bnse\b|nifty/.test(text)) return 'NSE';
  if (/\bbse\b|sensex/.test(text)) return 'BSE';
  if (/wall street|nasdaq|dow|s&p 500|fed|us market|europe|nikkei/.test(text)) return 'Global Markets';
  return defaultCategory;
}

function detectRelatedSymbol(title: string, summary: string): string {
  const text = `${title} ${summary}`;
  for (const entry of KNOWN_TICKER_KEYWORDS) {
    if (entry.keyword.test(text)) return entry.symbol;
  }
  return '';
}

function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssItems(xml: string, fallbackSource: string, defaultCategory: NewsCategory): RawNewsItem[] {
  const items: RawNewsItem[] = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];

  for (const block of itemMatches.slice(0, 15)) {
    const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '';
    const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '';
    const descRaw = block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? '';
    const pubRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? '';
    const sourceRaw = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] ?? fallbackSource;

    const title = decodeXmlEntities(titleRaw);
    const link = linkRaw.trim();
    const summary = decodeXmlEntities(descRaw).slice(0, 420);
    const sourceName = decodeXmlEntities(sourceRaw) || fallbackSource;

    if (!title || !isValidHttpUrl(link)) continue;

    const publishedAt = pubRaw ? new Date(pubRaw) : new Date();
    const safeDate = Number.isNaN(publishedAt.getTime()) ? new Date() : publishedAt;

    items.push({
      title,
      summary: summary || title,
      category: classifyNewsCategory(title, summary, defaultCategory),
      sourceName,
      sourceUrl: link,
      relatedSymbol: detectRelatedSymbol(title, summary),
      publishedAt: safeDate,
    });
  }

  return items;
}

async function fetchRssFeed(url: string, fallbackSource: string, defaultCategory: NewsCategory): Promise<RawNewsItem[]> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; EquiPulseTreasury/1.0)',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
    });
    clearTimeout(timeout);
    if (!res.ok) return [];
    const xml = await res.text();
    return parseRssItems(xml, fallbackSource, defaultCategory);
  } catch {
    return [];
  }
}

async function fetchMarketauxNews(): Promise<RawNewsItem[]> {
  const apiKey = process.env['MARKETAUX_API_KEY'];
  if (!apiKey) return [];

  try {
    const url = `https://api.marketaux.com/v1/news/all?countries=in,us&filter_entities=true&language=en&limit=3&api_token=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: Array<{
        title?: string;
        description?: string;
        snippet?: string;
        url?: string;
        source?: string;
        published_at?: string;
        entities?: Array<{ symbol?: string }>;
      }>;
    };

    return (json.data ?? [])
      .filter((d) => d.title && d.url && isValidHttpUrl(d.url))
      .map((d) => {
        const title = d.title!;
        const summary = d.description || d.snippet || title;
        const symbol = d.entities?.[0]?.symbol ?? detectRelatedSymbol(title, summary);
        return {
          title,
          summary,
          category: classifyNewsCategory(title, summary, 'Indian Stock Market'),
          sourceName: d.source || 'Marketaux',
          sourceUrl: d.url!,
          relatedSymbol: symbol,
          publishedAt: d.published_at ? new Date(d.published_at) : new Date(),
        };
      });
  } catch {
    return [];
  }
}

async function fetchFinnhubNews(): Promise<RawNewsItem[]> {
  const apiKey = process.env['FINNHUB_API_KEY'];
  if (!apiKey) return [];

  try {
    const url = `https://finnhub.io/api/v1/news?category=general&token=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const json = (await res.json()) as Array<{
      headline?: string;
      summary?: string;
      url?: string;
      source?: string;
      datetime?: number;
      related?: string;
    }>;

    return json
      .slice(0, 10)
      .filter((d) => d.headline && d.url && isValidHttpUrl(d.url))
      .map((d) => {
        const title = d.headline!;
        const summary = d.summary || title;
        return {
          title,
          summary,
          category: classifyNewsCategory(title, summary, 'Global Markets'),
          sourceName: d.source || 'Finnhub',
          sourceUrl: d.url!,
          relatedSymbol: d.related || detectRelatedSymbol(title, summary),
          publishedAt: d.datetime ? new Date(d.datetime * 1000) : new Date(),
        };
      });
  } catch {
    return [];
  }
}

export async function refreshFinancialNews(force = false): Promise<void> {
  const lastRefresh = cacheService.get<boolean>('news:refreshed');
  if (lastRefresh && !force) return;

  const feeds: Array<Promise<RawNewsItem[]>> = [
    fetchRssFeed(
      'https://news.google.com/rss/search?q=Indian+stock+market+NSE+BSE+Nifty+Sensex&hl=en-IN&gl=IN&ceid=IN:en',
      'Google News Finance India',
      'Indian Stock Market',
    ),
    fetchRssFeed(
      'https://news.google.com/rss/search?q=TCS+Reliance+HDFC+Bank+Infosys+stock+market&hl=en-IN&gl=IN&ceid=IN:en',
      'Indian Equities Wire',
      'NSE',
    ),
    fetchRssFeed(
      'https://news.google.com/rss/search?q=RBI+economy+IPO+mutual+funds+India&hl=en-IN&gl=IN&ceid=IN:en',
      'India Economy & IPO',
      'Economy',
    ),
    fetchRssFeed(
      'https://news.google.com/rss/search?q=global+stock+market+Nasdaq+S%26P+500&hl=en-US&gl=US&ceid=US:en',
      'Global Markets Wire',
      'Global Markets',
    ),
    fetchMarketauxNews(),
    fetchFinnhubNews(),
  ];

  const results = await Promise.all(feeds);
  const allItems = results.flat();

  for (const item of allItems) {
    try {
      await db
        .insert(financialNews)
        .values({
          title: item.title,
          summary: item.summary,
          category: item.category,
          sourceName: item.sourceName,
          sourceUrl: item.sourceUrl,
          relatedSymbol: item.relatedSymbol,
          publishedAt: item.publishedAt,
        })
        .onConflictDoNothing({ target: financialNews.sourceUrl });
    } catch {
      // Ignore individual duplicates
    }
  }

  cacheService.set('news:refreshed', true, 10 * 60_000); // 10 min refresh TTL
}

export async function listFinancialNews(params: {
  category?: string;
  search?: string;
  symbols?: string[];
  portfolioOnly?: boolean;
  limit?: number;
}) {
  await refreshFinancialNews(false);

  const all = await db
    .select()
    .from(financialNews)
    .orderBy(desc(financialNews.publishedAt))
    .limit(120);

  let filtered = all;

  if (params.category && params.category !== 'All') {
    filtered = filtered.filter((n) => n.category === params.category);
  }

  if (params.portfolioOnly && params.symbols && params.symbols.length > 0) {
    const upperSyms = new Set(params.symbols.map((s) => s.toUpperCase()));
    const baseSyms = params.symbols.map((s) => s.split('.')[0].toUpperCase());
    filtered = filtered.filter((n) => {
      if (n.relatedSymbol && upperSyms.has(n.relatedSymbol.toUpperCase())) return true;
      const text = `${n.title} ${n.summary}`.toUpperCase();
      return baseSyms.some((sym) => sym.length >= 3 && text.includes(sym));
    });
  }

  if (params.search && params.search.trim()) {
    const q = params.search.trim().toLowerCase();
    filtered = filtered.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.summary.toLowerCase().includes(q) ||
        n.relatedSymbol.toLowerCase().includes(q) ||
        n.sourceName.toLowerCase().includes(q),
    );
  }

  return filtered.slice(0, params.limit ?? 40);
}

export async function generateNewsAiSummary(newsId: number) {
  const rows = await db
    .select()
    .from(financialNews)
    .where(eq(financialNews.id, newsId))
    .limit(1);

  if (rows.length === 0) {
    throw new Error('News article not found.');
  }

  const article = rows[0];
  if (article.aiSummary) return article;

  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('Gemini API key is not configured on the server.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    system_instruction:
      'You are a financial news analyst for corporate equity investors. Summarize the headline and excerpt factually in 2 concise sentences highlighting investor relevance. Never invent figures or price targets not stated in the input.',
    input: `Headline: ${article.title}\nSource: ${article.sourceName}\nCategory: ${article.category}\nRelated Symbol: ${article.relatedSymbol || 'General'}\nDetails: ${article.summary}`,
    generation_config: { thinking_level: 'low' },
    store: false,
  });

  const aiSummary =
    interaction.output_text?.trim() ||
    'Summary unavailable for this article.';

  const [updated] = await db
    .update(financialNews)
    .set({ aiSummary })
    .where(eq(financialNews.id, newsId))
    .returning();

  return updated;
}

export async function searchNewsInDb(query: string, limit = 15) {
  await refreshFinancialNews(false);
  const pattern = `%${query.trim()}%`;
  return db
    .select()
    .from(financialNews)
    .where(
      or(
        ilike(financialNews.title, pattern),
        ilike(financialNews.summary, pattern),
        ilike(financialNews.relatedSymbol, pattern),
      ),
    )
    .orderBy(desc(financialNews.publishedAt))
    .limit(limit);
}
