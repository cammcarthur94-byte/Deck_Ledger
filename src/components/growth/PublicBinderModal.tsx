import {Check, Copy, ExternalLink, QrCode, Search, Send, Share2} from 'lucide-react';
import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {Badge} from '@/src/components/ui/Badge';
import {Button} from '@/src/components/ui/Button';
import {Card} from '@/src/components/ui/Card';
import {Checkbox} from '@/src/components/ui/BooleanControls';
import {Field, Input, Select, Textarea} from '@/src/components/ui/FormControls';
import {Modal} from '@/src/components/ui/Modal';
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
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Badge variant="success" className="mb-1">Read-Only Trade Binder</Badge>
          <h2 className="text-lg font-bold text-slate-900">{config.shopName}</h2>
          <p className="text-sm text-slate-600 leading-relaxed">{config.headline}</p>
          {config.contactNote && (
            <p className="mt-1 text-xs text-slate-500">{config.contactNote}</p>
          )}
        </div>
        {onExitPublicView && (
          <Button variant="secondary" onClick={onExitPublicView}>
            Return to Shop Workspace
          </Button>
        )}
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <Input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search available singles by card name, set, or number..."
            aria-label="Search available singles"
            className="pl-9"
          />
        </div>
        <Select
          value={gameFilter}
          onChange={(e) => setGameFilter(e.target.value)}
          aria-label="Filter by game"
          className="sm:w-48"
        >
          <option value="all">All Games</option>
          {games.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </Select>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((item) => {
          const selected = holdIds.includes(item.id);
          return (
            <Card
              key={item.id}
              className={`transition-colors ${
                selected ? 'border-emerald-500 ring-1 ring-emerald-500/20' : ''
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
                <Button
                  variant={selected ? 'primary' : 'secondary'}
                  size="compact"
                  onClick={() => toggleHold(item.id)}
                >
                  {selected ? 'Selected for Hold' : 'Request Hold'}
                </Button>
              </div>
            </Card>
          );
        })}
        {filtered.length === 0 && (
          <Card className="sm:col-span-2 lg:col-span-3 p-8 text-center text-sm text-slate-500">
            No matching cards in this binder. Try clearing your search filter.
          </Card>
        )}
      </div>

      {submittedMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {submittedMsg}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <Card className="space-y-4">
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
          <Field label="Your name or handle" required>
            <Input
              type="text"
              required
              value={buyerName}
              onChange={(e) => setBuyerName(e.target.value)}
              placeholder="Your name or handle"
            />
          </Field>
          <Field label="Contact (optional)">
            <Input
              type="text"
              value={buyerContact}
              onChange={(e) => setBuyerContact(e.target.value)}
              placeholder="Discord / email / phone"
            />
          </Field>
          <Field label="Pickup or shipping note">
            <Input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Pickup night or shipping note"
            />
          </Field>
        </div>
        <Button
          type="submit"
          loading={submitting}
          disabled={holdIds.length === 0 || !buyerName.trim()}
          icon={<Send className="h-3.5 w-3.5" />}
        >
          {submitting ? 'Sending Hold...' : 'Send Hold Request'}
        </Button>
        </Card>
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
  const [copyError, setCopyError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) setCopyError(null);
  }, [open]);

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

  if (!open) {
    return null;
  }

  const copyText = async (text: string, key: 'url' | 'embed') => {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setCopyError('Could not copy automatically. Select the link or embed code and copy it manually.');
    }
  };

  return (
    <Modal
      onClose={onClose}
      ariaLabel="Share Public Trade Binder"
      closeButtonLabel="Close binder share modal"
      headerContent={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Share2 className="h-5 w-5 shrink-0 text-emerald-600" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Public Want-to-Sell Link &amp; Storefront Embed
              </h2>
              <p className="text-xs text-slate-500">
                Share a read-only binder link or QR code on Discord and at game nights so buyers can submit hold requests.
              </p>
            </div>
          </div>
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1">
            <button
              type="button"
              onClick={() => setTab('configure')}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                tab === 'configure' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Configure &amp; Share
            </button>
            <button
              type="button"
              onClick={() => setTab('preview')}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                tab === 'preview' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Live Buyer Preview ({selectedItems.length})
            </button>
          </div>
        </div>
      }
      footer={
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      {tab === 'preview' ? (
        <PublicBinderView
          config={config}
          items={selectedItems}
          onSubmitHoldRequest={onSubmitHoldRequest}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          <div className="lg:col-span-3 space-y-4">
            <Field label="Binder Headline">
              <Input
                type="text"
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
              />
            </Field>
            <Field label="Pickup & Contact Instructions">
              <Textarea
                rows={3}
                value={contactNote}
                onChange={(e) => setContactNote(e.target.value)}
              />
            </Field>

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-700">
                  Included Singles ({selectedIds.length} of {availableItems.length})
                </span>
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setSelectedIds(availableItems.map((i) => i.id))}
                    className="font-semibold text-emerald-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 rounded"
                  >
                    Select All
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="font-semibold text-slate-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 rounded"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                {availableItems.map((item) => {
                  const checked = selectedIds.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm hover:bg-slate-50 cursor-pointer"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Checkbox
                          checked={checked}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked
                                ? [...prev, item.id]
                                : prev.filter((id) => id !== item.id),
                            )
                          }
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
            <Card className="flex flex-col items-center space-y-3 bg-slate-50/70 text-center">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <QrCode className="h-4 w-4 text-emerald-600" />
                <span>Event Counter QR Code</span>
              </div>
              <QrCodeSvg value={shareUrl} size={156} />
              <p className="text-xs text-slate-500 leading-relaxed">
                Display at your tabletop booth or post in Discord so local players can browse live pricing.
              </p>
            </Card>

            <div className="space-y-2">
              {copyError && (
                <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                  {copyError}
                </div>
              )}
              <label className="block text-xs font-semibold text-slate-700">
                Shareable Binder Link
              </label>
              <div className="flex items-center gap-2">
                <Input
                  type="text"
                  readOnly
                  value={shareUrl}
                  className="flex-1 font-mono-tabular"
                />
                <Button
                  variant="primary"
                  size="compact"
                  onClick={() => void copyText(shareUrl, 'url')}
                  icon={
                    copiedKey === 'url' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )
                  }
                >
                  {copiedKey === 'url' ? 'Copied' : 'Copy Link'}
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Website Storefront Embed Code
              </label>
              <Textarea
                readOnly
                rows={3}
                value={embedCode}
                className="font-mono-tabular"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="compact"
                  onClick={() => void copyText(embedCode, 'embed')}
                  icon={
                    copiedKey === 'embed' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )
                  }
                >
                  {copiedKey === 'embed' ? 'Embed Copied' : 'Copy Embed HTML'}
                </Button>
                <Button
                  variant="soft"
                  size="compact"
                  onClick={() => setTab('preview')}
                  icon={<ExternalLink className="h-3.5 w-3.5" />}
                >
                  Test Buyer View
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
