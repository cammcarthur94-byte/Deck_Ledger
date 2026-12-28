import {AlertTriangle, FileSpreadsheet, KeyRound, Loader2, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import {MarketplaceLogo} from '@/src/components/ui/MarketplaceLogo';
import type {MarketplacePlatform} from '@/src/types/domain';

export type CredentialConnectPlatform = 'mana_pool' | 'woocommerce' | 'tcgplayer' | 'cardmarket';

export interface CredentialConnectPayload {
  platform: CredentialConnectPlatform;
  email?: string;
  apiAccessToken?: string;
  storeUrl?: string;
  consumerKey?: string;
  consumerSecret?: string;
  tcgplayerMode?: 'csv' | 'api';
  publicKey?: string;
  privateKey?: string;
  cardmarketMode?: 'csv' | 'api';
  appToken?: string;
  appSecret?: string;
  accessToken?: string;
  accessTokenSecret?: string;
}

interface MarketplaceConnectModalProps {
  open: boolean;
  platform: CredentialConnectPlatform | null;
  onClose: () => void;
  onSubmit: (payload: CredentialConnectPayload) => Promise<void>;
}

const TITLES: Record<CredentialConnectPlatform, string> = {
  mana_pool: 'Connect Mana Pool',
  woocommerce: 'Connect WooCommerce Store',
  tcgplayer: 'Connect TCGplayer',
  cardmarket: 'Connect Cardmarket',
};

const INPUT_CLASS =
  'mt-1.5 w-full h-[44px] sm:h-[40px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs leading-normal text-slate-800 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15';

export function MarketplaceConnectModal({
  open,
  platform,
  onClose,
  onSubmit,
}: MarketplaceConnectModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Mana Pool
  const [email, setEmail] = useState('');
  const [apiAccessToken, setApiAccessToken] = useState('');

  // WooCommerce
  const [storeUrl, setStoreUrl] = useState('');
  const [consumerKey, setConsumerKey] = useState('');
  const [consumerSecret, setConsumerSecret] = useState('');

  // TCGplayer
  const [tcgMode, setTcgMode] = useState<'csv' | 'api'>('csv');
  const [publicKey, setPublicKey] = useState('');
  const [privateKey, setPrivateKey] = useState('');

  // Cardmarket
  const [cmMode, setCmMode] = useState<'csv' | 'api'>('csv');
  const [appToken, setAppToken] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [cmAccessToken, setCmAccessToken] = useState('');
  const [cmAccessTokenSecret, setCmAccessTokenSecret] = useState('');

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSubmitting(false);
    setEmail('');
    setApiAccessToken('');
    setStoreUrl('');
    setConsumerKey('');
    setConsumerSecret('');
    setTcgMode('csv');
    setPublicKey('');
    setPrivateKey('');
    setCmMode('csv');
    setAppToken('');
    setAppSecret('');
    setCmAccessToken('');
    setCmAccessTokenSecret('');
  }, [open, platform]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !platform) return null;

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const payload: CredentialConnectPayload = {platform};
    if (platform === 'mana_pool') {
      if (!email.trim() || !apiAccessToken.trim()) {
        setError('Please enter both your Mana Pool Account Email and API Access Token.');
        return;
      }
      payload.email = email.trim();
      payload.apiAccessToken = apiAccessToken.trim();
    } else if (platform === 'woocommerce') {
      if (!storeUrl.trim() || !/^https?:\/\//i.test(storeUrl.trim())) {
        setError('Please enter a valid Store URL starting with https:// (e.g. https://yourstore.com).');
        return;
      }
      if (!consumerKey.trim() || !consumerSecret.trim()) {
        setError('Please enter your WooCommerce Consumer Key and Consumer Secret.');
        return;
      }
      payload.storeUrl = storeUrl.trim();
      payload.consumerKey = consumerKey.trim();
      payload.consumerSecret = consumerSecret.trim();
    } else if (platform === 'tcgplayer') {
      payload.tcgplayerMode = tcgMode;
      if (tcgMode === 'api') {
        if (!publicKey.trim() || !privateKey.trim()) {
          setError('Please enter both your approved Public Key and Private Key.');
          return;
        }
        payload.publicKey = publicKey.trim();
        payload.privateKey = privateKey.trim();
      }
    } else if (platform === 'cardmarket') {
      payload.cardmarketMode = cmMode;
      if (cmMode === 'api') {
        if (
          !appToken.trim() ||
          !appSecret.trim() ||
          !cmAccessToken.trim() ||
          !cmAccessTokenSecret.trim()
        ) {
          setError('Please enter all four OAuth 1.0a credentials for Cardmarket API 2.0.');
          return;
        }
        payload.appToken = appToken.trim();
        payload.appSecret = appSecret.trim();
        payload.accessToken = cmAccessToken.trim();
        payload.accessTokenSecret = cmAccessTokenSecret.trim();
      }
    }

    setSubmitting(true);
    try {
      await onSubmit(payload);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect marketplace.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={TITLES[platform]}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <MarketplaceLogo platform={platform as MarketplacePlatform} size="md" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                {TITLES[platform]}
              </h2>
              <p className="text-xs text-slate-500">
                Credentials are encrypted server-side and never exposed back to the browser.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {platform === 'mana_pool' && (
            <>
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                Create this in <strong className="text-slate-800">Mana Pool → Apps &amp; API settings</strong>.
              </div>
              <label className="block text-xs font-medium text-slate-700">
                Account Email
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="shop@example.com"
                  className={INPUT_CLASS}
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                API Access Token
                <input
                  type="password"
                  value={apiAccessToken}
                  onChange={(e) => setApiAccessToken(e.target.value)}
                  placeholder="mp_live_..."
                  className={INPUT_CLASS}
                />
              </label>
            </>
          )}

          {platform === 'woocommerce' && (
            <>
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                Generate a <strong className="text-slate-800">Read/Write</strong> key in{' '}
                <strong className="text-slate-800">WooCommerce → Settings → Advanced → REST API</strong>,
                and ensure <strong className="text-slate-800">Pretty Permalinks</strong> are enabled.
              </div>
              <label className="block text-xs font-medium text-slate-700">
                Store URL
                <input
                  type="url"
                  value={storeUrl}
                  onChange={(e) => setStoreUrl(e.target.value)}
                  placeholder="https://yourstore.com"
                  className={INPUT_CLASS}
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Consumer Key
                <input
                  type="text"
                  value={consumerKey}
                  onChange={(e) => setConsumerKey(e.target.value)}
                  placeholder="ck_..."
                  className={INPUT_CLASS}
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Consumer Secret
                <input
                  type="password"
                  value={consumerSecret}
                  onChange={(e) => setConsumerSecret(e.target.value)}
                  placeholder="cs_..."
                  className={INPUT_CLASS}
                />
              </label>
            </>
          )}

          {platform === 'tcgplayer' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
                <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                  CSV Sync (API: Legacy Only)
                </span>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  TCGplayer is not issuing new API keys. Only sellers with an existing legacy TCGplayer API key can sync all orders automatically without CSV exports/imports. Standard accounts use the built-in CSV import/export workflow.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setTcgMode('csv')}
                className={`w-full text-left rounded-xl border p-3.5 transition-colors ${
                  tcgMode === 'csv'
                    ? 'border-emerald-600 bg-emerald-50/50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                    <span>CSV Export / Import Mode (Recommended)</span>
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Zero keys needed. Export TCGplayer-formatted inventory CSVs and import order CSVs directly from DeckLedger.
                </p>
              </button>

              <div className="rounded-xl border border-slate-200 bg-white">
                <button
                  type="button"
                  onClick={() => setTcgMode((m) => (m === 'api' ? 'csv' : 'api'))}
                  aria-expanded={tcgMode === 'api'}
                  className="w-full flex items-center justify-between gap-2 px-3.5 py-3 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-xl"
                >
                  <span className="inline-flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-slate-500" />
                    <span>I have a legacy TCGplayer API key</span>
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">
                    {tcgMode === 'api' ? 'Hide' : 'Legacy API Only'}
                  </span>
                </button>

                {tcgMode === 'api' && (
                  <div className="space-y-3 px-3.5 pb-3.5 pt-1 border-t border-slate-100">
                    <label className="block text-xs font-medium text-slate-700">
                      Public Key
                      <input
                        type="text"
                        value={publicKey}
                        onChange={(e) => setPublicKey(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Private Key
                      <input
                        type="password"
                        value={privateKey}
                        onChange={(e) => setPrivateKey(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </label>
                  </div>
                )}
              </div>
            </div>
          )}

          {platform === 'cardmarket' && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setCmMode('csv')}
                className={`w-full text-left rounded-xl border p-3.5 transition-colors ${
                  cmMode === 'csv'
                    ? 'border-emerald-600 bg-emerald-50/50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                  <span>CSV / Export Mode (Default)</span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Enables Cardmarket-ready inventory exports without needing API approval.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setCmMode('api')}
                className={`w-full text-left rounded-xl border p-3.5 transition-colors ${
                  cmMode === 'api'
                    ? 'border-emerald-600 bg-emerald-50/50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <KeyRound className="h-4 w-4 text-slate-600" />
                  <span>Approved API 2.0 (Optional BYOK)</span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Live API access requires prior approval from Cardmarket.
                </p>
              </button>

              {cmMode === 'api' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <label className="block text-xs font-medium text-slate-700">
                    App Token
                    <input
                      type="text"
                      value={appToken}
                      onChange={(e) => setAppToken(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-700">
                    App Secret
                    <input
                      type="password"
                      value={appSecret}
                      onChange={(e) => setAppSecret(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-700">
                    Access Token
                    <input
                      type="text"
                      value={cmAccessToken}
                      onChange={(e) => setCmAccessToken(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-700">
                    Access Token Secret
                    <input
                      type="password"
                      value={cmAccessTokenSecret}
                      onChange={(e) => setCmAccessTokenSecret(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>
                {submitting
                  ? 'Verifying...'
                  : platform === 'tcgplayer' && tcgMode === 'csv'
                    ? 'Enable CSV Mode'
                    : platform === 'cardmarket' && cmMode === 'csv'
                      ? 'Enable CSV Mode'
                      : 'Verify & Connect'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
