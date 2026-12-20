import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  BarChart3,
  Bot,
  Briefcase,
  Building2,
  LayoutDashboard,
  LogOut,
  Menu,
  Newspaper,
  X,
} from 'lucide-react';
import { AnalyticsModule } from './components/AnalyticsModule.tsx';
import { AssistantModule } from './components/AssistantModule.tsx';
import { AuthGate } from './components/AuthGate.tsx';
import { DashboardModule } from './components/DashboardModule.tsx';
import { InvestmentsModule } from './components/InvestmentsModule.tsx';
import { NewsModule } from './components/NewsModule.tsx';
import { auth, authFetch, logOut } from './lib/firebase.ts';
import type {
  FinancialNewsArticle,
  PortfolioAnalytics,
  PortfolioSummary,
  TransactionRecord,
  UserProfile,
  WatchlistEntry,
} from './types/platform.ts';

type NavTab = 'dashboard' | 'investments' | 'news' | 'analytics' | 'assistant';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'investments', label: 'My Investments', icon: Briefcase },
  { id: 'news', label: 'Financial News', icon: Newspaper },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'assistant', label: 'AI Assistant', icon: Bot },
];

export default function App() {
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [timeframe, setTimeframe] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('monthly');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [analytics, setAnalytics] = useState<PortfolioAnalytics | null>(null);
  const [latestNews, setLatestNews] = useState<FinancialNewsArticle[]>([]);
  const [invSummary, setInvSummary] = useState<PortfolioSummary | null>(null);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [inspectSymbol, setInspectSymbol] = useState<string | null>(null);
  const [showCompanyModal, setShowCompanyModal] = useState(false);
  const [companyNameInput, setCompanyNameInput] = useState('');
  const [companyCurrencyInput, setCompanyCurrencyInput] = useState('INR');
  const [savingCompany, setSavingCompany] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFbUser(user);
      setAuthReady(true);
      if (!user) {
        setProfile(null);
        setAnalytics(null);
      }
    });
    return unsub;
  }, []);

  const loadDashboardAndInvestments = useCallback(
    async (tf: 'daily' | 'weekly' | 'monthly' | 'yearly' = timeframe) => {
      setLoadingData(true);
      setErrorBanner(null);
      try {
        const [dashRes, invRes] = await Promise.all([
          authFetch(`/api/dashboard?timeframe=${tf}`),
          authFetch('/api/investments'),
        ]);

        if (dashRes.ok) {
          const dashData = (await dashRes.json()) as {
            profile: UserProfile;
            analytics: PortfolioAnalytics;
            latestNews: FinancialNewsArticle[];
          };
          setProfile(dashData.profile);
          setAnalytics(dashData.analytics);
          setLatestNews(dashData.latestNews ?? []);
        } else {
          const err = (await dashRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error || 'Failed to load dashboard data.');
        }

        if (invRes.ok) {
          const invData = (await invRes.json()) as {
            summary: PortfolioSummary;
            transactions: TransactionRecord[];
            watchlist: WatchlistEntry[];
          };
          setInvSummary(invData.summary);
          setTransactions(invData.transactions ?? []);
          setWatchlist(invData.watchlist ?? []);
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to sync portfolio workspace.');
      } finally {
        setLoadingData(false);
      }
    },
    [timeframe],
  );

  useEffect(() => {
    if (!fbUser) return;
    let cancelled = false;
    (async () => {
      setLoadingData(true);
      try {
        const sessionRes = await authFetch('/api/auth/session', { method: 'POST' });
        if (!sessionRes.ok) {
          const err = (await sessionRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error || 'Failed to initialize session.');
        }
        const sessionData = (await sessionRes.json()) as { profile: UserProfile };
        if (!cancelled) {
          setProfile(sessionData.profile);
          setCompanyNameInput(sessionData.profile.companyName);
          setCompanyCurrencyInput(sessionData.profile.baseCurrency);
          await loadDashboardAndInvestments(timeframe);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorBanner(
            err instanceof Error ? err.message : 'Failed to connect to treasury backend.',
          );
          setLoadingData(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fbUser]);

  const handleTimeframeChange = async (tf: 'daily' | 'weekly' | 'monthly' | 'yearly') => {
    setTimeframe(tf);
    await loadDashboardAndInvestments(tf);
  };

  const handleInspectStock = (symbol: string) => {
    setInspectSymbol(symbol);
    setActiveTab('investments');
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCompany(true);
    try {
      const res = await authFetch('/api/company', {
        method: 'PATCH',
        body: JSON.stringify({
          name: companyNameInput,
          baseCurrency: companyCurrencyInput,
        }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Update failed.');
      }
      setShowCompanyModal(false);
      await loadDashboardAndInvestments(timeframe);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to update company profile.');
    } finally {
      setSavingCompany(false);
    }
  };

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-xs text-slate-500">
        Initializing workspace...
      </div>
    );
  }

  if (!fbUser) {
    return <AuthGate />;
  }

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab)!;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar (256px) */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col border-r border-slate-200 bg-white">
        <div className="flex h-16 items-center border-b border-slate-200 px-6">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            EquiPulse Treasury
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-4" aria-label="Primary Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-indigo-600' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 space-y-3">
          {profile && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="truncate text-xs font-semibold text-slate-900">
                  {profile.companyName}
                </span>
                {profile.role === 'ADMIN' && (
                  <button
                    type="button"
                    onClick={() => {
                      setCompanyNameInput(profile.companyName);
                      setCompanyCurrencyInput(profile.baseCurrency);
                      setShowCompanyModal(true);
                    }}
                    title="Company settings"
                    className="text-slate-400 hover:text-indigo-600 cursor-pointer"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {profile.email} · {profile.role}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => logOut()}
            className="flex w-full items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5 text-slate-400" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden bg-slate-900/40">
          <div className="flex w-64 flex-col bg-white h-full border-r border-slate-200 p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <span className="font-display text-base font-bold text-slate-900">
                EquiPulse Treasury
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                      active ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <button
              type="button"
              onClick={() => logOut()}
              className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean 3-Zone Top Bar */}
        <header className="flex h-16 items-center justify-between gap-8 border-b border-slate-200 bg-white px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="font-display text-base font-semibold text-slate-900 truncate">
              {currentNav.label}
            </h1>
          </div>

          <div className="hidden md:flex items-center gap-3 text-xs text-slate-500 whitespace-nowrap">
            <span>{profile?.companyName || 'Corporate Treasury'}</span>
            <span aria-hidden="true">·</span>
            <span>Base {profile?.baseCurrency || 'INR'}</span>
          </div>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('assistant')}
              className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Ask AI Analyst
            </button>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-6 pb-20 lg:pb-8 max-w-[1440px] w-full mx-auto">
          {errorBanner && (
            <div className="mb-6 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              <span>{errorBanner}</span>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {activeTab === 'dashboard' && (
            <DashboardModule
              analytics={analytics}
              latestNews={latestNews}
              timeframe={timeframe}
              loading={loadingData}
              onTimeframeChange={handleTimeframeChange}
              onRefresh={() => loadDashboardAndInvestments(timeframe)}
              onNavigate={setActiveTab}
              onInspectStock={handleInspectStock}
            />
          )}

          {activeTab === 'investments' && (
            <InvestmentsModule
              summary={invSummary}
              transactions={transactions}
              watchlist={watchlist}
              role={profile?.role ?? 'VIEWER'}
              selectedSymbolToInspect={inspectSymbol}
              onClearInspectSymbol={() => setInspectSymbol(null)}
              onReload={() => loadDashboardAndInvestments(timeframe)}
            />
          )}

          {activeTab === 'news' && <NewsModule />}

          {activeTab === 'analytics' && (
            <AnalyticsModule analytics={analytics} onInspectStock={handleInspectStock} />
          )}

          {activeTab === 'assistant' && (
            <AssistantModule baseCurrency={profile?.baseCurrency ?? 'INR'} />
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (Compact <= 15% height) */}
      <nav
        className="fixed bottom-0 inset-x-0 z-40 flex lg:hidden border-t border-slate-200 bg-white"
        aria-label="Mobile Bottom Navigation"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-1 flex-col items-center justify-center py-2 text-[10px] font-medium ${
                active ? 'text-indigo-600' : 'text-slate-500'
              }`}
            >
              <Icon className="h-4 w-4 mb-0.5" />
              <span className="truncate max-w-[64px]">{item.label.replace('My ', '')}</span>
            </button>
          );
        })}
      </nav>

      {/* Company Settings Modal (Admin only) */}
      {showCompanyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                Company Workspace Settings
              </h3>
              <button
                type="button"
                onClick={() => setShowCompanyModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCompany} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Company Name
                </label>
                <input
                  type="text"
                  required
                  value={companyNameInput}
                  onChange={(e) => setCompanyNameInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Reporting Base Currency
                </label>
                <select
                  value={companyCurrencyInput}
                  onChange={(e) => setCompanyCurrencyInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
                >
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCompanyModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCompany}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  {savingCompany ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
