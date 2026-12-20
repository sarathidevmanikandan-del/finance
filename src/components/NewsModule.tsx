import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw, Search, Sparkles } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { FinancialNewsArticle } from '../types/platform.ts';
import { formatTimestamp } from '../utils/formatters.ts';

const CATEGORIES = [
  'All',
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

export function NewsModule() {
  const [articles, setArticles] = useState<FinancialNewsArticle[]>([]);
  const [category, setCategory] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [portfolioOnly, setPortfolioOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [summarizingId, setSummarizingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadNews = async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        category,
        search,
        portfolioOnly: String(portfolioOnly),
        refresh: String(forceRefresh),
      });
      const res = await authFetch(`/api/news?${qs.toString()}`);
      const data = (await res.json()) as { articles?: FinancialNewsArticle[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to load financial news.');
      setArticles(data.articles ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load news.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadNews(false);
  }, [category, portfolioOnly]);

  const handleSummarize = async (id: number) => {
    setSummarizingId(id);
    setError(null);
    try {
      const res = await authFetch(`/api/news/${id}/summarize`, { method: 'POST' });
      const data = (await res.json()) as { article?: FinancialNewsArticle; error?: string };
      if (!res.ok) throw new Error(data.error || 'Unable to generate summary.');
      if (data.article) {
        setArticles((prev) => prev.map((a) => (a.id === id ? data.article! : a)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI summary failed.');
    } finally {
      setSummarizingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Search & Portfolio Filter Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadNews(false);
          }}
          className="relative w-full sm:w-80"
        >
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search headlines, source, or symbol..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
          />
        </form>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setPortfolioOnly((v) => !v)}
            className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
              portfolioOnly
                ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {portfolioOnly ? 'Portfolio-Related: On' : 'Portfolio-Related Only'}
          </button>

          <button
            type="button"
            onClick={() => loadNews(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Feed</span>
          </button>
        </div>
      </div>

      {/* Category Filter Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              category === cat
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:text-slate-900'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* News Grid */}
      {loading && articles.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-44 rounded-xl border border-slate-200 bg-white p-5 animate-pulse" />
          ))}
        </div>
      ) : articles.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white py-12 text-center space-y-2">
          <p className="text-sm font-medium text-slate-700">
            No financial news matched the active filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setCategory('All');
              setPortfolioOnly(false);
              setSearch('');
            }}
            className="text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
          >
            Reset News Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {articles.map((article) => (
            <article
              key={article.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 space-y-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="truncate">
                    {article.category} · {article.sourceName}
                    {article.relatedSymbol ? ` · ${article.relatedSymbol}` : ''}
                  </span>
                  <span className="font-mono-num shrink-0 text-slate-400">
                    {formatTimestamp(article.publishedAt)}
                  </span>
                </div>

                <h3 className="font-display text-base font-semibold text-slate-900 leading-snug">
                  <a
                    href={article.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-indigo-600 transition-colors"
                  >
                    {article.title}
                  </a>
                </h3>

                <p className="text-xs text-slate-600 leading-relaxed line-clamp-3">
                  {article.summary}
                </p>

                {article.aiSummary && (
                  <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 p-3 text-xs text-slate-700 leading-relaxed">
                    <div className="mb-1 font-semibold text-indigo-700">AI Brief</div>
                    {article.aiSummary}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 pt-3">
                <a
                  href={article.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
                >
                  <span>Read Original Source</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>

                {!article.aiSummary && (
                  <button
                    type="button"
                    onClick={() => handleSummarize(article.id)}
                    disabled={summarizingId === article.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                    <span>{summarizingId === article.id ? 'Summarizing...' : 'AI Summary'}</span>
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
