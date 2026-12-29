import {Check, Copy, ExternalLink, RefreshCw, ShieldCheck, X} from 'lucide-react';
import {useEffect, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {formatCurrency} from '@/src/lib/formatters';
import {getSupabaseSqlEditorUrl} from '@/src/lib/supabaseClient';
import HOSTED_SETUP_SQL from '@/supabase/deckledger_hosted_setup.sql?raw';
import {PAID_SAAS_PLANS, type Organization, type PlanTier} from '@/src/types/domain';

interface AuthPlanModalProps {
  open: boolean;
  canClose: boolean;
  runtimeMode: 'demo' | 'supabase';
  isAuthenticated: boolean;
  userEmail: string;
  organization: Organization | null;
  initialTab?: 'signin' | 'signup';
  initialPlan?: PlanTier;
  onClose: () => void;
  onSignIn: (email: string, password: string) => Promise<void>;
  onSignUp: (email: string, password: string) => Promise<void>;
  onSignInWithGoogle?: () => Promise<{redirected: boolean; externalUrl?: string} | void>;
  onSignOut: () => Promise<void>;
  onCreateOrg: (name: string, slug: string, planTier: PlanTier) => Promise<void>;
  onChangePlan: (planTier: PlanTier) => Promise<void>;
  onResetDemo: () => void;
}

function isDatabaseSetupError(message: string | null): boolean {
  if (!message) {
    return false;
  }
  const lower = message.toLowerCase();
  return (
    lower.includes('schema cache') ||
    lower.includes('create_organization_for_current_user') ||
    lower.includes('does not exist') ||
    lower.includes('could not find the function') ||
    lower.includes('could not find the table') ||
    lower.includes('pgrst20')
  );
}

export function AuthPlanModal({
  open,
  canClose,
  runtimeMode,
  isAuthenticated,
  userEmail,
  organization,
  initialTab,
  initialPlan,
  onClose,
  onSignIn,
  onSignUp,
  onSignInWithGoogle,
  onSignOut,
  onCreateOrg,
  onChangePlan,
  onResetDemo,
}: AuthPlanModalProps) {
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [orgName, setOrgName] = useState('');
  const [selectedPlan, setSelectedPlan] = useState<PlanTier>(organization?.plan_tier ?? 'pro');
  const [billingAnnual, setBillingAnnual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleExternalUrl, setGoogleExternalUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sqlCopied, setSqlCopied] = useState(false);
  const [showRawSql, setShowRawSql] = useState(false);

  useEffect(() => {
    if (!open) {
      setBillingAnnual(false);
      return;
    }
    if (initialTab) {
      setAuthTab(initialTab);
    }
    if (initialPlan) {
      setSelectedPlan(initialPlan);
    }
    if (!canClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, canClose, onClose, initialTab, initialPlan]);

  if (!open) {
    return null;
  }

  const sqlEditorUrl = getSupabaseSqlEditorUrl();
  const needsDbSetupHelp = runtimeMode === 'supabase' && isDatabaseSetupError(error);

  const handleCopySetupSql = async () => {
    try {
      await navigator.clipboard.writeText(HOSTED_SETUP_SQL);
      setSqlCopied(true);
      setTimeout(() => setSqlCopied(false), 3000);
    } catch {
      setShowRawSql(true);
    }
  };

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setGoogleExternalUrl(null);
    setBusy(true);
    try {
      if (authTab === 'signin') {
        await onSignIn(email.trim(), password);
      } else {
        await onSignUp(email.trim(), password);
        setNotice('Account created. Check your email if confirmation is enabled, or sign in now.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!onSignInWithGoogle) {
      return;
    }
    setError(null);
    setNotice(null);
    setGoogleExternalUrl(null);
    setGoogleBusy(true);
    try {
      const res = await onSignInWithGoogle();
      if (res && !res.redirected && res.externalUrl) {
        setGoogleExternalUrl(res.externalUrl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleOrgSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const cleanName = orgName.trim();
      const slug = cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
      await onCreateOrg(cleanName, slug || `shop-${Date.now()}`, selectedPlan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create organization');
    } finally {
      setBusy(false);
    }
  };

  const handlePlanApply = async (tier: PlanTier) => {
    setError(null);
    setBusy(true);
    try {
      setSelectedPlan(tier);
      await onChangePlan(tier);
      setNotice(`Workspace subscription updated to ${tier.toUpperCase()} plan.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update plan');
    } finally {
      setBusy(false);
    }
  };

  const needsSupabaseLogin = runtimeMode === 'supabase' && !isAuthenticated;
  const needsOrgOnboarding = runtimeMode === 'supabase' && isAuthenticated && !organization;

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 sm:p-4 overscroll-contain-strict"
      role="dialog"
      aria-modal="true"
      aria-label="Workspace Account and Plans"
      onClick={(e) => {
        if (canClose && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-4xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden animate-sheet-up sm:animate-modal-in pb-safe">
        <div className="shrink-0 border-b border-slate-200 px-4 sm:px-6 pt-2.5 sm:pt-4 pb-3.5">
          <div aria-hidden="true" className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-slate-300 sm:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                {needsSupabaseLogin
                  ? 'Sign in to DeckLedger'
                  : needsOrgOnboarding
                    ? 'Create Your Card Shop Workspace'
                    : 'Workspace Account & Shop Plans'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                {runtimeMode === 'demo'
                  ? 'Offline Demo Mode active · All features work locally in your browser'
                  : 'Connected with Secure Shop Privacy'}
              </p>
            </div>
            {canClose && (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex min-h-[44px] min-w-[44px] -mr-2 -mt-1 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Close modal"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain-strict p-4 sm:p-6 space-y-6">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 space-y-3">
              <div>{error}</div>
              {needsDbSetupHelp && (
                <div className="rounded-lg border border-blue-200 bg-white p-3.5 text-slate-800 space-y-3">
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-slate-900">
                      One-Time Database Setup Needed
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      You are signed in and connected to Supabase, but your database is missing DeckLedger&apos;s workspace setup function and latest tables. Running this safe setup script adds them without deleting any existing data.
                    </p>
                  </div>

                  <ol className="list-decimal list-inside space-y-1 text-xs text-slate-700">
                    <li>Click <strong>Copy Setup SQL</strong> below.</li>
                    <li>Click <strong>Open Supabase SQL Editor</strong>, paste the script, and click <strong>Run</strong>.</li>
                    <li>Return here and click <strong>Create Workspace</strong> again.</li>
                  </ol>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopySetupSql}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      {sqlCopied ? (
                        <>
                          <Check className="h-4 w-4" />
                          <span>Setup SQL Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" />
                          <span>Copy Setup SQL</span>
                        </>
                      )}
                    </button>

                    {sqlEditorUrl && (
                      <a
                        href={sqlEditorUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <span>Open Supabase SQL Editor</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowRawSql((prev) => !prev)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
                    >
                      {showRawSql ? 'Hide SQL' : 'View SQL'}
                    </button>
                  </div>

                  {showRawSql && (
                    <textarea
                      readOnly
                      value={HOSTED_SETUP_SQL}
                      onFocus={(e) => e.currentTarget.select()}
                      rows={8}
                      aria-label="DeckLedger hosted Supabase setup SQL"
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] text-slate-700 focus:border-blue-600 focus:outline-none"
                    />
                  )}
                </div>
              )}
            </div>
          )}
          {notice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
              {notice}
            </div>
          )}

          {needsSupabaseLogin ? (
            <div className="max-w-md mx-auto space-y-4">
              {onSignInWithGoogle && (
                <div className="space-y-3">
                  <button
                    type="button"
                    disabled={busy || googleBusy}
                    onClick={handleGoogleSignIn}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors disabled:opacity-50"
                  >
                    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.87-3a7.17 7.17 0 0 1-10.68-3.77H1.4v3.09A12 12 0 0 0 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.4 14.32a7.2 7.2 0 0 1 0-4.64V6.59H1.4a12 12 0 0 0 0 10.82l4-3.09Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.4 6.59l4 3.09A7.16 7.16 0 0 1 12 4.75Z"
                      />
                    </svg>
                    <span>{googleBusy ? 'Connecting to Google...' : 'Continue with Google'}</span>
                  </button>

                  {googleExternalUrl && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-3 text-xs text-blue-900 space-y-2">
                      <p className="leading-relaxed">
                        Google sign-in needs a full browser tab when opened inside a preview frame.
                      </p>
                      <a
                        href={googleExternalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] sm:min-h-0 items-center justify-center rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        Open Google Sign-In in New Tab
                      </a>
                    </div>
                  )}

                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-slate-200" />
                    <span className="mx-3 shrink-0 text-xs text-slate-400">
                      or continue with email
                    </span>
                    <div className="flex-grow border-t border-slate-200" />
                  </div>
                </div>
              )}

              <form onSubmit={handleAuthSubmit} className="space-y-4">
                <div className="flex rounded-lg bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setAuthTab('signin')}
                    className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors ${
                      authTab === 'signin' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthTab('signup')}
                    className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition-colors ${
                      authTab === 'signup' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Create Account
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Work Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@yourcardshop.com"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy || googleBusy}
                  className="w-full min-h-[44px] rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {busy ? 'Authenticating...' : authTab === 'signin' ? 'Sign In' : 'Create Account'}
                </button>
              </form>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="text-sm">
                  <div className="font-semibold text-slate-900">
                    {organization ? organization.name : 'New Organization Setup'}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    <span>{runtimeMode === 'demo' ? 'demo-owner@cobaltcrowncards.com' : userEmail}</span>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span>Paid-only SaaS subscription</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {runtimeMode === 'demo' ? (
                    <button
                      type="button"
                      onClick={() => {
                        onResetDemo();
                        setNotice('Demo shop reset to clean initial seed state.');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Reset Demo Data</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onSignOut}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Sign Out
                    </button>
                  )}
                </div>
              </div>

              {needsOrgOnboarding && (
                <form onSubmit={handleOrgSubmit} className="space-y-3 rounded-lg border border-slate-200 p-4">
                  <label className="block text-xs font-semibold text-slate-700">
                    Organization / Card Shop Name
                  </label>
                  <div className="flex gap-3">
                    <input
                      type="text"
                      required
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      placeholder="e.g. Summit Peak Collectibles"
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={busy || !orgName.trim()}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      {busy ? 'Creating...' : 'Create Workspace'}
                    </button>
                  </div>
                </form>
              )}

              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Select Paid Subscription Plan
                    </h3>
                    <p className="text-xs text-slate-500">
                      Every tenant requires an active paid tier. Choose monthly or annual billing.
                    </p>
                  </div>
                  <div className="inline-flex rounded-lg bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => setBillingAnnual(false)}
                      className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                        !billingAnnual ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Monthly
                    </button>
                    <button
                      type="button"
                      onClick={() => setBillingAnnual(true)}
                      className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                        billingAnnual ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Annual (Save ~20%)
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                  {PAID_SAAS_PLANS.map((plan) => {
                    const price = billingAnnual ? plan.annualMonthlyPrice : plan.monthlyPrice;
                    const isCurrent = (organization?.plan_tier ?? selectedPlan) === plan.tier;
                    return (
                      <div
                        key={plan.tier}
                        className={`flex flex-col justify-between rounded-xl border p-4 transition-colors ${
                          isCurrent
                            ? 'border-emerald-600 bg-emerald-50/40'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-bold text-slate-900">{plan.name}</span>
                            {isCurrent && (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Active
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 mt-1">{plan.audience}</p>
                          <div className="mt-3 flex items-baseline gap-1">
                            <span className="font-mono-tabular text-2xl font-bold text-slate-900">
                              {formatCurrency(price)}
                            </span>
                            <span className="text-xs text-slate-500">/ mo</span>
                          </div>
                          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-600">
                            <div>{plan.limits.seats}</div>
                            <div>{plan.limits.inventoryItems}</div>
                            <div>{plan.limits.monthlyAiScans}</div>
                            <div>{plan.limits.marketplaces}</div>
                          </div>
                          <ul className="mt-3 space-y-1.5">
                            {plan.highlights.map((h) => (
                              <li key={h} className="flex items-start gap-1.5 text-xs text-slate-700">
                                <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                <span>{h}</span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        <button
                          type="button"
                          disabled={busy || (Boolean(organization) && isCurrent)}
                          onClick={() =>
                            needsOrgOnboarding ? setSelectedPlan(plan.tier) : handlePlanApply(plan.tier)
                          }
                          className={`mt-4 w-full min-h-[44px] sm:min-h-[38px] rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
                            isCurrent
                              ? 'bg-emerald-600 text-white'
                              : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                          } disabled:opacity-60`}
                        >
                          {needsOrgOnboarding
                            ? selectedPlan === plan.tier
                              ? 'Selected for Workspace'
                              : `Select ${plan.name}`
                            : isCurrent
                              ? 'Current Plan'
                              : `Switch to ${plan.name}`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
