import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. users
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  photoUrl: text('photo_url').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 2. companies
export const companies = pgTable('companies', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  baseCurrency: text('base_currency').notNull().default('INR'),
  ownerUserId: integer('owner_user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 3. user_roles
export const userRoles = pgTable(
  'user_roles',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('ADMIN'), // ADMIN | ANALYST | VIEWER
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('user_roles_company_user_idx').on(table.companyId, table.userId),
  ],
);

// 4. stocks
export const stocks = pgTable(
  'stocks',
  {
    id: serial('id').primaryKey(),
    symbol: text('symbol').notNull().unique(), // e.g. TCS.NS, RELIANCE.NS, AAPL
    name: text('name').notNull(),
    exchange: text('exchange').notNull().default('NSE'), // NSE | BSE | NASDAQ | NYSE
    sector: text('sector').notNull().default('Technology'),
    currency: text('currency').notNull().default('INR'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('stocks_exchange_idx').on(table.exchange)],
);

// 5. investments
export const investments = pgTable(
  'investments',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    stockId: integer('stock_id')
      .references(() => stocks.id, { onDelete: 'cascade' })
      .notNull(),
    quantity: doublePrecision('quantity').notNull().default(0),
    averagePurchasePrice: doublePrecision('average_purchase_price').notNull().default(0),
    remainingCostBasis: doublePrecision('remaining_cost_basis').notNull().default(0),
    realizedPnl: doublePrecision('realized_pnl').notNull().default(0),
    firstPurchaseDate: text('first_purchase_date').notNull(), // YYYY-MM-DD
    lastTransactionDate: text('last_transaction_date').notNull(), // YYYY-MM-DD
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('investments_company_stock_idx').on(table.companyId, table.stockId),
  ],
);

// 6. transactions
export const transactions = pgTable(
  'transactions',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    stockId: integer('stock_id')
      .references(() => stocks.id, { onDelete: 'cascade' })
      .notNull(),
    investmentId: integer('investment_id')
      .references(() => investments.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id),
    type: text('type').notNull(), // BUY | SELL
    quantity: doublePrecision('quantity').notNull(),
    price: doublePrecision('price').notNull(),
    fees: doublePrecision('fees').notNull().default(0),
    totalAmount: doublePrecision('total_amount').notNull(),
    realizedPnl: doublePrecision('realized_pnl').notNull().default(0),
    tradeDate: text('trade_date').notNull(), // YYYY-MM-DD
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('transactions_company_date_idx').on(table.companyId, table.tradeDate),
    index('transactions_stock_idx').on(table.stockId),
  ],
);

// 7. stock_prices
export const stockPrices = pgTable(
  'stock_prices',
  {
    id: serial('id').primaryKey(),
    stockId: integer('stock_id')
      .references(() => stocks.id, { onDelete: 'cascade' })
      .notNull(),
    price: doublePrecision('price').notNull(),
    previousClose: doublePrecision('previous_close').notNull(),
    dayChange: doublePrecision('day_change').notNull().default(0),
    dayChangePct: doublePrecision('day_change_pct').notNull().default(0),
    open: doublePrecision('open'),
    high: doublePrecision('high'),
    low: doublePrecision('low'),
    volume: doublePrecision('volume'),
    currency: text('currency').notNull().default('INR'),
    provider: text('provider').notNull().default('YAHOO_FINANCE'),
    dataStatus: text('data_status').notNull().default('LIVE'), // LIVE | DELAYED | CACHED
    priceTimestamp: timestamp('price_timestamp').notNull(),
    fetchedAt: timestamp('fetched_at').defaultNow().notNull(),
  },
  (table) => [
    index('stock_prices_stock_ts_idx').on(table.stockId, table.priceTimestamp),
  ],
);

// 8. portfolio_history
export const portfolioHistory = pgTable(
  'portfolio_history',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    snapshotDate: text('snapshot_date').notNull(), // YYYY-MM-DD
    investedAmount: doublePrecision('invested_amount').notNull(),
    marketValue: doublePrecision('market_value').notNull(),
    dailyPnl: doublePrecision('daily_pnl').notNull().default(0),
    dailyPnlPct: doublePrecision('daily_pnl_pct').notNull().default(0),
    totalPnl: doublePrecision('total_pnl').notNull().default(0),
    totalPnlPct: doublePrecision('total_pnl_pct').notNull().default(0),
    holdingsCount: integer('holdings_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('portfolio_history_company_date_idx').on(table.companyId, table.snapshotDate),
  ],
);

