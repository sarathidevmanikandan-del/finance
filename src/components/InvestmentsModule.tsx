import { useEffect, useState } from 'react';
import {
  Bookmark,
  Download,
  Edit3,
  Eye,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type {
  CompanyRole,
  HoldingMetric,
  PortfolioSummary,
  TransactionRecord,
  WatchlistEntry,
} from '../types/platform.ts';
import {
  formatCurrency,
  formatDateShort,
  formatSignedCurrency,
  formatSignedPct,
  formatTimestamp,
} from '../utils/formatters.ts';
import { GrowthLineChart } from './Charts.tsx';

interface SearchCandidate {
  symbol: string;
  name: string;
  exchange: string;
  currency: string;
  sector: string;
}

export function InvestmentsModule({
  summary,
  transactions,
  watchlist,
  role,
  selectedSymbolToInspect,
  onClearInspectSymbol,
  onReload,
}: {
  summary: PortfolioSummary | null;
  transactions: TransactionRecord[];
  watchlist: WatchlistEntry[];
  role: CompanyRole;
  selectedSymbolToInspect: string | null;
  onClearInspectSymbol: () => void;
  onReload: () => Promise<void>;
}) {
  const [subTab, setSubTab] = useState<'holdings' | 'transactions' | 'watchlist'>('holdings');
  const [searchQuery, setSearchQuery] = useState('');
  const [pnlFilter, setPnlFilter] = useState<'all' | 'profitable' | 'loss'>('all');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // Add Transaction Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [txType, setTxType] = useState<'BUY' | 'SELL'>('BUY');
  const [txSymbol, setTxSymbol] = useState('');
  const [txName, setTxName] = useState('');
  const [txExchange, setTxExchange] = useState('NSE');
  const [txSector, setTxSector] = useState('Information Technology');
  const [txCurrency, setTxCurrency] = useState('INR');
  const [txQuantity, setTxQuantity] = useState('');
  const [txPrice, setTxPrice] = useState('');
  const [txFees, setTxFees] = useState('0');
  const [txDate, setTxDate] = useState(new Date().toISOString().slice(0, 10));
  const [txNotes, setTxNotes] = useState('');
  const [stockSuggestions, setStockSuggestions] = useState<SearchCandidate[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Edit Holding Modal
  const [editingHolding, setEditingHolding] = useState<HoldingMetric | null>(null);
  const [editQty, setEditQty] = useState('');
  const [editAvgPrice, setEditAvgPrice] = useState('');
  const [editDate, setEditDate] = useState('');

  // Delete Confirmation Modal
  const [deletingSymbol, setDeletingSymbol] = useState<string | null>(null);

  // CSV Import Modal
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [csvText, setCsvText] = useState(
    'symbol,name,exchange,type,quantity,price,tradeDate,fees,notes\nTATAMOTORS.NS,Tata Motors Ltd.,NSE,BUY,20,890.50,2025-11-10,0,Auto allocation',
  );
  const [csvImporting, setCsvImporting] = useState(false);

  // Inspect Stock Drawer
  const [inspectData, setInspectData] = useState<{
    symbol: string;
    transactions: TransactionRecord[];
    candles: Array<{ date: string; close: number }>;
    quote: { price: number; dayChange: number; dayChangePct: number; dataStatus: string; priceTimestamp: string } | null;
  } | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  const canEdit = role === 'ADMIN' || role === 'ANALYST';
  const canDelete = role === 'ADMIN';

  useEffect(() => {
    if (selectedSymbolToInspect) {
      openStockDrawer(selectedSymbolToInspect);
      onClearInspectSymbol();
    }
  }, [selectedSymbolToInspect]);

  const handleStockSearch = async (query: string) => {
    setTxSymbol(query);
    if (query.trim().length < 1) {
      setStockSuggestions([]);
      return;
    }
    try {
      const res = await authFetch(`/api/stocks/search?q=${encodeURIComponent(query)}`);
      if (res.ok) {
        const data = (await res.json()) as { results: SearchCandidate[] };
        setStockSuggestions(data.results.slice(0, 6));
      }
    } catch {
      // Ignore transient search error
    }
  };

  const selectCandidate = async (item: SearchCandidate) => {
    setTxSymbol(item.symbol);
    setTxName(item.name);
    setTxExchange(item.exchange);
    setTxSector(item.sector);
    setTxCurrency(item.currency);
    setStockSuggestions([]);

    try {
      const res = await authFetch(`/api/stocks/${encodeURIComponent(item.symbol)}/quote`);
      if (res.ok) {
        const data = (await res.json()) as { quote?: { price: number } };
        if (data.quote?.price && !txPrice) {
          setTxPrice(String(data.quote.price));
        }
      }
    } catch {
      // Optional auto-fill
    }
  };

  const handleRecordTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorBanner(null);
    setSuccessBanner(null);
    try {
      const res = await authFetch('/api/investments/transactions', {
        method: 'POST',
        body: JSON.stringify({
          symbol: txSymbol,
          name: txName,
          exchange: txExchange,
          sector: txSector,
          currency: txCurrency,
          type: txType,
          quantity: Number(txQuantity),
          price: Number(txPrice),
          fees: Number(txFees || 0),
          tradeDate: txDate,
          notes: txNotes,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to record transaction.');
      setShowAddModal(false);
      setTxSymbol('');
      setTxName('');
      setTxQuantity('');
      setTxPrice('');
      setTxNotes('');
      setSuccessBanner(`Recorded ${txType} transaction for ${txSymbol.toUpperCase()}.`);
      await onReload();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Transaction failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingHolding) return;
    setSubmitting(true);
    setErrorBanner(null);
    try {
      const res = await authFetch(`/api/investments/${encodeURIComponent(editingHolding.symbol)}`, {
        method: 'PUT',
        body: JSON.stringify({
          quantity: Number(editQty),
          averagePurchasePrice: Number(editAvgPrice),
          purchaseDate: editDate,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to update holding.');
      setEditingHolding(null);
      setSuccessBanner(`Updated holding for ${editingHolding.symbol}.`);
      await onReload();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deletingSymbol) return;
    setSubmitting(true);
    setErrorBanner(null);
    try {
      const res = await authFetch(`/api/investments/${encodeURIComponent(deletingSymbol)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Delete failed.');
      setSuccessBanner(`Deleted ${deletingSymbol} position.`);
      setDeletingSymbol(null);
      await onReload();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCsvImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setCsvImporting(true);
    setErrorBanner(null);
    try {
      const res = await authFetch('/api/investments/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText }),
      });
      const data = (await res.json()) as {
        imported?: number;
        errors?: Array<{ row: number; error: string }>;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'CSV import failed.');
      setShowCsvModal(false);
      setSuccessBanner(
        `Imported ${data.imported ?? 0} row(s).${
          data.errors && data.errors.length > 0 ? ` (${data.errors.length} skipped)` : ''
        }`,
      );
      await onReload();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'CSV import failed.');
    } finally {
      setCsvImporting(false);
    }
  };

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setCsvText(reader.result);
    };
    reader.readAsText(file);
  };

  const openStockDrawer = async (symbol: string) => {
    setInspectLoading(true);
    setInspectData({ symbol, transactions: [], candles: [], quote: null });
    try {
      const res = await authFetch(`/api/investments/${encodeURIComponent(symbol)}/details`);
      if (res.ok) {
        const data = (await res.json()) as {
          symbol: string;
          transactions: TransactionRecord[];
          candles: Array<{ date: string; close: number }>;
          quote: {
            price: number;
            dayChange: number;
            dayChangePct: number;
            dataStatus: string;
            priceTimestamp: string;
          } | null;
        };
        setInspectData(data);
      }
    } finally {
      setInspectLoading(false);
    }
  };

  const handleToggleWatchlist = async (symbol: string) => {
    try {
      await authFetch('/api/watchlist/toggle', {
        method: 'POST',
        body: JSON.stringify({ symbol }),
      });
      await onReload();
    } catch {
      setErrorBanner('Failed to update watchlist.');
    }
  };

  const downloadCsvExport = () => {
    if (!summary) return;
    const rows = [
      'symbol,name,exchange,quantity,averagePurchasePrice,currentPrice,remainingCostBasis,currentValue,unrealizedPnl,unrealizedPnlPct,firstPurchaseDate',
      ...summary.holdings.map((h) =>
        [
          h.symbol,
          `"${h.name.replace(/"/g, '""')}"`,
          h.exchange,
          h.quantity,
          h.averagePurchasePrice,
          h.currentPrice ?? '',
          h.remainingCostBasis,
          h.currentValue ?? '',
          h.unrealizedPnl ?? '',
          h.unrealizedPnlPct ?? '',
          h.firstPurchaseDate,
        ].join(','),
      ),
    ].join('\n');

    const blob = new Blob([rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'equipulse-holdings.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const holdings = summary?.holdings ?? [];
  const filteredHoldings = holdings.filter((h) => {
    if (pnlFilter === 'profitable' && (h.unrealizedPnl ?? 0) < 0) return false;
    if (pnlFilter === 'loss' && (h.unrealizedPnl ?? 0) >= 0) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        h.symbol.toLowerCase().includes(q) ||
        h.name.toLowerCase().includes(q) ||
        h.exchange.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const watchlistSymbols = new Set(watchlist.map((w) => w.symbol));

  return (
    <div className="space-y-6">
      {errorBanner && (
        <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner(null)} className="cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {successBanner && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
          <span>{successBanner}</span>
          <button type="button" onClick={() => setSuccessBanner(null)} className="cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Top Action & Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              { id: 'holdings', label: `Holdings (${holdings.length})` },
              { id: 'transactions', label: `Transactions (${transactions.length})` },
              { id: 'watchlist', label: `Watchlist (${watchlist.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={downloadCsvExport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>

          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setShowCsvModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Import CSV</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Investment</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Sub-view 1: Holdings Table */}
      {subTab === 'holdings' && (
        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search symbol, name, or exchange..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'all', label: 'All Holdings' },
                  { id: 'profitable', label: 'Profitable' },
                  { id: 'loss', label: 'Loss-Making' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setPnlFilter(f.id)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    pnlFilter === f.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {filteredHoldings.length === 0 ? (
            <div className="py-12 text-center space-y-3 px-4">
              <p className="text-sm font-medium text-slate-700">
                No matching investments found.
              </p>
              <p className="text-xs text-slate-500">
                Record a stock purchase manually or import a CSV ledger to begin tracking performance.
              </p>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setShowAddModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add First Investment</span>
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                    <th className="px-4 py-3 font-medium">Stock</th>
                    <th className="px-3 py-3 font-medium">Exchange</th>
                    <th className="px-3 py-3 font-medium text-right">Qty</th>
                    <th className="px-3 py-3 font-medium text-right">Avg Price</th>
                    <th className="px-3 py-3 font-medium text-right">Market Price</th>
                    <th className="px-3 py-3 font-medium text-right">Cost Basis</th>
                    <th className="px-3 py-3 font-medium text-right">Current Value</th>
                    <th className="px-3 py-3 font-medium text-right">Unrealized P&amp;L</th>
                    <th className="px-3 py-3 font-medium">Purchase Date</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredHoldings.map((h) => {
                    const pos = (h.unrealizedPnl ?? 0) >= 0;
                    const watched = watchlistSymbols.has(h.symbol);
                    return (
                      <tr key={h.symbol} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => openStockDrawer(h.symbol)}
                            className="text-left group cursor-pointer"
                          >
                            <div className="font-mono-num font-semibold text-slate-900 group-hover:text-indigo-600">
                              {h.symbol}
                            </div>
                            <div className="text-slate-500 truncate max-w-[170px]">{h.name}</div>
                          </button>
                        </td>
                        <td className="px-3 py-3 text-slate-600">{h.exchange}</td>
                        <td className="px-3 py-3 text-right font-mono-num text-slate-900">
                          {h.quantity}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-num text-slate-700">
                          {formatCurrency(h.averagePurchasePrice, h.currency)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-num">
                          <div className="text-slate-900">
                            {h.currentPrice !== null
                              ? formatCurrency(h.currentPrice, h.currency)
                              : 'Unavailable'}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {h.dataStatus}
                            {h.priceTimestamp ? ` · ${formatTimestamp(h.priceTimestamp)}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono-num text-slate-700">
                          {formatCurrency(h.investedValue, h.currency)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-num font-medium text-slate-900">
                          {formatCurrency(h.currentValue, h.currency)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-num">
                          <div
                            className={`font-semibold ${
                              h.unrealizedPnl === null
                                ? 'text-slate-400'
                                : pos
                                  ? 'text-emerald-600'
                                  : 'text-red-600'
                            }`}
                          >
                            {formatSignedCurrency(h.unrealizedPnl, h.currency)}
                          </div>
                          <div
                            className={`text-[11px] ${
                              h.unrealizedPnlPct === null
                                ? 'text-slate-400'
                                : pos
                                  ? 'text-emerald-700'
                                  : 'text-red-600'
                            }`}
                          >
                            {formatSignedPct(h.unrealizedPnlPct)}
                          </div>
                        </td>
                        <td className="px-3 py-3 font-mono-num text-slate-500">
                          {formatDateShort(h.firstPurchaseDate)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openStockDrawer(h.symbol)}
                              title="View performance & history"
                              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-indigo-600 cursor-pointer"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleWatchlist(h.symbol)}
                              title={watched ? 'Remove from watchlist' : 'Add to watchlist'}
                              className={`rounded p-1 hover:bg-slate-100 cursor-pointer ${
                                watched ? 'text-indigo-600' : 'text-slate-400 hover:text-slate-700'
                              }`}
                            >
                              <Bookmark className="h-3.5 w-3.5" />
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingHolding(h);
                                  setEditQty(String(h.quantity));
                                  setEditAvgPrice(String(h.averagePurchasePrice));
                                  setEditDate(h.firstPurchaseDate);
                                }}
                                title="Edit holding"
                                className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-indigo-600 cursor-pointer"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setDeletingSymbol(h.symbol)}
                                title="Delete holding (Admin)"
                                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Sub-view 2: Transactions Ledger */}
      {subTab === 'transactions' && (
        <section className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                <th className="px-4 py-3 font-medium">Trade Date</th>
                <th className="px-3 py-3 font-medium">Stock</th>
                <th className="px-3 py-3 font-medium">Side</th>
                <th className="px-3 py-3 font-medium text-right">Quantity</th>
                <th className="px-3 py-3 font-medium text-right">Execution Price</th>
                <th className="px-3 py-3 font-medium text-right">Fees</th>
                <th className="px-3 py-3 font-medium text-right">Total Amount</th>
                <th className="px-3 py-3 font-medium text-right">Realized P&amp;L</th>
                <th className="px-4 py-3 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transactions.map((tx) => (
                <tr key={tx.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono-num text-slate-600">
                    {formatDateShort(tx.tradeDate)}
                  </td>
                  <td className="px-3 py-3">
                    <span className="font-mono-num font-semibold text-slate-900">{tx.symbol}</span>
                    <span className="ml-1.5 text-slate-400">· {tx.exchange}</span>
                  </td>
                  <td
                    className={`px-3 py-3 font-semibold ${
                      tx.type === 'BUY' ? 'text-indigo-600' : 'text-amber-700'
                    }`}
                  >
                    {tx.type}
                  </td>
                  <td className="px-3 py-3 text-right font-mono-num text-slate-800">{tx.quantity}</td>
                  <td className="px-3 py-3 text-right font-mono-num text-slate-800">
                    {formatCurrency(tx.price, tx.currency)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono-num text-slate-500">
                    {formatCurrency(tx.fees, tx.currency)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono-num font-medium text-slate-900">
                    {formatCurrency(tx.totalAmount, tx.currency)}
                  </td>
                  <td
                    className={`px-3 py-3 text-right font-mono-num font-medium ${
                      tx.realizedPnl > 0
                        ? 'text-emerald-600'
                        : tx.realizedPnl < 0
                          ? 'text-red-600'
                          : 'text-slate-400'
                    }`}
                  >
                    {tx.type === 'SELL' ? formatSignedCurrency(tx.realizedPnl, tx.currency) : '—'}
                  </td>
                  <td className="px-4 py-3 text-slate-500 max-w-[200px] truncate">{tx.notes || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Sub-view 3: Watchlist */}
      {subTab === 'watchlist' && (
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          {watchlist.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500">
              No stocks bookmarked yet. Click the bookmark icon on any holding to track it here.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {watchlist.map((item) => (
                <div key={item.id} className="rounded-lg border border-slate-200 p-4 space-y-2">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-mono-num text-sm font-bold text-slate-900">
                        {item.symbol}
                      </div>
                      <div className="text-xs text-slate-500">
                        {item.name} · {item.exchange}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleWatchlist(item.symbol)}
                      className="text-xs text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                  <div className="flex items-baseline justify-between pt-2 border-t border-slate-100">
                    <span className="font-mono-num text-base font-bold text-slate-900">
                      {item.quote ? formatCurrency(item.quote.price, item.currency) : 'Unavailable'}
                    </span>
                    {item.quote && (
                      <span
                        className={`font-mono-num text-xs font-medium ${
                          item.quote.dayChange >= 0 ? 'text-emerald-600' : 'text-red-600'
                        }`}
                      >
                        {formatSignedPct(item.quote.dayChangePct)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Add Transaction Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                Record Investment Transaction
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleRecordTransaction} className="space-y-4">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(['BUY', 'SELL'] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => setTxType(side)}
                    className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      txType === side ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {side === 'BUY' ? 'Buy / Add Position' : 'Sell / Partial Exit'}
                  </button>
                ))}
              </div>

              <div className="relative">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Stock Symbol (e.g. TCS.NS, RELIANCE.NS, AAPL)
                </label>
                <input
                  type="text"
                  required
                  value={txSymbol}
                  onChange={(e) => handleStockSearch(e.target.value)}
                  placeholder="Type ticker or company name..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
                {stockSuggestions.length > 0 && (
                  <div className="absolute z-10 mt-1 w-full rounded-lg border border-slate-200 bg-white shadow-lg divide-y divide-slate-100 max-h-48 overflow-y-auto">
                    {stockSuggestions.map((s) => (
                      <button
                        key={s.symbol}
                        type="button"
                        onClick={() => selectCandidate(s)}
                        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-slate-50 cursor-pointer"
                      >
                        <div>
                          <span className="font-mono-num font-semibold text-slate-900">
                            {s.symbol}
                          </span>
                          <span className="ml-2 text-slate-600">{s.name}</span>
                        </div>
                        <span className="text-slate-400">
                          {s.exchange} · {s.currency}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Company Name</label>
                  <input
                    type="text"
                    value={txName}
                    onChange={(e) => setTxName(e.target.value)}
                    placeholder="Auto-filled if known"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Exchange</label>
                  <select
                    value={txExchange}
                    onChange={(e) => setTxExchange(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="NSE">NSE</option>
                    <option value="BSE">BSE</option>
                    <option value="NASDAQ">NASDAQ</option>
                    <option value="NYSE">NYSE</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Quantity</label>
                  <input
                    type="number"
                    step="any"
                    min="0.0001"
                    required
                    value={txQuantity}
                    onChange={(e) => setTxQuantity(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono-num text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Price ({txCurrency})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    value={txPrice}
                    onChange={(e) => setTxPrice(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono-num text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Trade Date</label>
                  <input
                    type="date"
                    required
                    value={txDate}
                    onChange={(e) => setTxDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono-num text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Brokerage / Fees</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={txFees}
                    onChange={(e) => setTxFees(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono-num text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                  <input
                    type="text"
                    value={txNotes}
                    onChange={(e) => setTxNotes(e.target.value)}
                    placeholder="Optional allocation note"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Saving...' : `Record ${txType}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Holding Modal */}
      {editingHolding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                Edit Holding · {editingHolding.symbol}
              </h3>
              <button
                type="button"
                onClick={() => setEditingHolding(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleEditSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Quantity</label>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  required
                  value={editQty}
                  onChange={(e) => setEditQty(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Average Purchase Price ({editingHolding.currency})
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  value={editAvgPrice}
                  onChange={(e) => setEditAvgPrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Purchase Date</label>
                <input
                  type="date"
                  required
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingHolding(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  {submitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Authorization Confirmation */}
      {deletingSymbol && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">
              Delete {deletingSymbol} Holding?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              This will remove the holding and its linked transaction ledger for your company and
              record an entry in the audit log.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingSymbol(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteConfirm}
                disabled={submitting}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
              >
                {submitting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      {showCsvModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                Import Investments via CSV
              </h3>
              <button
                type="button"
                onClick={() => setShowCsvModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Upload a CSV exported from Excel or paste rows using headers:{' '}
              <span className="font-mono-num text-slate-700">
                symbol,name,exchange,type,quantity,price,tradeDate,fees,notes
              </span>
            </p>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFileUpload}
              className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border file:border-slate-200 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium"
            />
            <form onSubmit={handleCsvImport} className="space-y-3">
              <textarea
                rows={6}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                className="w-full rounded-lg border border-slate-200 p-3 font-mono-num text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCsvModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={csvImporting}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  {csvImporting ? 'Importing...' : 'Validate & Import'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Individual Stock Performance & History Drawer */}
      {inspectData && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30">
          <div className="h-full w-full max-w-xl overflow-y-auto bg-white border-l border-slate-200 p-6 space-y-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {inspectData.symbol} · Stock Intelligence
                </h3>
                {inspectData.quote && (
                  <p className="font-mono-num text-xs text-slate-500 mt-0.5">
                    Market Price: {inspectData.quote.price} · {inspectData.quote.dataStatus} ·{' '}
                    {formatTimestamp(inspectData.quote.priceTimestamp)}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setInspectData(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {inspectLoading ? (
              <div className="py-12 text-center text-xs text-slate-500">
                Loading historical candles and ledger...
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-slate-200 p-4">
                  <div className="mb-2 text-xs font-semibold text-slate-800">
                    6-Month Closing Price Trajectory
                  </div>
                  <GrowthLineChart
                    height={190}
                    data={inspectData.candles.slice(-60).map((c) => ({
                      date: c.date,
                      marketValue: c.close,
                      investedAmount: c.close,
                    }))}
                    currency={
                      inspectData.symbol.endsWith('.NS') || inspectData.symbol.endsWith('.BO')
                        ? 'INR'
                        : 'USD'
                    }
                  />
                </div>

                <div>
                  <h4 className="font-display text-sm font-semibold text-slate-900 mb-3">
                    Transaction History ({inspectData.transactions.length})
                  </h4>
                  <div className="divide-y divide-slate-100 border-t border-slate-200">
                    {inspectData.transactions.map((t) => (
                      <div key={t.id} className="flex items-center justify-between py-2.5 text-xs">
                        <div>
                          <span
                            className={`font-semibold ${
                              t.type === 'BUY' ? 'text-indigo-600' : 'text-amber-700'
                            }`}
                          >
                            {t.type}
                          </span>
                          <span className="ml-2 font-mono-num text-slate-700">
                            {t.quantity} @ {formatCurrency(t.price, t.currency)}
                          </span>
                          <div className="text-slate-400 mt-0.5">{formatDateShort(t.tradeDate)}</div>
                        </div>
                        <div className="text-right font-mono-num">
                          <div className="font-medium text-slate-900">
                            {formatCurrency(t.totalAmount, t.currency)}
                          </div>
                          {t.type === 'SELL' && (
                            <div
                              className={
                                t.realizedPnl >= 0 ? 'text-emerald-600' : 'text-red-600'
                              }
                            >
                              Realized {formatSignedCurrency(t.realizedPnl, t.currency)}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
