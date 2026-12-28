import {Check, Copy, ExternalLink, QrCode, Search, Send, Share2, X} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {createPortal} from 'react-dom';
import {
  buildPublicBinderUrl,
  buildStorefrontEmbedCode,
  serializePublicBinderItems,
  type PublicBinderConfig,
} from '@/src/lib/catalog/intelligence';
import {buildQrCodeMatrix} from '@/src/lib/catalog/qrSvg';
import {formatMoney, getOrgCurrencyContext} from '@/src/lib/currency';
import type {InventoryItem, TenantWorkspace} from '@/src/types/domain';

interface PublicBinderModalProps {
  open: boolean;
  workspace: TenantWorkspace;
  initialSelectedIds?: string[];
  onClose: () => void;
  onSubmitHoldRequest: (payload: {
    buyerName: string;
    buyerContact: string;
    note: string;
    itemIds: string[];
  }) => Promise<void>;
}

export function QrCodeSvg({value, size = 148}: {value: string; size?: number}) {
  const matrix = useMemo(() => buildQrCodeMatrix(value, 25), [value]);
  const total = matrix.length + 8;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`-4 -4 ${total} ${total}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="Scannable QR code for public trade binder link"
      className="rounded-lg border border-slate-200 bg-white p-1"
    >
      <rect x={-4} y={-4} width={total} height={total} fill="#ffffff" />
      {matrix.map((row, r) =>
        row.map((dark, c) =>
          dark ? (
            <rect
              key={`${r}-${c}`}
              x={c}
              y={r}
              width={1}
              height={1}
              fill="#000000"
            />
          ) : null,
        ),
      )}
    </svg>
  );
}

export function PublicBinderView({
  config,
  items,
  onSubmitHoldRequest,
  onExitPublicView,
}: {
  config: PublicBinderConfig;
  items: InventoryItem[];
  onSubmitHoldRequest: (payload: {
    buyerName: string;
    buyerContact: string;
    note: string;
    itemIds: string[];
  }) => Promise<void>;
  onExitPublicView?: () => void;
}) {
  const [search, setSearch] = useState('');
  const [gameFilter, setGameFilter] = useState('all');
  const [holdIds, setHoldIds] = useState<string[]>([]);
  const [buyerName, setBuyerName] = useState('');
  const [buyerContact, setBuyerContact] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);

  const safeItems = useMemo(
    () => serializePublicBinderItems(items, config),
    [items, config],
  );

  const games = useMemo(
    () => Array.from(new Set(safeItems.map((i) => i.category))).sort(),
    [safeItems],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return safeItems.filter((item) => {
      if (gameFilter !== 'all' && item.category !== gameFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        item.title.toLowerCase().includes(q) ||
        item.set_name.toLowerCase().includes(q) ||
        item.card_number.toLowerCase().includes(q)
      );
    });
  }, [safeItems, search, gameFilter]);

  const toggleHold = (id: string) => {
    setHoldIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const holdTotal = useMemo(
    () =>
      items
        .filter((i) => holdIds.includes(i.id))
        .reduce((sum, i) => sum + i.list_price, 0),
    [items, holdIds],
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!buyerName.trim() || holdIds.length === 0) {
      return;
    }
    setSubmitting(true);
    try {
      await onSubmitHoldRequest({
        buyerName: buyerName.trim(),
        buyerContact: buyerContact.trim(),
        note: note.trim(),
        itemIds: holdIds,
      });
      setSubmittedMsg(
        `Hold request sent for ${holdIds.length} ${holdIds.length === 1 ? 'card' : 'cards'}. ${config.shopName} will follow up shortly.`,
      );
      setHoldIds([]);
      setBuyerName('');
      setBuyerContact('');
      setNote('');
    } finally {
      setSubmitting(false);
    }
  };

  const currency =
    config.currency === 'USD' || config.currency === 'EUR' || config.currency === 'CAD'
      ? config.currency
      : 'CAD';

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-semibold text-blue-700">Read-Only Trade Binder</div>
          <h2 className="mt-0.5 text-lg font-bold text-slate-900">{config.shopName}</h2>
          <p className="text-sm text-slate-600 leading-relaxed">{config.headline}</p>
          {config.contactNote && (
            <p className="mt-1 text-xs text-slate-500">{config.contactNote}</p>
          )}
        </div>
        {onExitPublicView && (
          <button
            type="button"
            onClick={onExitPublicView}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Return to Shop Workspace
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search available singles by card name, set, or number..."
            className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
          />
        </div>
        <select
          value={gameFilter}
          onChange={(e) => setGameFilter(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none"
        >
          <option value="all">All Games</option>
          {games.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((item) => {
          const selected = holdIds.includes(item.id);
          return (
            <div
              key={item.id}
              className={`rounded-xl border p-4 bg-white transition-colors ${
                selected ? 'border-blue-500 ring-1 ring-blue-500/20' : 'border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 leading-snug">
                    {item.title}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {item.category} · {item.set_name} #{item.card_number}
                  </div>
                </div>
                <div className="font-mono-tabular text-sm font-bold text-slate-900 whitespace-nowrap">
                  {formatMoney(item.list_price, currency)}
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  {item.condition} · {item.finish} · Qty {item.quantity}
                </span>
                <button
                  type="button"
                  onClick={() => toggleHold(item.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    selected
                      ? 'bg-blue-600 text-white hover:bg-blue-700'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {selected ? 'Selected for Hold' : 'Request Hold'}
                </button>
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No matching cards in this binder. Try clearing your search filter.
          </div>
        )}
      </div>

      {submittedMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {submittedMsg}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Submit a Hold Request</h3>
            <p className="text-xs text-slate-500">
              Select cards above and leave your name or Discord handle so the shop can set them aside.
            </p>
          </div>
          <div className="font-mono-tabular text-sm font-semibold text-slate-900">
            {holdIds.length} selected · {formatMoney(holdTotal, currency)}
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            type="text"
            required
            value={buyerName}
            onChange={(e) => setBuyerName(e.target.value)}
            placeholder="Your name or handle"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
          />
          <input
            type="text"
            value={buyerContact}
            onChange={(e) => setBuyerContact(e.target.value)}
            placeholder="Discord / email / phone (optional)"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
          />
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Pickup night or shipping note"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={submitting || holdIds.length === 0 || !buyerName.trim()}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
        >
          <Send className="h-3.5 w-3.5" />
          <span>{submitting ? 'Sending Hold...' : 'Send Hold Request'}</span>
        </button>
      </form>
    </div>
  );
}

export function PublicBinderModal({
  open,
  workspace,
  initialSelectedIds,
  onClose,
  onSubmitHoldRequest,
}: PublicBinderModalProps) {
  const availableItems = useMemo(
    () => workspace.inventoryItems.filter((i) => i.quantity > 0 && i.status !== 'sold_out'),
    [workspace.inventoryItems],
  );
  const currencyCtx = getOrgCurrencyContext(workspace.organization);
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    initialSelectedIds && initialSelectedIds.length > 0
      ? initialSelectedIds
      : availableItems.slice(0, 8).map((i) => i.id),
  );
  const [headline, setHeadline] = useState(
    'Available singles for local game night pickup or tracked shipping.',
  );
  const [contactNote, setContactNote] = useState(
    'Hold requests are reserved for 24 hours. Message our counter team for bundle deals.',
  );
  const [tab, setTab] = useState<'configure' | 'preview'>('configure');
  const [copiedKey, setCopiedKey] = useState<'url' | 'embed' | null>(null);

  const selectedItems = useMemo(
    () => availableItems.filter((i) => selectedIds.includes(i.id)),
    [availableItems, selectedIds],
  );

  const config: PublicBinderConfig = useMemo(
    () => ({
      shopName: workspace.organization.name,
      headline,
      contactNote,
      itemIds: selectedIds,
      currency: currencyCtx.baseCurrency,
    }),
    [workspace.organization.name, headline, contactNote, selectedIds, currencyCtx.baseCurrency],
  );

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://deckledger.app';
  const shareUrl = useMemo(() => buildPublicBinderUrl(config, origin), [config, origin]);
  const embedCode = useMemo(
    () => buildStorefrontEmbedCode(shareUrl, config.shopName),
    [shareUrl, config.shopName],
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const copyText = async (text: string, key: 'url' | 'embed') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard blocked in restricted sandbox
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Share Public Trade Binder"
    >
      <div className="animate-modal-in w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Share2 className="h-5 w-5 text-blue-600 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Public Want-to-Sell Link &amp; Storefront Embed
              </h2>
              <p className="text-xs text-slate-500">
                Share a read-only binder link or QR code on Discord and at game nights so buyers can submit hold requests.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setTab('configure')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  tab === 'configure' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Configure &amp; Share
              </button>
              <button
                type="button"
                onClick={() => setTab('preview')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  tab === 'preview' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Live Buyer Preview ({selectedItems.length})
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Close binder share modal"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {tab === 'preview' ? (
            <PublicBinderView
              config={config}
              items={selectedItems}
              onSubmitHoldRequest={onSubmitHoldRequest}
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
              <div className="lg:col-span-3 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Binder Headline
                  </label>
                  <input
                    type="text"
                    value={headline}
                    onChange={(e) => setHeadline(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Pickup &amp; Contact Instructions
                  </label>
                  <textarea
                    rows={3}
                    value={contactNote}
                    onChange={(e) => setContactNote(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-slate-700">
                      Included Singles ({selectedIds.length} of {availableItems.length})
                    </span>
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setSelectedIds(availableItems.map((i) => i.id))}
                        className="font-semibold text-blue-600 hover:underline"
                      >
                        Select All
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => setSelectedIds([])}
                        className="font-semibold text-slate-600 hover:underline"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                    {availableItems.map((item) => {
                      const checked = selectedIds.includes(item.id);
                      return (
                        <label
                          key={item.id}
                          className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm hover:bg-slate-50 cursor-pointer"
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSelectedIds((prev) =>
                                  e.target.checked
                                    ? [...prev, item.id]
                                    : prev.filter((id) => id !== item.id),
                                )
                              }
                              className="h-4 w-4 rounded border-slate-300 text-blue-600 shrink-0"
                            />
                            <span className="min-w-0">
                              <span className="font-medium text-slate-900">{item.title}</span>
                              <span className="ml-2 text-xs text-slate-500">
                                {item.set_name} #{item.card_number} · {item.condition}
                              </span>
                            </span>
                          </span>
                          <span className="font-mono-tabular text-xs font-semibold text-slate-900 whitespace-nowrap">
                            {formatMoney(item.list_price, currencyCtx.baseCurrency)}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-2 space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col items-center text-center space-y-3">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <QrCode className="h-4 w-4 text-blue-600" />
                    <span>Event Counter QR Code</span>
                  </div>
                  <QrCodeSvg value={shareUrl} size={156} />
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Display at your tabletop booth or post in Discord so local players can browse live pricing.
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Shareable Binder Link
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono-tabular text-xs text-slate-700"
                    />
                    <button
                      type="button"
                      onClick={() => void copyText(shareUrl, 'url')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                    >
                      {copiedKey === 'url' ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copiedKey === 'url' ? 'Copied' : 'Copy Link'}</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Website Storefront Embed Code
                  </label>
                  <textarea
                    readOnly
                    rows={3}
                    value={embedCode}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono-tabular text-xs text-slate-700"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void copyText(embedCode, 'embed')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      {copiedKey === 'embed' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copiedKey === 'embed' ? 'Embed Copied' : 'Copy Embed HTML'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('preview')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Test Buyer View</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