// 9. financial_news
export const financialNews = pgTable(
  'financial_news',
  {
    id: serial('id').primaryKey(),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    aiSummary: text('ai_summary').notNull().default(''),
    category: text('category').notNull().default('Indian Stock Market'),
    sourceName: text('source_name').notNull(),
    sourceUrl: text('source_url').notNull().unique(),
    relatedSymbol: text('related_symbol').notNull().default(''),
    publishedAt: timestamp('published_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('financial_news_category_pub_idx').on(table.category, table.publishedAt),
    index('financial_news_symbol_idx').on(table.relatedSymbol),
  ],
);

// 10. watchlists
export const watchlists = pgTable(
  'watchlists',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    stockId: integer('stock_id')
      .references(() => stocks.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('watchlists_company_stock_idx').on(table.companyId, table.stockId),
  ],
);

// 11. chat_sessions
export const chatSessions = pgTable(
  'chat_sessions',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull().default('New Portfolio Analysis'),
    lastInteractionId: text('last_interaction_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('chat_sessions_company_user_idx').on(table.companyId, table.userId)],
);

// 12. chat_messages
export const chatMessages = pgTable(
  'chat_messages',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .references(() => chatSessions.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull(), // user | assistant
    content: text('content').notNull(),
    structuredData: jsonb('structured_data').$type<{
      agentsUsed?: string[];
      toolsExecuted?: string[];
      tables?: Array<{ title: string; columns: string[]; rows: Array<Array<string | number>> }>;
      charts?: Array<{
        title: string;
        type: 'bar' | 'line';
        data: Array<{ label: string; value: number; secondary?: number }>;
      }>;
      sources?: Array<{ title: string; url: string; sourceName: string }>;
    } | null>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('chat_messages_session_idx').on(table.sessionId, table.createdAt)],
);

// 13. agent_execution_logs
export const agentExecutionLogs = pgTable(
  'agent_execution_logs',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id').references(() => chatSessions.id, { onDelete: 'set null' }),
    companyId: integer('company_id')
      .references(() => companies.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id),
    coordinatorIntent: text('coordinator_intent').notNull(),
    routedAgent: text('routed_agent').notNull(),
    toolName: text('tool_name').notNull(),
    toolArgs: jsonb('tool_args').$type<Record<string, unknown>>().notNull().default({}),
    status: text('status').notNull().default('SUCCESS'), // SUCCESS | BLOCKED | ERROR
    latencyMs: integer('latency_ms').notNull().default(0),
    errorMessage: text('error_message').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('agent_logs_company_created_idx').on(table.companyId, table.createdAt)],
);

// 14. audit_logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    companyId: integer('company_id').references(() => companies.id, { onDelete: 'set null' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull().default(''),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text('ip_address').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('audit_logs_company_created_idx').on(table.companyId, table.createdAt)],
);

// Drizzle Relations
export const usersRelations = relations(users, ({ many }) => ({
  roles: many(userRoles),
  transactions: many(transactions),
  chatSessions: many(chatSessions),
}));

export const companiesRelations = relations(companies, ({ many }) => ({
  roles: many(userRoles),
  investments: many(investments),
  transactions: many(transactions),
  portfolioHistory: many(portfolioHistory),
  watchlists: many(watchlists),
}));

export const stocksRelations = relations(stocks, ({ many }) => ({
  investments: many(investments),
  prices: many(stockPrices),
  transactions: many(transactions),
}));

export const investmentsRelations = relations(investments, ({ one, many }) => ({
  company: one(companies, { fields: [investments.companyId], references: [companies.id] }),
  stock: one(stocks, { fields: [investments.stockId], references: [stocks.id] }),
  transactions: many(transactions),
}));

export const chatSessionsRelations = relations(chatSessions, ({ one, many }) => ({
  company: one(companies, { fields: [chatSessions.companyId], references: [companies.id] }),
  user: one(users, { fields: [chatSessions.userId], references: [users.id] }),
  messages: many(chatMessages),
}));

export const chatMessagesRelations = relations(chatMessages, ({ one }) => ({
  session: one(chatSessions, { fields: [chatMessages.sessionId], references: [chatSessions.id] }),
}));
