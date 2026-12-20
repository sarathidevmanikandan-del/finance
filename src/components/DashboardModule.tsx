import { ArrowDownRight, ArrowUpRight, ExternalLink, RefreshCw } from 'lucide-react';
import type { FinancialNewsArticle, PortfolioAnalytics } from '../types/platform.ts';
import {
  formatCurrency,
  formatDateShort,
  formatSignedCurrency,
  formatSignedPct,
  formatTimestamp,
} from '../utils/formatters.ts';
import { DistributionChart, GrowthLineChart } from './Charts.tsx';

type Timeframe = 'daily' | 'weekly' | 'monthly' | 'yearly';

export function DashboardModule({
  analytics,
  latestNews,
  timeframe,
  loading,
  onTimeframeChange,
  onRefresh,
  onNavigate,
  onInspectStock,
}: {
  analytics: PortfolioAnalytics | null;
  latestNews: FinancialNewsArticle[];
  timeframe: Timeframe;
  loading: boolean;
  onTimeframeChange: (tf: Timeframe) => void;
  onRefresh: () => void;
  onNavigate: (tab: 'dashboard' | 'investments' | 'news' | 'analytics' | 'assistant') => void;
  onInspectStock: (symbol: string) => void;
}) {
  if (loading && !analytics) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl border border-slate-200 bg-white p-4 animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-8 h-80 rounded-xl border border-slate-200 bg-white animate-pulse" />
          <div className="lg:col-span-4 h-80 rounded-xl border border-slate-200 bg-white animate-pulse" />
        </div>
      </div>
    );
  }

  if (!analytics) return null;

  const { summary, growthSeries } = analytics;
  const baseCcy = summary.baseCurrency;
  const overallPositive = summary.unrealizedPnlBase >= 0;

  return (
    <div className="space-y-6">
      {/* Toolbar: Timeframe & Market Freshness */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => onTimeframeChange(tf)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                timeframe === tf
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500">
          <span>
            Quotes updated {formatTimestamp(summary.lastPriceTimestamp)}
          </span>
          {summary.unavailableCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-amber-700">
                {summary.unavailableCount} symbol(s) awaiting market feed
              </span>
            </>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Quotes</span>
          </button>
        </div>
      </div>

      {/* 6 KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Total Invested</div>
          <div className="font-mono-num mt-1.5 text-xl font-bold text-slate-900">
            {formatCurrency(summary.totalInvestedBase, baseCcy)}
          </div>
          <div className="mt-1 text-xs text-slate-400">Remaining cost basis</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Current Portfolio Value</div>
          <div className="font-mono-num mt-1.5 text-xl font-bold text-slate-900">
            {formatCurrency(summary.currentPortfolioValueBase, baseCcy)}
          </div>
          <div className="mt-1 text-xs text-slate-400">FX USD/INR {summary.fxUsdInr.toFixed(2)}</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Today&apos;s Profit</div>
          <div className="font-mono-num mt-1.5 text-xl font-bold text-emerald-600 flex items-center gap-1">
            <ArrowUpRight className="h-4 w-4 shrink-0" />
            <span>{formatCurrency(summary.todayProfitBase, baseCcy)}</span>
          </div>
          <div className="mt-1 text-xs text-slate-400">Gaining positions today</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Today&apos;s Loss</div>
          <div className="font-mono-num mt-1.5 text-xl font-bold text-red-600 flex items-center gap-1">
            <ArrowDownRight className="h-4 w-4 shrink-0" />
            <span>{formatCurrency(summary.todayLossBase, baseCcy)}</span>
          </div>
          <div className="mt-1 text-xs text-slate-400">Declining positions today</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Overall Profit / Loss</div>
          <div
            className={`font-mono-num mt-1.5 text-xl font-bold ${
              overallPositive ? 'text-emerald-600' : 'text-red-600'
            }`}
          >
            {formatSignedCurrency(summary.unrealizedPnlBase, baseCcy)}
          </div>
          <div
            className={`font-mono-num mt-1 text-xs font-medium ${
              overallPositive ? 'text-emerald-700' : 'text-red-600'
            }`}
          >
            Growth {formatSignedPct(summary.overallGrowthPct)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Stocks Invested</div>
          <div className="font-mono-num mt-1.5 text-xl font-bold text-slate-900">
            {summary.holdingsCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary.profitableCount} gains · {summary.lossMakingCount} losses
          </div>
        </div>
      </div>

      {/* Primary Charts Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="lg:col-span-8 rounded-xl border border-slate-200 bg-white p-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Portfolio Growth ({timeframe})
              </h2>
              <p className="text-xs text-slate-500">
                Historical portfolio valuation against invested cost basis
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              Deep Analytics →
            </button>
          </div>
          <GrowthLineChart data={growthSeries} currency={baseCcy} />
        </section>

        <section className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-6">
          <div className="mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Investment Distribution
            </h2>
            <p className="text-xs text-slate-500">
              Capital allocation across active sectors
            </p>
          </div>
          <DistributionChart
            currency={baseCcy}
            items={summary.sectorDistribution.map((s) => ({
              label: s.sector,
              value: s.currentValueBase,
              sharePct: s.sharePct,
            }))}
          />
        </section>
      </div>

      {/* Top & Worst Performing Stocks */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Top-Performing Stocks
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('investments')}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              View Ledger →
            </button>
          </div>
          {summary.topPerformers.length === 0 ? (
            <p className="text-sm text-slate-500 py-6">No priced holdings available yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2.5 font-medium">Stock</th>
                    <th className="pb-2.5 font-medium text-right">Market Price</th>
                    <th className="pb-2.5 font-medium text-right">Unrealized P&amp;L</th>
                    <th className="pb-2.5 font-medium text-right">Return</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.topPerformers.map((h) => {
                    const pos = (h.unrealizedPnlPct ?? 0) >= 0;
                    return (
                      <tr
                        key={h.symbol}
                        onClick={() => onInspectStock(h.symbol)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5">
                          <div className="font-mono-num font-semibold text-slate-900">{h.symbol}</div>
                          <div className="text-slate-500 truncate max-w-[180px]">{h.name}</div>
                        </td>
                        <td className="py-2.5 text-right font-mono-num text-slate-800">
                          {formatCurrency(h.currentPrice, h.currency)}
                        </td>
                        <td
                          className={`py-2.5 text-right font-mono-num font-medium ${
                            pos ? 'text-emerald-600' : 'text-red-600'
                          }`}
                        >
                          {formatSignedCurrency(h.unrealizedPnl, h.currency)}
                        </td>
                        <td
                          className={`py-2.5 text-right font-mono-num font-semibold ${
                            pos ? 'text-emerald-600' : 'text-red-600'
                          }`}
                        >
                          {formatSignedPct(h.unrealizedPnlPct)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Lagging / Worst-Performing Stocks
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('investments')}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              Manage Positions →
            </button>
          </div>
          {summary.worstPerformers.length === 0 ? (
            <p className="text-sm text-slate-500 py-6">No priced holdings available yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2.5 font-medium">Stock</th>
                    <th className="pb-2.5 font-medium text-right">Market Price</th>
                    <th className="pb-2.5 font-medium text-right">Unrealized P&amp;L</th>
                    <th className="pb-2.5 font-medium text-right">Return</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.worstPerformers.map((h) => {
                    const pos = (h.unrealizedPnlPct ?? 0) >= 0;
                    return (
                      <tr
                        key={h.symbol}
                        onClick={() => onInspectStock(h.symbol)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5">
                          <div className="font-mono-num font-semibold text-slate-900">{h.symbol}</div>
                          <div className="text-slate-500 truncate max-w-[180px]">{h.name}</div>
                        </td>
                        <td className="py-2.5 text-right font-mono-num text-slate-800">
                          {formatCurrency(h.currentPrice, h.currency)}
                        </td>
                        <td
                          className={`py-2.5 text-right font-mono-num font-medium ${
                            pos ? 'text-emerald-600' : 'text-red-600'
                          }`}
                        >
                          {formatSignedCurrency(h.unrealizedPnl, h.currency)}
                        </td>
                        <td
                          className={`py-2.5 text-right font-mono-num font-semibold ${
                            pos ? 'text-emerald-600' : 'text-red-600'
                          }`}
                        >
                          {formatSignedPct(h.unrealizedPnlPct)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Latest Financial News */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Latest Financial News
            </h2>
            <p className="text-xs text-slate-500">
              Verified market headlines with original source attribution
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('news')}
            className="text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
          >
            All Market News →
          </button>
        </div>

        {latestNews.length === 0 ? (
          <p className="text-sm text-slate-500 py-4">
            No financial news cached yet. Open Financial News to fetch the latest feeds.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {latestNews.map((article) => (
              <a
                key={article.id}
                href={article.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="group block rounded-lg border border-slate-200 p-4 hover:border-indigo-300 hover:bg-slate-50/60 transition-colors"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="truncate">
                    {article.category} · {article.sourceName}
                    {article.relatedSymbol ? ` · ${article.relatedSymbol}` : ''}
                  </span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-indigo-600" />
                </div>
                <div className="mt-1.5 text-sm font-semibold text-slate-900 group-hover:text-indigo-700 line-clamp-2">
                  {article.title}
                </div>
                <div className="mt-1.5 text-xs text-slate-400">
                  {formatDateShort(article.publishedAt)}
                </div>
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
