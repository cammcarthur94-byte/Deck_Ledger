import {Copy, Loader2, Plus, RefreshCw, Sparkles, Star, Trash2, X} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {MarketplaceLogo} from '@/src/components/ui/MarketplaceLogo';
import {
  getDefaultMarketplaceSettings,
  readLocalMarketplaceSettings,
  type EbayBusinessPoliciesPayload,
  type EbayChannelSettings,
  type MarketplaceChannelSettings,
  type ShopifyChannelSettings,
  type SquareChannelSettings,
  type WixChannelSettings,
} from '@/src/lib/marketplaces/settings';
import {getSupabaseAuthHeaders} from '@/src/lib/supabaseClient';
import {buildDefaultTemplateForPlatform} from '@/src/lib/templates/defaults';
import {
  inventoryItemToTemplateInput,
  LISTING_MERGE_TOKENS,
  renderListingTemplate,
} from '@/src/lib/templates/renderer';
import type {
  InventoryItem,
  ListingTemplate,
  MarketplaceConnectionSafe,
  MarketplacePlatform,
} from '@/src/types/domain';

interface MarketplaceSettingsDrawerProps {
  open: boolean;
  orgId: string;
  connection: MarketplaceConnectionSafe | null;
  templates: ListingTemplate[];
  inventoryItems: InventoryItem[];
  onClose: () => void;
  onSave: (connection: MarketplaceConnectionSafe, settings: MarketplaceChannelSettings) => Promise<void>;
  onSaveTemplate: (template: ListingTemplate) => Promise<void>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
  onSetDefaultTemplate: (template: ListingTemplate) => Promise<void>;
  onOpenPriceRules?: () => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const PLATFORM_NAMES: Record<MarketplacePlatform, string> = {
  ebay: 'eBay',
  shopify: 'Shopify',
  square: 'Square',
  wix: 'Wix',
};

const PLATFORM_TITLES: Record<MarketplacePlatform, string> = {
  ebay: 'eBay Settings',
  shopify: 'Shopify Settings',
  square: 'Square POS Settings',
  wix: 'Wix Store Settings',
};

const EBAY_SITE_TO_MARKETPLACE_ID: Record<EbayChannelSettings['marketplaceSite'], string> = {
  'ebay.ca': 'EBAY_CA',
  'ebay.com': 'EBAY_US',
  'ebay.co.uk': 'EBAY_GB',
  'ebay.com.au': 'EBAY_AU',
};

export function MarketplaceSettingsDrawer({
  open,
  orgId,
  connection,
  templates,
  inventoryItems,
  onClose,
  onSave,
  onSaveTemplate,
  onDeleteTemplate,
  onSetDefaultTemplate,
  onOpenPriceRules,
  onNotify,
}: MarketplaceSettingsDrawerProps) {
  const [activeTab, setActiveTab] = useState<'general' | 'templates'>('general');
  const [draft, setDraft] = useState<MarketplaceChannelSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [policiesLoading, setPoliciesLoading] = useState(false);
  const [policiesNote, setPoliciesNote] = useState<string | null>(null);
  const [ebayPolicies, setEbayPolicies] = useState<EbayBusinessPoliciesPayload | null>(null);

  // Tab 2: Selling Templates state
  const [editingTemplate, setEditingTemplate] = useState<ListingTemplate | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [previewCardId, setPreviewCardId] = useState<string>(inventoryItems[0]?.id ?? '');
  const [activeTemplateField, setActiveTemplateField] = useState<'title' | 'description' | 'tags'>(
    'title',
  );
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const descInputRef = useRef<HTMLTextAreaElement | null>(null);
  const tagsInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !connection) {
      setDraft(null);
      setValidationError(null);
      setPoliciesNote(null);
      setEditingTemplate(null);
      setTemplateError(null);
      setActiveTab('general');
      return;
    }
    const base = getDefaultMarketplaceSettings(connection.platform);
    const local = readLocalMarketplaceSettings(orgId, connection.platform);
    const existing = connection.settings ?? local;
    setDraft({...base, ...existing} as MarketplaceChannelSettings);
    setValidationError(null);
    setPoliciesNote(null);
    setEditingTemplate(null);
    setTemplateError(null);
    setActiveTab('general');
  }, [open, orgId, connection]);

  const channelTemplates = useMemo(() => {
    if (!connection) return [];
    return templates.filter((t) => t.platform === connection.platform);
  }, [templates, connection]);

  const previewCard = useMemo<InventoryItem>(() => {
    const found = inventoryItems.find((i) => i.id === previewCardId) ?? inventoryItems[0];
    if (found) return found;
    const now = new Date().toISOString();
    return {
      id: 'sample-preview',
      org_id: orgId,
      sku: 'PKM-PRE-161',
      category: 'Pokémon',
      title: 'Umbreon ex SIR',
      set_name: 'Prismatic Evolutions',
      card_number: '161/131',
      condition: 'NM',
      finish: 'Holo',
      grading_company: null,
      grade_value: null,
      quantity: 1,
      is_bulk: false,
      cost_basis: 480,
      market_price: 825,
      list_price: 839.99,
      location_id: null,
      location_slot: 'A-049',
      image_url: null,
      status: 'listed',
      notes: 'Pack fresh single',
      created_at: now,
      updated_at: now,
    };
  }, [inventoryItems, previewCardId, orgId]);

  const renderedTemplatePreview = useMemo(() => {
    if (!editingTemplate) return null;
    return renderListingTemplate(editingTemplate, inventoryItemToTemplateInput(previewCard));
  }, [editingTemplate, previewCard]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const syncEbayPolicies = async (site: EbayChannelSettings['marketplaceSite']) => {
    setPoliciesLoading(true);
    setPoliciesNote(null);
    try {
      const authHeaders = await getSupabaseAuthHeaders();
      const res = await fetch('/api/marketplaces/ebay/policies', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...authHeaders},
        body: JSON.stringify({
          orgId,
          marketplaceId: EBAY_SITE_TO_MARKETPLACE_ID[site] ?? 'EBAY_CA',
        }),
      });
      const data = (await res.json()) as EbayBusinessPoliciesPayload;
      if (res.ok && data.fulfillmentPolicies) {
        setEbayPolicies(data);
        if (data.source === 'live_ebay') {
          setDraft((prev) => {
            if (!prev) return prev;
            const current = prev as EbayChannelSettings;
            const hasFulfillment = data.fulfillmentPolicies.some(
              (p) => p.id === current.fulfillmentPolicyId,
            );
            const hasPayment = data.paymentPolicies.some(
              (p) => p.id === current.paymentPolicyId,
            );
            const hasReturn = data.returnPolicies.some(
              (p) => p.id === current.returnPolicyId,
            );
            const nextFulfillment = hasFulfillment
              ? current.fulfillmentPolicyId
              : (data.fulfillmentPolicies[0]?.id ?? current.fulfillmentPolicyId);
            const nextPayment = hasPayment
              ? current.paymentPolicyId
              : (data.paymentPolicies[0]?.id ?? current.paymentPolicyId);
            const nextReturn = hasReturn
              ? current.returnPolicyId
              : (data.returnPolicies[0]?.id ?? current.returnPolicyId);
            if (
              nextFulfillment === current.fulfillmentPolicyId &&
              nextPayment === current.paymentPolicyId &&
              nextReturn === current.returnPolicyId
            ) {
              return prev;
            }
            return {
              ...current,
              fulfillmentPolicyId: nextFulfillment,
              paymentPolicyId: nextPayment,
              returnPolicyId: nextReturn,
            };
          });
          setPoliciesNote('Synced live policies from your eBay seller account.');
        } else {
          setPoliciesNote(data.note ?? 'Loaded default eBay policy presets.');
        }
      } else {
        setPoliciesNote('Could not refresh policies right now. Using saved presets.');
      }
    } catch {
      setPoliciesNote('Could not reach eBay right now. Using saved presets.');
    } finally {
      setPoliciesLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !connection || connection.platform !== 'ebay' || connection.mode !== 'live') {
      setEbayPolicies(null);
      return;
    }
    const base = getDefaultMarketplaceSettings('ebay') as EbayChannelSettings;
    const local = readLocalMarketplaceSettings(orgId, 'ebay') as EbayChannelSettings;
    const initialSite =
      ((connection.settings as Partial<EbayChannelSettings> | null | undefined)?.marketplaceSite ??
        local.marketplaceSite ??
        base.marketplaceSite);
    void syncEbayPolicies(initialSite);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, orgId, connection]);

  if (!open || !connection || !draft) {
    return null;
  }

  const handleRefreshEbayPolicies = async () => {
    if (connection.platform !== 'ebay') return;
    const ebayDraft = draft as EbayChannelSettings;
    await syncEbayPolicies(ebayDraft.marketplaceSite);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (connection.platform === 'ebay') {
      const d = draft as EbayChannelSettings;
      if (d.handlingTimeDays < 0 || d.handlingTimeDays > 30) {
        setValidationError('Handling time must be between 0 and 30 business days.');
        return;
      }
      if (d.bestOfferEnabled && d.bestOfferAutoAcceptPct <= d.bestOfferAutoDeclinePct) {
        setValidationError('Auto-accept percentage must be higher than auto-decline percentage.');
        return;
      }
    } else if (connection.platform === 'shopify') {
      const d = draft as ShopifyChannelSettings;
      if (!d.defaultLocationName.trim() || !d.vendor.trim()) {
        setValidationError('Default location and vendor are required.');
        return;
      }
    } else if (connection.platform === 'square') {
      const d = draft as SquareChannelSettings;
      if (!d.posLocationName.trim() || !d.defaultCategory.trim()) {
        setValidationError('POS location and default category are required.');
        return;
      }
    } else if (connection.platform === 'wix') {
      const d = draft as WixChannelSettings;
      if (!d.defaultCollection.trim()) {
        setValidationError('Default store collection is required.');
        return;
      }
    }

    setSaving(true);
    try {
      await onSave(connection, draft);
      onClose();
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  };

  const openNewTemplate = () => {
    const platform = connection.platform;
    const base = buildDefaultTemplateForPlatform(orgId, platform, {
      id: crypto.randomUUID(),
      name: `${PLATFORM_NAMES[platform]} Custom Template`,
      is_default: !channelTemplates.some((t) => t.is_default),
    });
    setTemplateError(null);
    setEditingTemplate(base);
  };

  const handleDuplicateTemplate = async (tpl: ListingTemplate) => {
    const now = new Date().toISOString();
    await onSaveTemplate({
      ...tpl,
      id: crypto.randomUUID(),
      name: `${tpl.name} (Copy)`,
      is_default: false,
      created_at: now,
      updated_at: now,
    });
    onNotify?.(`Duplicated "${tpl.name}".`, 'success');
  };

  const insertTokenAtCursor = (token: string) => {
    if (!editingTemplate) return;
    if (activeTemplateField === 'title') {
      const el = titleInputRef.current;
      const start = el?.selectionStart ?? editingTemplate.title_template.length;
      const end = el?.selectionEnd ?? editingTemplate.title_template.length;
      const next =
        editingTemplate.title_template.slice(0, start) +
        token +
        editingTemplate.title_template.slice(end);
      setEditingTemplate({...editingTemplate, title_template: next});
      requestAnimationFrame(() => el?.focus());
    } else if (activeTemplateField === 'description') {
      const el = descInputRef.current;
      const start = el?.selectionStart ?? editingTemplate.description_template.length;
      const end = el?.selectionEnd ?? editingTemplate.description_template.length;
      const next =
        editingTemplate.description_template.slice(0, start) +
        token +
        editingTemplate.description_template.slice(end);
      setEditingTemplate({...editingTemplate, description_template: next});
      requestAnimationFrame(() => el?.focus());
    } else {
      const el = tagsInputRef.current;
      const start = el?.selectionStart ?? editingTemplate.tags_template.length;
      const end = el?.selectionEnd ?? editingTemplate.tags_template.length;
      const next =
        editingTemplate.tags_template.slice(0, start) +
        token +
        editingTemplate.tags_template.slice(end);
      setEditingTemplate({...editingTemplate, tags_template: next});
      requestAnimationFrame(() => el?.focus());
    }
  };

  const handleSaveTemplateDraft = async () => {
    if (!editingTemplate) return;
    setTemplateError(null);
    if (!editingTemplate.name.trim()) {
      setTemplateError('Please enter a template name.');
      return;
    }
    if (!editingTemplate.title_template.trim()) {
      setTemplateError('Please enter a listing title format.');
      return;
    }
    setSavingTemplate(true);
    try {
      const now = new Date().toISOString();
      await onSaveTemplate({
        ...editingTemplate,
        name: editingTemplate.name.trim(),
        updated_at: now,
      });
      onNotify?.(`Saved "${editingTemplate.name.trim()}" template.`, 'success');
      setEditingTemplate(null);
    } catch (err) {
      setTemplateError(err instanceof Error ? err.message : 'Could not save template.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const isLive = connection.mode === 'live';

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px] motion-safe:transition-opacity duration-200"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="marketplace-settings-title"
        className="relative z-10 flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl border-l border-slate-200 motion-safe:transition-transform duration-200"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <MarketplaceLogo platform={connection.platform} size="md" />
            <div className="min-w-0">
              <h2
                id="marketplace-settings-title"
                className="text-base font-semibold text-slate-900 truncate"
              >
                {PLATFORM_TITLES[connection.platform]}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {connection.account_label} · {isLive ? 'Live Store' : 'Practice Mode'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings drawer"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Drawer Tabs */}
        <div className="flex items-center gap-1 border-b border-slate-200 bg-slate-50/70 px-5 pt-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab('general');
              setEditingTemplate(null);
            }}
            className={`min-h-[44px] sm:min-h-[38px] border-b-2 px-3.5 text-xs font-semibold transition-colors ${
              activeTab === 'general'
                ? 'border-emerald-600 text-emerald-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            General Settings
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('templates')}
            className={`inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 border-b-2 px-3.5 text-xs font-semibold transition-colors ${
              activeTab === 'templates'
                ? 'border-emerald-600 text-emerald-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span>Selling Templates</span>
            <span className="rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 tabular-nums">
              {channelTemplates.length}
            </span>
          </button>
        </div>

        {activeTab === 'general' ? (
          <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
              {validationError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
                  {validationError}
                </div>
              )}

              {connection.platform === 'ebay' && (() => {
              const d = draft as EbayChannelSettings;
              const fulfillmentOptions = ebayPolicies?.fulfillmentPolicies ?? [
                {id: 'default-tracked-singles', name: 'Tracked Singles & PWE Default'},
                {id: 'ebay-expedited-parcel', name: 'Expedited Parcel (High-Value)'},
              ];
              const paymentOptions = ebayPolicies?.paymentPolicies ?? [
                {id: 'default-managed-payments', name: 'eBay Managed Payments (Immediate Pay)'},
              ];
              const returnOptions = ebayPolicies?.returnPolicies ?? [
                {id: 'default-30-day-returns', name: '30-Day Buyer-Paid Returns'},
                {id: 'ebay-no-returns', name: 'No Returns Accepted (Final Sale)'},
              ];

              return (
                <>
                  <section className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Business Policies
                        </h3>
                        {ebayPolicies?.source === 'live_ebay' && (
                          <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            Synced from eBay
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={policiesLoading}
                        onClick={() => void handleRefreshEbayPolicies()}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${policiesLoading ? 'animate-spin' : ''}`} />
                        <span>{policiesLoading ? 'Syncing...' : 'Refresh from eBay'}</span>
                      </button>
                    </div>
                    {policiesNote && (
                      <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                        {policiesNote}
                      </p>
                    )}
                    <div className="space-y-2.5">
                      <label className="block text-xs font-medium text-slate-700">
                        Fulfillment (Shipping) Policy
                        <select
                          value={d.fulfillmentPolicyId}
                          onChange={(e) => setDraft({...d, fulfillmentPolicyId: e.target.value})}
                          className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                        >
                          {fulfillmentOptions.map((o) => (
                            <option key={o.id} value={o.id}>{o.name}</option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Payment Policy
                        <select
                          value={d.paymentPolicyId}
                          onChange={(e) => setDraft({...d, paymentPolicyId: e.target.value})}
                          className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                        >
                          {paymentOptions.map((o) => (
                            <option key={o.id} value={o.id}>{o.name}</option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Return Policy
                        <select
                          value={d.returnPolicyId}
                          onChange={(e) => setDraft({...d, returnPolicyId: e.target.value})}
                          className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                        >
                          {returnOptions.map((o) => (
                            <option key={o.id} value={o.id}>{o.name}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </section>

                  <section className="space-y-3 pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Listing Defaults
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block text-xs font-medium text-slate-700">
                        Marketplace Site
                        <select
                          value={d.marketplaceSite}
                          onChange={(e) => {
                            const nextSite = e.target.value as EbayChannelSettings['marketplaceSite'];
                            setDraft({
                              ...d,
                              marketplaceSite: nextSite,
                            });
                            if (connection.mode === 'live') {
                              void syncEbayPolicies(nextSite);
                            }
                          }}
                          className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                        >
                          <option value="ebay.ca">eBay Canada (ebay.ca)</option>
                          <option value="ebay.com">eBay US (ebay.com)</option>
                          <option value="ebay.co.uk">eBay UK (ebay.co.uk)</option>
                          <option value="ebay.com.au">eBay Australia (ebay.com.au)</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Default Category Mapping
                        <select
                          value={d.defaultCategory}
                          onChange={(e) =>
                            setDraft({
                              ...d,
                              defaultCategory: e.target.value as EbayChannelSettings['defaultCategory'],
                            })
                          }
                          className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                        >
                          <option value="ccg_singles">CCG Individual Cards</option>
                          <option value="sports_cards">Sports Trading Cards</option>
                          <option value="sealed_tcg">Sealed TCG Products</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Listing Format
                        <input
                          type="text"
                          readOnly
                          value="Fixed Price (Good 'Til Cancelled)"
                          className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-600"
                        />
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Condition Mapping Rules
                        <select
                          value={d.conditionMapping}
                          onChange={(e) =>
                            setDraft({
                              ...d,
                              conditionMapping: e.target.value as EbayChannelSettings['conditionMapping'],
                            })
                          }
                          className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                        >
                          <option value="standard_tcg">Standard TCG (NM / LP / MP / HP / DMG)</option>
                          <option value="raw_and_graded">Raw + Graded (PSA / BGS / CGC)</option>
                        </select>
                      </label>
                    </div>
                  </section>

                  <section className="space-y-3 pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Inventory &amp; Fulfillment
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block text-xs font-medium text-slate-700">
                        Default Merchant Location
                        <input
                          type="text"
                          value={d.merchantLocationKey}
                          onChange={(e) => setDraft({...d, merchantLocationKey: e.target.value})}
                          className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                        />
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Handling Time (Business Days)
                        <input
                          type="number"
                          min={0}
                          max={30}
                          value={d.handlingTimeDays}
                          onChange={(e) =>
                            setDraft({...d, handlingTimeDays: Number(e.target.value) || 0})
                          }
                          className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs tabular-nums text-slate-800 focus:border-emerald-600 focus:outline-none"
                        />
                      </label>
                    </div>

                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Enable Best Offer on listings</span>
                      <input
                        type="checkbox"
                        checked={d.bestOfferEnabled}
                        onChange={(e) => setDraft({...d, bestOfferEnabled: e.target.checked})}
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>

                    {d.bestOfferEnabled && (
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block text-xs font-medium text-slate-700">
                          Auto-Accept (% of list)
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={d.bestOfferAutoAcceptPct}
                            onChange={(e) =>
                              setDraft({
                                ...d,
                                bestOfferAutoAcceptPct: Number(e.target.value) || 90,
                              })
                            }
                            className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs tabular-nums text-slate-800 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                        <label className="block text-xs font-medium text-slate-700">
                          Auto-Decline (% of list)
                          <input
                            type="number"
                            min={1}
                            max={99}
                            value={d.bestOfferAutoDeclinePct}
                            onChange={(e) =>
                              setDraft({
                                ...d,
                                bestOfferAutoDeclinePct: Number(e.target.value) || 70,
                              })
                            }
                            className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs tabular-nums text-slate-800 focus:border-emerald-600 focus:outline-none"
                          />
                        </label>
                      </div>
                    )}
                  </section>

                  <section className="space-y-2.5 pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Sync Rules
                    </h3>
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Auto-delist when sold out elsewhere</span>
                      <input
                        type="checkbox"
                        checked={d.autoDelistOnSale}
                        onChange={(e) => setDraft({...d, autoDelistOnSale: e.target.checked})}
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Apply channel price &amp; fee markup rules</span>
                      <input
                        type="checkbox"
                        checked={d.applyPriceRules}
                        onChange={(e) => setDraft({...d, applyPriceRules: e.target.checked})}
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                    {onOpenPriceRules && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenPriceRules();
                        }}
                        className="text-xs font-semibold text-emerald-700 hover:underline"
                      >
                        Configure eBay fee &amp; markup rules →
                      </button>
                    )}
                  </section>
                </>
              );
            })()}

            {connection.platform === 'shopify' && (() => {
              const d = draft as ShopifyChannelSettings;
              return (
                <>
                  <section className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Store &amp; Location
                    </h3>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Inventory Location
                      <input
                        type="text"
                        value={d.defaultLocationName}
                        onChange={(e) => setDraft({...d, defaultLocationName: e.target.value})}
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Publish to Online Store sales channel</span>
                      <input
                        type="checkbox"
                        checked={d.onlineStoreEnabled}
                        onChange={(e) => setDraft({...d, onlineStoreEnabled: e.target.checked})}
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                  </section>

                  <section className="space-y-3 pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Product Defaults
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block text-xs font-medium text-slate-700">
                        Default Product Type
                        <input
                          type="text"
                          value={d.defaultProductType}
                          onChange={(e) => setDraft({...d, defaultProductType: e.target.value})}
                          className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                        />
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Vendor
                        <input
                          type="text"
                          value={d.vendor}
                          onChange={(e) => setDraft({...d, vendor: e.target.value})}
                          className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                        />
                      </label>
                    </div>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Publish Status
                      <select
                        value={d.publishStatus}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            publishStatus: e.target.value as ShopifyChannelSettings['publishStatus'],
                          })
                        }
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      >
                        <option value="active">Active (Live on storefront)</option>
                        <option value="draft">Draft (Review before publishing)</option>
                      </select>
                    </label>
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-slate-700">Auto-Tagging Rules</div>
                      <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2 text-xs text-slate-700 cursor-pointer">
                        <span>Tag with Game (e.g. Pokémon, Magic)</span>
                        <input
                          type="checkbox"
                          checked={d.autoTagGame}
                          onChange={(e) => setDraft({...d, autoTagGame: e.target.checked})}
                          className="h-4 w-4 accent-emerald-600"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2 text-xs text-slate-700 cursor-pointer">
                        <span>Tag with Set Name</span>
                        <input
                          type="checkbox"
                          checked={d.autoTagSet}
                          onChange={(e) => setDraft({...d, autoTagSet: e.target.checked})}
                          className="h-4 w-4 accent-emerald-600"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2 text-xs text-slate-700 cursor-pointer">
                        <span>Tag with Finish (Holo, Foil, Etched)</span>
                        <input
                          type="checkbox"
                          checked={d.autoTagFinish}
                          onChange={(e) => setDraft({...d, autoTagFinish: e.target.checked})}
                          className="h-4 w-4 accent-emerald-600"
                        />
                      </label>
                    </div>
                  </section>

                  <section className="space-y-3 pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Pricing &amp; Tax
                    </h3>
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Include Compare-at Price</span>
                      <input
                        type="checkbox"
                        checked={d.useCompareAtPrice}
                        onChange={(e) => setDraft({...d, useCompareAtPrice: e.target.checked})}
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Charge tax on trading card products</span>
                      <input
                        type="checkbox"
                        checked={d.chargeTax}
                        onChange={(e) => setDraft({...d, chargeTax: e.target.checked})}
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      SKU Format
                      <select
                        value={d.skuFormat}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            skuFormat: e.target.value as ShopifyChannelSettings['skuFormat'],
                          })
                        }
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      >
                        <option value="game_set_num_finish">GAME-SET-NUMBER-FINISH</option>
                        <option value="custom_sku">Use DeckLedger Internal SKU</option>
                      </select>
                    </label>
                  </section>
                </>
              );
            })()}

            {connection.platform === 'square' && (() => {
              const d = draft as SquareChannelSettings;
              return (
                <>
                  <section className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      POS Location
                    </h3>
                    <label className="block text-xs font-medium text-slate-700">
                      Target Retail Location
                      <input
                        type="text"
                        value={d.posLocationName}
                        onChange={(e) => setDraft({...d, posLocationName: e.target.value})}
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                    </label>
                  </section>

                  <section className="space-y-3 pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Catalog Mapping
                    </h3>
                    <label className="block text-xs font-medium text-slate-700">
                      Default POS Category
                      <input
                        type="text"
                        value={d.defaultCategory}
                        onChange={(e) => setDraft({...d, defaultCategory: e.target.value})}
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Show synced cards in Square POS register</span>
                      <input
                        type="checkbox"
                        checked={d.posVisible}
                        onChange={(e) => setDraft({...d, posVisible: e.target.checked})}
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Apply default retail tax rate</span>
                      <input
                        type="checkbox"
                        checked={d.chargeTax}
                        onChange={(e) => setDraft({...d, chargeTax: e.target.checked})}
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                  </section>

                  <section className="space-y-3 pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Order Sync
                    </h3>
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Auto-deduct inventory on in-person sale</span>
                      <input
                        type="checkbox"
                        checked={d.autoDeductOnInPersonSale}
                        onChange={(e) =>
                          setDraft({...d, autoDeductOnInPersonSale: e.target.checked})
                        }
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Restock inventory automatically on refund/return</span>
                      <input
                        type="checkbox"
                        checked={d.restockOnRefund}
                        onChange={(e) => setDraft({...d, restockOnRefund: e.target.checked})}
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                  </section>
                </>
              );
            })()}

            {connection.platform === 'wix' && (() => {
              const d = draft as WixChannelSettings;
              return (
                <>
                  <section className="space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Storefront &amp; Inventory
                    </h3>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Store Collection
                      <input
                        type="text"
                        value={d.defaultCollection}
                        onChange={(e) => setDraft({...d, defaultCollection: e.target.value})}
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Track stock quantity in Wix Stores</span>
                      <input
                        type="checkbox"
                        checked={d.trackInventory}
                        onChange={(e) => setDraft({...d, trackInventory: e.target.checked})}
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Storefront Visibility
                      <select
                        value={d.visibility}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            visibility: e.target.value as WixChannelSettings['visibility'],
                          })
                        }
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      >
                        <option value="visible">Visible on storefront</option>
                        <option value="hidden">Hidden until reviewed</option>
                      </select>
                    </label>
                  </section>

                  <section className="space-y-3 pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Shipping &amp; Fulfillment
                    </h3>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Package &amp; Weight Profile
                      <select
                        value={d.packageProfile}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            packageProfile: e.target.value as WixChannelSettings['packageProfile'],
                          })
                        }
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      >
                        <option value="single_card_envelope">Single Card Toploader (25g)</option>
                        <option value="graded_slab_mailer">Graded Slab Bubble Mailer (110g)</option>
                        <option value="sealed_box">Sealed Booster Box / Bundle (650g)</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Fulfillment Status Mapping
                      <select
                        value={d.fulfillmentStatusMapping}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            fulfillmentStatusMapping: e.target
                              .value as WixChannelSettings['fulfillmentStatusMapping'],
                          })
                        }
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      >
                        <option value="auto_fulfilled_on_ship">
                          Mark Fulfilled in Wix when packed in DeckLedger
                        </option>
                        <option value="manual_fulfillment">Manual fulfillment in Wix</option>
                      </select>
                    </label>
                  </section>
                </>
              );
            })()}
          </div>

          <div className="sticky bottom-0 flex items-center justify-end gap-2.5 border-t border-slate-200 bg-white px-5 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{saving ? 'Saving...' : 'Save Settings'}</span>
            </button>
          </div>
        </form>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
              {!editingTemplate ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        {PLATFORM_NAMES[connection.platform]} Selling Templates
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Configure default titles, descriptions, tags, and notes for{' '}
                        {PLATFORM_NAMES[connection.platform]} listings.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={openNewTemplate}
                      className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>New {PLATFORM_NAMES[connection.platform]} Template</span>
                    </button>
                  </div>

                  {channelTemplates.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center space-y-3">
                      <p className="text-sm font-semibold text-slate-800">
                        No {PLATFORM_NAMES[connection.platform]} templates yet
                      </p>
                      <p className="text-xs text-slate-500 max-w-sm mx-auto">
                        Create a reusable template with card placeholders so every{' '}
                        {PLATFORM_NAMES[connection.platform]} listing formats titles and descriptions
                        automatically.
                      </p>
                      <button
                        type="button"
                        onClick={openNewTemplate}
                        className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>+ New {PLATFORM_NAMES[connection.platform]} Template</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {channelTemplates.map((tpl) => (
                        <div
                          key={tpl.id}
                          className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-semibold text-slate-900">
                                  {tpl.name}
                                </span>
                                {tpl.is_default && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                    <Star className="h-3 w-3 fill-emerald-600 text-emerald-600" />
                                    <span>Default</span>
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-500 mt-1 break-all">
                                {tpl.title_template}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setTemplateError(null);
                                setEditingTemplate(tpl);
                              }}
                              className="inline-flex min-h-[36px] items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Edit
                            </button>
                            {!tpl.is_default && (
                              <button
                                type="button"
                                onClick={() => {
                                  void onSetDefaultTemplate(tpl);
                                  onNotify?.(`"${tpl.name}" set as default.`, 'success');
                                }}
                                className="inline-flex min-h-[36px] items-center rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                              >
                                Set Default
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDuplicateTemplate(tpl)}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <Copy className="h-3.5 w-3.5" />
                              <span>Duplicate</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void onDeleteTemplate(tpl.id);
                                onNotify?.(`Deleted "${tpl.name}".`, 'info');
                              }}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50 ml-auto"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-4">
                  {templateError && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
                      {templateError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block text-xs font-medium text-slate-700">
                      Template Name
                      <input
                        type="text"
                        value={editingTemplate.name}
                        onChange={(e) =>
                          setEditingTemplate({...editingTemplate, name: e.target.value})
                        }
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-700 cursor-pointer self-end min-h-[44px] sm:min-h-[38px]">
                      <span>Set as default for {PLATFORM_NAMES[connection.platform]}</span>
                      <input
                        type="checkbox"
                        checked={editingTemplate.is_default}
                        onChange={(e) =>
                          setEditingTemplate({...editingTemplate, is_default: e.target.checked})
                        }
                        className="h-4 w-4 accent-emerald-600"
                      />
                    </label>
                  </div>

                  {/* Click-to-insert dynamic card placeholders */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                        <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                        <span>Insert Card Placeholder (into {activeTemplateField})</span>
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {LISTING_MERGE_TOKENS.map((token) => (
                        <button
                          key={token}
                          type="button"
                          onClick={() => insertTokenAtCursor(token)}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-mono text-slate-700 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-800 transition-colors"
                        >
                          {token}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="block text-xs font-medium text-slate-700">
                    <div className="flex items-center justify-between">
                      <span>Listing Title Format</span>
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        Max {editingTemplate.max_title_length} chars
                      </span>
                    </div>
                    <input
                      ref={titleInputRef}
                      type="text"
                      value={editingTemplate.title_template}
                      onFocus={() => setActiveTemplateField('title')}
                      onChange={(e) =>
                        setEditingTemplate({...editingTemplate, title_template: e.target.value})
                      }
                      className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                    />
                  </label>

                  <label className="block text-xs font-medium text-slate-700">
                    Description / HTML Body
                    <textarea
                      ref={descInputRef}
                      rows={5}
                      value={editingTemplate.description_template}
                      onFocus={() => setActiveTemplateField('description')}
                      onChange={(e) =>
                        setEditingTemplate({
                          ...editingTemplate,
                          description_template: e.target.value,
                        })
                      }
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block text-xs font-medium text-slate-700">
                      Default Tags
                      <input
                        ref={tagsInputRef}
                        type="text"
                        value={editingTemplate.tags_template}
                        onFocus={() => setActiveTemplateField('tags')}
                        onChange={(e) =>
                          setEditingTemplate({...editingTemplate, tags_template: e.target.value})
                        }
                        placeholder="e.g. {{game}}, {{set_name}}, {{finish}}"
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Category / Collection
                      <input
                        type="text"
                        value={String(editingTemplate.category_config?.default_category ?? '')}
                        onChange={(e) =>
                          setEditingTemplate({
                            ...editingTemplate,
                            category_config: {
                              ...(editingTemplate.category_config ?? {}),
                              default_category: e.target.value,
                            },
                          })
                        }
                        placeholder="e.g. Trading Card Singles"
                        className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                      />
                    </label>
                  </div>

                  <label className="block text-xs font-medium text-slate-700">
                    Shipping &amp; Return Note
                    <input
                      type="text"
                      value={String(editingTemplate.shipping_config?.handling_note ?? '')}
                      onChange={(e) =>
                        setEditingTemplate({
                          ...editingTemplate,
                          shipping_config: {
                            ...(editingTemplate.shipping_config ?? {}),
                            handling_note: e.target.value,
                          },
                        })
                      }
                      placeholder="e.g. Ships sleeved in a toploader within 1 business day"
                      className="mt-1 w-full min-h-[44px] sm:min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                    />
                  </label>

                  {/* Live Preview */}
                  {renderedTemplatePreview && (
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-800">Live Preview</span>
                        {inventoryItems.length > 0 && (
                          <select
                            value={previewCard.id}
                            onChange={(e) => setPreviewCardId(e.target.value)}
                            aria-label="Sample card for preview"
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-700"
                          >
                            {inventoryItems.slice(0, 12).map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.title} ({item.condition})
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5">
                        <p className="text-xs font-semibold text-slate-900">
                          {renderedTemplatePreview.title}
                        </p>
                        <p className="text-[11px] text-slate-600 whitespace-pre-line">
                          {renderedTemplatePreview.description}
                        </p>
                        {renderedTemplatePreview.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {renderedTemplatePreview.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="sticky bottom-0 flex items-center justify-end gap-2.5 border-t border-slate-200 bg-white px-5 py-3.5">
              {editingTemplate ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTemplate(null);
                      setTemplateError(null);
                    }}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Back to Templates
                  </button>
                  <button
                    type="button"
                    disabled={savingTemplate}
                    onClick={() => void handleSaveTemplateDraft()}
                    className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {savingTemplate && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{savingTemplate ? 'Saving...' : 'Save Template'}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Done
                </button>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
