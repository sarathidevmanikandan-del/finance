import { useState } from 'react';
import { ArrowRight, BarChart3, Lock, ShieldCheck, TrendingUp } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase.ts';

export function AuthGate({ onAuthError }: { onAuthError?: (msg: string) => void }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete Google sign-in.';
      setError(msg);
      onAuthError?.(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between px-6 py-10">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between border-b border-slate-200 pb-5">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
          EquiPulse Treasury
        </span>
        <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
          Enterprise Portfolio Intelligence
        </span>
      </header>

      <main className="mx-auto my-12 grid w-full max-w-5xl gap-10 lg:grid-cols-12 items-center">
        <div className="lg:col-span-7 space-y-6">
          <div className="text-xs font-medium text-indigo-600">
            Corporate Equity Management · NSE / BSE / Global Markets
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 text-balance leading-tight">
            Auditable portfolio valuation, market intelligence, and read-only AI analysis.
          </h1>
          <p className="text-base text-slate-600 leading-relaxed max-w-xl">
            Monitor corporate stock positions with weighted-average cost basis accounting, real
            market quotes, categorized financial news, and a multi-agent Gemini assistant grounded
            in your PostgreSQL transaction ledger.
          </p>

          <div className="grid sm:grid-cols-3 gap-4 pt-2">
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
              <TrendingUp className="h-4 w-4 text-indigo-600" />
              <div className="text-sm font-semibold text-slate-900">Real Market Quotes</div>
              <p className="text-xs text-slate-500">
                NSE, BSE, and US equity feeds with explicit price timestamps.
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
              <BarChart3 className="h-4 w-4 text-indigo-600" />
              <div className="text-sm font-semibold text-slate-900">Accurate Cost Basis</div>
              <p className="text-xs text-slate-500">
                Tracks partial sales, realized vs. unrealized P&amp;L, and CSV imports.
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
              <ShieldCheck className="h-4 w-4 text-indigo-600" />
              <div className="text-sm font-semibold text-slate-900">Role-Based Access</div>
              <p className="text-xs text-slate-500">
                Verified ID tokens, audit trails, and strict read-only AI tools.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-xl border border-slate-200 bg-white p-7 space-y-6">
            <div className="space-y-2">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <Lock className="h-5 w-5" />
              </div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Sign in to Treasury Workspace
              </h2>
              <p className="text-sm text-slate-500">
                Authenticate with your Google account to access your company portfolio ledger and
                market analytics.
              </p>
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleSignIn}
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>

            <div className="border-t border-slate-100 pt-4 text-xs text-slate-500">
              Protected by Firebase Authentication and Cloud SQL PostgreSQL row isolation. No
              brokerage execution or real trading is enabled in this platform.
            </div>
          </div>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-5xl border-t border-slate-200 pt-4 text-xs text-slate-400">
        EquiPulse Treasury · Enterprise Financial Intelligence Platform
      </footer>
    </div>
  );
}
