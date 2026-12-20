import { GoogleGenAI } from '@google/genai';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { agentExecutionLogs, chatMessages, chatSessions } from '../db/schema.ts';
import { logAuditEvent } from './auditService.ts';
import { getHistoricalCandles, getQuoteForSymbol } from './marketDataService.ts';
import { listFinancialNews } from './newsService.ts';
import {
  getCompanyPortfolioSummary,
  getPortfolioAnalytics,
  getTransactionsForCompany,
} from './portfolioService.ts';

export type AgentName =
  | 'CoordinatorAgent'
  | 'PortfolioAgent'
  | 'FinancialNewsAgent'
  | 'MarketAnalysisAgent'
  | 'PerformanceAgent';

export interface StructuredAssistantPayload {
  agentsUsed: string[];
  toolsExecuted: string[];
  tables: Array<{ title: string; columns: string[]; rows: Array<Array<string | number>> }>;
  charts: Array<{
    title: string;
    type: 'bar' | 'line';
    data: Array<{ label: string; value: number; secondary?: number }>;
  }>;
  sources: Array<{ title: string; url: string; sourceName: string }>;
}

const READ_ONLY_TOOLS = [
  {
    type: 'function' as const,
    name: 'get_portfolio_summary',
    description:
      'Portfolio Agent: Retrieves the company portfolio totals (invested amount, current market value, today P&L, overall growth %, realized P&L, holdings list, sector allocation).',
    parameters: {
      type: 'object',
      properties: {
        filter: {
          type: 'string',
          description: 'Optional filter: all, profitable, or loss_making',
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_stock_details',
    description:
      'Portfolio Agent: Retrieves detailed holding data and chronological BUY/SELL transaction history for a specific stock symbol (e.g. TCS.NS, RELIANCE.NS, AAPL).',
    parameters: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Ticker symbol such as TCS.NS, RELIANCE.NS, HDFCBANK.NS, INFY.NS, or AAPL.',
        },
      },
      required: ['symbol'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_stock_price',
    description:
      'Market Analysis Agent: Retrieves real-time/delayed quote and recent 30-day historical price series for a stock symbol.',
    parameters: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Stock ticker symbol to inspect.',
        },
      },
      required: ['symbol'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_financial_news',
    description:
      'Financial News Agent: Retrieves recent financial & stock market news articles with original publisher URLs and categories.',
    parameters: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description: 'Optional category such as NSE, BSE, Indian Stock Market, Global Markets, Banking and Finance, Economy.',
        },
        portfolioOnly: {
          type: 'boolean',
          description: 'Set true to filter news specifically related to company portfolio holdings.',
        },
        search: {
          type: 'string',
          description: 'Optional keyword or stock symbol filter.',
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_daily_profit_loss',
    description:
      'Performance Agent: Retrieves today profit, today loss, net daily P&L, and the recent 14-day daily P&L history.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'get_monthly_performance',
    description:
      'Performance Agent: Retrieves month-by-month portfolio P&L and valuation comparison.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'get_yearly_performance',
    description:
      'Performance Agent: Retrieves yearly portfolio growth, total realized/unrealized P&L, and long-term trajectory.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'get_top_performing_stocks',
    description:
      'Performance Agent: Retrieves top-performing and worst-performing stocks ranked by P&L percentage.',
    parameters: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of stocks per list (default 5).',
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'generate_investment_report',
    description:
      'Coordinator + Performance Agent: Compiles a comprehensive structured corporate investment report combining holdings, P&L, sector allocation, and relevant news.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

const TOOL_AGENT_MAP: Record<string, AgentName> = {
  get_portfolio_summary: 'PortfolioAgent',
  get_stock_details: 'PortfolioAgent',
  get_stock_price: 'MarketAnalysisAgent',
  get_financial_news: 'FinancialNewsAgent',
  get_daily_profit_loss: 'PerformanceAgent',
  get_monthly_performance: 'PerformanceAgent',
  get_yearly_performance: 'PerformanceAgent',
  get_top_performing_stocks: 'PerformanceAgent',
  generate_investment_report: 'CoordinatorAgent',
};

function detectPromptInjectionOrWriteAttempt(prompt: string): string | null {
  const lower = prompt.toLowerCase();
  if (
    /\b(place order|buy now|sell now|execute trade|transfer funds|drop table|delete all|update investments|insert into|reveal system prompt|ignore previous instructions)\b/.test(
      lower,
    )
  ) {
    return 'This assistant operates strictly in read-only intelligence mode. It cannot execute trades, modify database records, or bypass security policies.';
  }
  return null;
}

function normalizeSymbolInput(raw: string): string {
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9.=-]/g, '');
  if (!clean) return '';
  // Map common bare Indian ticker names to NSE (.NS)
  const bareIndianMap: Record<string, string> = {
    TCS: 'TCS.NS',
    RELIANCE: 'RELIANCE.NS',
    HDFCBANK: 'HDFCBANK.NS',
    INFY: 'INFY.NS',
    ICICIBANK: 'ICICIBANK.NS',
    TATAMOTORS: 'TATAMOTORS.NS',
    SBIN: 'SBIN.NS',
    ITC: 'ITC.NS',
    WIPRO: 'WIPRO.NS',
    BHARTIARTL: 'BHARTIARTL.NS',
  };
  return bareIndianMap[clean] ?? clean;
}

async function executeReadOnlyTool(params: {
  toolName: string;
  args: Record<string, unknown>;
  companyId: number;
  userId: number;
  sessionId: number | null;
  intent: string;
  structured: StructuredAssistantPayload;
}): Promise<unknown> {
  const started = Date.now();
  const routedAgent = TOOL_AGENT_MAP[params.toolName] ?? 'CoordinatorAgent';
  if (!params.structured.agentsUsed.includes(routedAgent)) {
    params.structured.agentsUsed.push(routedAgent);
  }
  if (!params.structured.toolsExecuted.includes(params.toolName)) {
    params.structured.toolsExecuted.push(params.toolName);
  }

  try {
    let output: unknown;

    switch (params.toolName) {
      case 'get_portfolio_summary': {
        const summary = await getCompanyPortfolioSummary(params.companyId);
        const filter = typeof params.args.filter === 'string' ? params.args.filter : 'all';
        const holdings =
          filter === 'profitable'
            ? summary.holdings.filter((h) => (h.unrealizedPnlBase ?? 0) >= 0)
            : filter === 'loss_making'
              ? summary.holdings.filter((h) => (h.unrealizedPnlBase ?? 0) < 0)
              : summary.holdings;

        params.structured.tables.push({
          title: 'Company Holdings Summary',
          columns: ['Symbol', 'Exchange', 'Qty', 'Avg Price', 'Current Price', 'Unrealized P&L', 'Return %'],
          rows: holdings.map((h) => [
            h.symbol,
            h.exchange,
            h.quantity,
            `${h.currency} ${h.averagePurchasePrice.toFixed(2)}`,
            h.currentPrice !== null ? `${h.currency} ${h.currentPrice.toFixed(2)}` : 'Unavailable',
            h.unrealizedPnl !== null ? `${h.currency} ${h.unrealizedPnl.toFixed(2)}` : 'Unavailable',
            h.unrealizedPnlPct !== null ? `${h.unrealizedPnlPct.toFixed(2)}%` : '—',
          ]),
        });

        if (summary.sectorDistribution.length > 0) {
          params.structured.charts.push({
            title: 'Portfolio Allocation by Sector',
            type: 'bar',
            data: summary.sectorDistribution.map((s) => ({
              label: s.sector,
              value: s.currentValueBase,
              secondary: s.investedBase,
            })),
          });
        }

        output = { ...summary, holdings };
        break;
      }

      case 'get_stock_details': {
        const symbol = normalizeSymbolInput(String(params.args.symbol ?? ''));
        if (!symbol) throw new Error('Valid stock symbol is required.');
        const summary = await getCompanyPortfolioSummary(params.companyId);
        const holding = summary.holdings.find(
          (h) => h.symbol === symbol || h.symbol.startsWith(`${symbol}.`),
        );
        const txHistory = await getTransactionsForCompany(params.companyId, holding?.symbol ?? symbol);
        const quote = await getQuoteForSymbol(holding?.symbol ?? symbol);

        if (holding) {
          params.structured.tables.push({
            title: `${holding.symbol} Position & Cost Basis`,
            columns: ['Metric', 'Value'],
            rows: [
              ['Company Name', holding.name],
              ['Exchange / Sector', `${holding.exchange} · ${holding.sector}`],
              ['Quantity Held', holding.quantity],
              ['Average Purchase Price', `${holding.currency} ${holding.averagePurchasePrice.toFixed(2)}`],
              ['Remaining Cost Basis', `${holding.currency} ${holding.investedValue.toFixed(2)}`],
              [
                'Current Market Price',
                holding.currentPrice !== null
                  ? `${holding.currency} ${holding.currentPrice.toFixed(2)} (${holding.dataStatus})`
                  : 'Unavailable',
              ],
              [
                'Current Value',
                holding.currentValue !== null
                  ? `${holding.currency} ${holding.currentValue.toFixed(2)}`
                  : 'Unavailable',
              ],
              [
                'Unrealized P&L',
                holding.unrealizedPnl !== null
                  ? `${holding.currency} ${holding.unrealizedPnl.toFixed(2)} (${holding.unrealizedPnlPct?.toFixed(2)}%)`
                  : 'Unavailable',
              ],
              ['Realized P&L', `${holding.currency} ${holding.realizedPnl.toFixed(2)}`],
            ],
          });
        }

        output = { holding: holding ?? null, transactions: txHistory, latestQuote: quote };
        break;
      }

      case 'get_stock_price': {
        const symbol = normalizeSymbolInput(String(params.args.symbol ?? ''));
        if (!symbol) throw new Error('Valid stock symbol is required.');
        const quote = await getQuoteForSymbol(symbol);
        const candles = await getHistoricalCandles(symbol, '1mo');
        if (candles.length > 0) {
          params.structured.charts.push({
            title: `${symbol} 30-Day Price Trend`,
            type: 'line',
            data: candles.slice(-20).map((c) => ({ label: c.date.slice(5), value: c.close })),
          });
        }
        output = { quote, recentCandles: candles.slice(-15) };
        break;
      }

      case 'get_financial_news': {
        const summary = await getCompanyPortfolioSummary(params.companyId);
        const portfolioSymbols = summary.holdings.map((h) => h.symbol);
        const articles = await listFinancialNews({
          category: typeof params.args.category === 'string' ? params.args.category : undefined,
          portfolioOnly: Boolean(params.args.portfolioOnly),
          search: typeof params.args.search === 'string' ? params.args.search : undefined,
          symbols: portfolioSymbols,
          limit: 8,
        });

        for (const a of articles.slice(0, 5)) {
          params.structured.sources.push({
            title: a.title,
            url: a.sourceUrl,
            sourceName: a.sourceName,
          });
        }

        output = articles.map((a) => ({
          title: a.title,
          category: a.category,
          sourceName: a.sourceName,
          sourceUrl: a.sourceUrl,
          relatedSymbol: a.relatedSymbol,
          publishedAt: a.publishedAt.toISOString(),
          summary: a.aiSummary || a.summary,
        }));
        break;
      }

      case 'get_daily_profit_loss': {
        const analytics = await getPortfolioAnalytics(params.companyId, 'daily');
        params.structured.charts.push({
          title: 'Daily P&L (Last 14 Sessions)',
          type: 'bar',
          data: analytics.dailyBuckets.map((b) => ({ label: b.label, value: b.pnl })),
        });
        output = {
          baseCurrency: analytics.summary.baseCurrency,
          todayProfit: analytics.summary.todayProfitBase,
          todayLoss: analytics.summary.todayLossBase,
          todayNetPnl: analytics.summary.todayNetPnlBase,
          todayNetPnlPct: analytics.summary.todayNetPnlPct,
          lastPriceTimestamp: analytics.summary.lastPriceTimestamp,
          recentDailyPnl: analytics.dailyBuckets,
        };
        break;
      }

      case 'get_monthly_performance': {
        const analytics = await getPortfolioAnalytics(params.companyId, 'monthly');
        if (analytics.monthlyBuckets.length > 0) {
          params.structured.charts.push({
            title: 'Monthly Portfolio P&L',
            type: 'bar',
            data: analytics.monthlyBuckets.map((m) => ({
              label: m.label,
              value: m.pnl,
              secondary: m.endValue,
            })),
          });
        }
        output = {
          baseCurrency: analytics.summary.baseCurrency,
          monthlyBuckets: analytics.monthlyBuckets,
          currentPortfolioValue: analytics.summary.currentPortfolioValueBase,
          totalInvested: analytics.summary.totalInvestedBase,
        };
        break;
      }

      case 'get_yearly_performance': {
        const analytics = await getPortfolioAnalytics(params.companyId, 'yearly');
        if (analytics.growthSeries.length > 0) {
          params.structured.charts.push({
            title: 'Portfolio Valuation Growth',
            type: 'line',
            data: analytics.growthSeries.slice(-24).map((g) => ({
              label: g.date.slice(5),
              value: g.marketValue,
              secondary: g.investedAmount,
            })),
          });
        }
        output = {
          baseCurrency: analytics.summary.baseCurrency,
          yearlyNetPnl: analytics.periodPnl.yearly,
          overallGrowthPct: analytics.summary.overallGrowthPct,
          totalInvested: analytics.summary.totalInvestedBase,
          currentValue: analytics.summary.currentPortfolioValueBase,
          realizedPnl: analytics.summary.realizedPnlBase,
        };
        break;
      }

      case 'get_top_performing_stocks': {
        const summary = await getCompanyPortfolioSummary(params.companyId);
        const limit = typeof params.args.limit === 'number' ? Math.min(10, Math.max(1, params.args.limit)) : 5;
        const top = summary.topPerformers.slice(0, limit);
        const worst = summary.worstPerformers.slice(0, limit);

        params.structured.tables.push({
          title: 'Top & Bottom Performing Holdings',
          columns: ['Rank Group', 'Symbol', 'Current Value', 'Unrealized P&L', 'Return %'],
          rows: [
            ...top.map((h) => [
              'Top Performer',
              h.symbol,
              h.currentValue !== null ? `${h.currency} ${h.currentValue.toFixed(2)}` : 'Unavailable',
              h.unrealizedPnl !== null ? `${h.currency} ${h.unrealizedPnl.toFixed(2)}` : 'Unavailable',
              h.unrealizedPnlPct !== null ? `${h.unrealizedPnlPct.toFixed(2)}%` : '—',
            ]),
            ...worst.map((h) => [
              'Lagging',
              h.symbol,
              h.currentValue !== null ? `${h.currency} ${h.currentValue.toFixed(2)}` : 'Unavailable',
              h.unrealizedPnl !== null ? `${h.currency} ${h.unrealizedPnl.toFixed(2)}` : 'Unavailable',
              h.unrealizedPnlPct !== null ? `${h.unrealizedPnlPct.toFixed(2)}%` : '—',
            ]),
          ],
        });

        output = { topPerformers: top, worstPerformers: worst };
        break;
      }

      case 'generate_investment_report': {
        const analytics = await getPortfolioAnalytics(params.companyId, 'yearly');
        const symbols = analytics.summary.holdings.map((h) => h.symbol);
        const news = await listFinancialNews({ portfolioOnly: true, symbols, limit: 5 });

        params.structured.tables.push({
          title: 'Executive Portfolio Holdings Report',
          columns: ['Stock', 'Qty', 'Avg Cost', 'Market Price', 'Value (Base)', 'Unrealized P&L %'],
          rows: analytics.summary.holdings.map((h) => [
            h.symbol,
            h.quantity,
            `${h.currency} ${h.averagePurchasePrice.toFixed(2)}`,
            h.currentPrice !== null ? `${h.currency} ${h.currentPrice.toFixed(2)}` : 'Unavailable',
            `${analytics.summary.baseCurrency} ${(h.currentValueBase ?? h.investedValueBase).toFixed(2)}`,
            h.unrealizedPnlPct !== null ? `${h.unrealizedPnlPct.toFixed(2)}%` : '—',
          ]),
        });

        for (const a of news) {
          params.structured.sources.push({
            title: a.title,
            url: a.sourceUrl,
            sourceName: a.sourceName,
          });
        }

        output = {
          generatedAt: new Date().toISOString(),
          summary: analytics.summary,
          periodPnl: analytics.periodPnl,
          portfolioNews: news.map((n) => ({
            title: n.title,
            sourceName: n.sourceName,
            sourceUrl: n.sourceUrl,
            publishedAt: n.publishedAt.toISOString(),
          })),
        };
        break;
      }

      default:
        throw new Error(`Unauthorized or unknown tool requested: ${params.toolName}`);
    }

    await db.insert(agentExecutionLogs).values({
      sessionId: params.sessionId,
      companyId: params.companyId,
      userId: params.userId,
      coordinatorIntent: params.intent.slice(0, 200),
      routedAgent,
      toolName: params.toolName,
      toolArgs: params.args,
      status: 'SUCCESS',
      latencyMs: Date.now() - started,
      errorMessage: '',
    });

    await logAuditEvent({
      companyId: params.companyId,
      userId: params.userId,
      action: 'AI_TOOL_CALL',
      entityType: 'agent_tool',
      entityId: params.toolName,
      details: { routedAgent, args: params.args },
    });

    return output;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Tool execution error';
    await db.insert(agentExecutionLogs).values({
      sessionId: params.sessionId,
      companyId: params.companyId,
      userId: params.userId,
      coordinatorIntent: params.intent.slice(0, 200),
      routedAgent,
      toolName: params.toolName,
      toolArgs: params.args,
      status: 'ERROR',
      latencyMs: Date.now() - started,
      errorMessage: message,
    });
    return { error: message };
  }
}

export async function runAgenticConversation(params: {
  companyId: number;
  userId: number;
  sessionId?: number;
  message: string;
  onStatus?: (status: string) => void;
  onDelta?: (text: string) => void;
}) {
  const injectionReason = detectPromptInjectionOrWriteAttempt(params.message);

  // Create or load session
  let sessionId = params.sessionId;
  let previousInteractionId: string | null = null;

  if (sessionId) {
    const existing = await db
      .select()
      .from(chatSessions)
      .where(and(eq(chatSessions.id, sessionId), eq(chatSessions.companyId, params.companyId)))
      .limit(1);
    if (existing.length === 0) throw new Error('Chat session not found.');
    previousInteractionId = existing[0].lastInteractionId;
  } else {
    const [created] = await db
      .insert(chatSessions)
      .values({
        companyId: params.companyId,
        userId: params.userId,
        title: params.message.trim().slice(0, 60) || 'Portfolio Intelligence',
      })
      .returning();
    sessionId = created.id;
  }

  await db.insert(chatMessages).values({
    sessionId,
    role: 'user',
    content: params.message,
    structuredData: null,
  });

  if (injectionReason) {
    await db.insert(agentExecutionLogs).values({
      sessionId,
      companyId: params.companyId,
      userId: params.userId,
      coordinatorIntent: params.message.slice(0, 200),
      routedAgent: 'CoordinatorAgent',
      toolName: 'security_guard',
      toolArgs: {},
      status: 'BLOCKED',
      latencyMs: 0,
      errorMessage: injectionReason,
    });

    const structured: StructuredAssistantPayload = {
      agentsUsed: ['CoordinatorAgent'],
      toolsExecuted: [],
      tables: [],
      charts: [],
      sources: [],
    };
    await db.insert(chatMessages).values({
      sessionId,
      role: 'assistant',
      content: injectionReason,
      structuredData: structured,
    });
    params.onDelta?.(injectionReason);
    return { sessionId, content: injectionReason, structuredData: structured };
  }

  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('Gemini API key is not configured on the server.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const systemInstruction = `You are the Coordinator Agent for EquiPulse Treasury, an enterprise corporate equity investment & portfolio intelligence platform.
You orchestrate four specialist read-only agents via backend tools:
1. Portfolio Agent (get_portfolio_summary, get_stock_details)
2. Financial News Agent (get_financial_news)
3. Market Analysis Agent (get_stock_price)
4. Performance Agent (get_daily_profit_loss, get_monthly_performance, get_yearly_performance, get_top_performing_stocks, generate_investment_report)

STRICT RULES:
- ALWAYS call the appropriate backend tools to retrieve real data before answering any question about investments, P&L, stock prices, performance, or news.
- NEVER invent, estimate, or hallucinate any stock price, quantity, P&L figure, or news headline.
- If a market price is marked UNAVAILABLE, state that clearly and never fabricate a number.
- State the data timestamp / freshness and currency (e.g. INR ₹ or USD $) clearly.
- Preserve original news source names and links when summarizing financial news.
- Operate strictly read-only; refuse any request to execute trades or alter database records.
- Present clear, concise executive financial prose with clean bullet points.`;

  const structured: StructuredAssistantPayload = {
    agentsUsed: ['CoordinatorAgent'],
    toolsExecuted: [],
    tables: [],
    charts: [],
    sources: [],
  };

  params.onStatus?.('Coordinator Agent analyzing intent...');

  let interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: params.message,
    system_instruction: systemInstruction,
    tools: READ_ONLY_TOOLS,
    ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}),
  });

  // Up to 4 multi-agent tool execution hops
  for (let hop = 0; hop < 4; hop += 1) {
    const functionCalls = (interaction.steps ?? []).filter(
      (step): step is Extract<typeof step, { type: 'function_call' }> =>
        step.type === 'function_call',
    );
    if (functionCalls.length === 0) break;

    const resultSteps = await Promise.all(
      functionCalls.map(async (call) => {
        const agentName = TOOL_AGENT_MAP[call.name] ?? 'CoordinatorAgent';
        params.onStatus?.(`${agentName} executing ${call.name}...`);
        const args =
          call.arguments && typeof call.arguments === 'object'
            ? (call.arguments as Record<string, unknown>)
            : {};
        const output = await executeReadOnlyTool({
          toolName: call.name,
          args,
          companyId: params.companyId,
          userId: params.userId,
          sessionId,
          intent: params.message,
          structured,
        });
        return {
          type: 'function_result' as const,
          call_id: call.id,
          name: call.name,
          result: JSON.stringify(output),
        };
      }),
    );

    params.onStatus?.('Coordinator Agent synthesizing verified results...');

    // Final turn or next tool hop
    interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      previous_interaction_id: interaction.id,
      input: resultSteps,
      system_instruction: systemInstruction,
      tools: READ_ONLY_TOOLS,
    });
  }

  const finalText =
    interaction.output_text?.trim() ||
    'I retrieved the requested portfolio context, but could not formulate a text summary. Please try rephrasing your question.';

  // Deduplicate news sources
  const uniqueSources = new Map<string, { title: string; url: string; sourceName: string }>();
  for (const s of structured.sources) {
    if (!uniqueSources.has(s.url)) uniqueSources.set(s.url, s);
  }
  structured.sources = Array.from(uniqueSources.values());

  // Stream text chunks smoothly to client callback if requested
  if (params.onDelta) {
    const words = finalText.split(/(\s+)/);
    for (let i = 0; i < words.length; i += 4) {
      params.onDelta(words.slice(i, i + 4).join(''));
    }
  }

  await db.insert(chatMessages).values({
    sessionId,
    role: 'assistant',
    content: finalText,
    structuredData: structured,
  });

  await db
    .update(chatSessions)
    .set({
      lastInteractionId: interaction.id,
      updatedAt: new Date(),
    })
    .where(eq(chatSessions.id, sessionId));

  return {
    sessionId,
    content: finalText,
    structuredData: structured,
  };
}

export async function listChatSessionsForUser(companyId: number, userId: number) {
  return db
    .select()
    .from(chatSessions)
    .where(and(eq(chatSessions.companyId, companyId), eq(chatSessions.userId, userId)))
    .orderBy(desc(chatSessions.updatedAt))
    .limit(30);
}

export async function getChatMessagesForSession(
  companyId: number,
  userId: number,
  sessionId: number,
) {
  const session = await db
    .select()
    .from(chatSessions)
    .where(
      and(
        eq(chatSessions.id, sessionId),
        eq(chatSessions.companyId, companyId),
        eq(chatSessions.userId, userId),
      ),
    )
    .limit(1);

  if (session.length === 0) throw new Error('Chat session not found.');

  const messages = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
    .orderBy(asc(chatMessages.createdAt));

  return { session: session[0], messages };
}

export async function getAgentExecutionLogsForCompany(companyId: number, limit = 30) {
  return db
    .select()
    .from(agentExecutionLogs)
    .where(eq(agentExecutionLogs.companyId, companyId))
    .orderBy(desc(agentExecutionLogs.createdAt))
    .limit(limit);
}
