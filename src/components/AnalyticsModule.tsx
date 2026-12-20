import { useEffect, useState } from 'react';
import { authFetch } from '../lib/firebase.ts';
import type { PortfolioAnalytics } from '../types/platform.ts';
import {
  formatCurrency,
  formatSignedCurrency,
  formatSignedPct,
  formatTimestamp,
} from '../utils/formatters.ts';
import {
  DistributionChart,
  GrowthLineChart,
  PnlBarChart,
  StockComparisonBars,
} from './Charts.tsx';

interface AuditRow {
  id: number;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  createdAt: string;
  userEmail: string | null;
}

export function AnalyticsModule({
  analytics,
  onInspectStock,
}: {
  analytics: PortfolioAnalytics | null;
  onInspectStock: (symbol: string) => void;
}) {
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [showAudit, setShowAudit] = useState(false);

  useEffect(() => {
    if (!showAudit) return;
    authFetch('/api/audit-logs')
      .then((r) => r.json())
      .then((d: { logs?: AuditRow[] }) => setAuditLogs(d.logs ?? []))
      .catch(() => {});
  }, [showAudit]);

  if (!analytics) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Loading backend financial analytics...
      </div>
    );
  }

  const { summary, periodPnl, growthSeries, dailyBuckets, monthlyBuckets } = analytics;
  const baseCcy = summary.baseCurrency;

  const totalProfitHoldings = summary.holdings
    .filter((h) => (h.unrealizedPnlBase ?? 0) >= 0)
    .reduce((acc, h) => acc + (h.unrealizedPnlBase ?? 0), 0);
  const totalLossHoldings = summary.holdings
    .filter((h) => (h.unrealizedPnlBase ?? 0) < 0)
    .reduce((acc, h) => acc + Math.abs(h.unrealizedPnlBase ?? 0), 0);

  return (
    <div className="space-y-6">
      {/* Period P&L Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Daily P&amp;L</div>
          <div
            className={`font-mono-num mt-1.5 text-lg font-bold ${
              periodPnl.daily >= 0 ? 'text-emerald-600' : 'text-red-600'
            }`}
          >
            {formatSignedCurrency(periodPnl.daily, baseCcy)}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {formatSignedPct(summary.todayNetPnlPct)} today
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Weekly P&amp;L</div>
          <div
            className={`font-mono-num mt-1.5 text-lg font-bold ${
              periodPnl.weekly >= 0 ? 'text-emerald-600' : 'text-red-600'
            }`}
          >
            {formatSignedCurrency(periodPnl.weekly, baseCcy)}
          </div>
          <div className="mt-1 text-xs text-slate-400">Current week sessions</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Monthly P&amp;L</div>
          <div
            className={`font-mono-num mt-1.5 text-lg font-bold ${
              periodPnl.monthly >= 0 ? 'text-emerald-600' : 'text-red-600'
            }`}
          >
            {formatSignedCurrency(periodPnl.monthly, baseCcy)}
          </div>
          <div className="mt-1 text-xs text-slate-400">Current calendar month</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Yearly / Cumulative P&amp;L</div>
          <div
            className={`font-mono-num mt-1.5 text-lg font-bold ${
              periodPnl.yearly >= 0 ? 'text-emerald-600' : 'text-red-600'
            }`}
          >
            {formatSignedCurrency(periodPnl.yearly, baseCcy)}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Unrealized + Realized ({formatCurrency(summary.realizedPnlBase, baseCcy)})
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Overall Growth</div>
          <div
            className={`font-mono-num mt-1.5 text-lg font-bold ${
              summary.overallGrowthPct >= 0 ? 'text-emerald-600' : 'text-red-600'
            }`}
          >
            {formatSignedPct(summary.overallGrowthPct)}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            On {formatCurrency(summary.totalInvestedBase, baseCcy)}
          </div>
        </div>
      </div>

      {/* Charts Row 1: Growth + Daily P&L */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Portfolio Growth Line Chart
          </h2>
          <p className="mb-4 text-xs text-slate-500">
            Historical market value versus cumulative invested cost basis
          </p>
          <GrowthLineChart data={growthSeries} currency={baseCcy} />
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Daily P&amp;L Chart (Last 14 Sessions)
          </h2>
          <p className="mb-4 text-xs text-slate-500">
            Session-over-session valuation delta excluding capital inflows
          </p>
          <PnlBarChart
            currency={baseCcy}
            data={dailyBuckets.map((b) => ({ label: b.label, value: b.pnl }))}
          />
        </section>
      </div>

      {/* Charts Row 2: Monthly Performance + Profit vs Loss + Stock Comparison + Distribution */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Monthly Performance Chart
          </h2>
          <p className="mb-4 text-xs text-slate-500">
            Aggregated monthly P&amp;L across historical snapshots
          </p>
          <PnlBarChart
            currency={baseCcy}
            data={monthlyBuckets.map((m) => ({ label: m.label, value: m.pnl }))}
          />
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Stock Comparison Chart
          </h2>
          <p className="mb-4 text-xs text-slate-500">
            Cost basis versus current market valuation per holding ({baseCcy})
          </p>
          <StockComparisonBars
            currency={baseCcy}
            items={summary.holdings.map((h) => ({
              label: h.symbol,
              invested: h.investedValueBase,
              current: h.currentValueBase ?? h.investedValueBase,
            }))}
          />
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Investment Distribution Chart
          </h2>
          <p className="mb-4 text-xs text-slate-500">
            Sector weightings by current market value
          </p>
          <DistributionChart
            currency={baseCcy}
            items={summary.sectorDistribution.map((s) => ({
              label: s.sector,
              value: s.currentValueBase,
              sharePct: s.sharePct,
            }))}
          />
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Profit vs. Loss Attribution
          </h2>
          <p className="mb-4 text-xs text-slate-500">
            Gross unrealized gains versus gross unrealized drawdowns
          </p>
          <PnlBarChart
            currency={baseCcy}
            data={[
              { label: `Gainers (${summary.profitableCount})`, value: totalProfitHoldings },
              { label: `Losers (${summary.lossMakingCount})`, value: -totalLossHoldings },
              { label: 'Realized P&L', value: summary.realizedPnlBase },
              { label: 'Net Unrealized', value: summary.unrealizedPnlBase },
            ]}
          />
        </section>
      </div>

      {/* Stock-wise Performance Table */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Stock-Wise Performance Attribution
            </h2>
            <p className="text-xs text-slate-500">
              Backend-calculated contribution across all active holdings
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAudit((v) => !v)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            {showAudit ? 'Hide Audit Trail' : 'View Audit Trail'}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="pb-2.5 font-medium">Stock</th>
                <th className="pb-2.5 font-medium">Sector</th>
                <th className="pb-2.5 font-medium text-right">Portfolio Weight</th>
                <th className="pb-2.5 font-medium text-right">Invested ({baseCcy})</th>
                <th className="pb-2.5 font-medium text-right">Market Value ({baseCcy})</th>
                <th className="pb-2.5 font-medium text-right">Today P&amp;L</th>
                <th className="pb-2.5 font-medium text-right">Unrealized P&amp;L</th>
                <th className="pb-2.5 font-medium text-right">Return %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {summary.holdings.map((h) => {
                const pos = (h.unrealizedPnlBase ?? 0) >= 0;
                const dayPos = (h.todayPnlBase ?? 0) >= 0;
                return (
                  <tr
                    key={h.symbol}
                    onClick={() => onInspectStock(h.symbol)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-2.5 font-mono-num font-semibold text-slate-900">{h.symbol}</td>
                    <td className="py-2.5 text-slate-600">{h.sector}</td>
                    <td className="py-2.5 text-right font-mono-num text-slate-700">
                      {h.allocationPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 text-right font-mono-num text-slate-700">
                      {formatCurrency(h.investedValueBase, baseCcy)}
                    </td>
                    <td className="py-2.5 text-right font-mono-num font-medium text-slate-900">
                      {formatCurrency(h.currentValueBase, baseCcy)}
                    </td>
                    <td
                      className={`py-2.5 text-right font-mono-num ${
                        dayPos ? 'text-emerald-600' : 'text-red-600'
                      }`}
                    >
                      {formatSignedCurrency(h.todayPnlBase, baseCcy)}
                    </td>
                    <td
                      className={`py-2.5 text-right font-mono-num font-medium ${
                        pos ? 'text-emerald-600' : 'text-red-600'
                      }`}
                    >
                      {formatSignedCurrency(h.unrealizedPnlBase, baseCcy)}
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
      </section>

      {/* Optional Audit Trail Panel */}
      {showAudit && (
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-3">
            Company Audit &amp; Compliance Trail
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="pb-2 font-medium">Timestamp</th>
                  <th className="pb-2 font-medium">User</th>
                  <th className="pb-2 font-medium">Action</th>
                  <th className="pb-2 font-medium">Entity</th>
                  <th className="pb-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 font-mono-num text-slate-500">
                      {formatTimestamp(log.createdAt)}
                    </td>
                    <td className="py-2 text-slate-700">{log.userEmail || 'System'}</td>
                    <td className="py-2 font-mono-num font-medium text-slate-900">{log.action}</td>
                    <td className="py-2 text-slate-600">
                      {log.entityType} · {log.entityId}
                    </td>
                    <td className="py-2 font-mono-num text-slate-500 truncate max-w-[260px]">
                      {JSON.stringify(log.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
