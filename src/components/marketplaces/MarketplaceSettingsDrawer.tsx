import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {PriceRulePreviewStrip} from '@/src/components/pricing/PriceRulePreviewStrip';
import {MarketplaceLogo} from '@/src/components/ui/MarketplaceLogo';
import {getFocusableElements, handleToastAwareTab} from '@/src/components/ui/toastFocus';
import {
  buildCardmarketInventoryCsv,
  buildTcgplayerInventoryCsv,
  downloadCsvFile,
} from '@/src/lib/marketplaces/csvExport';
import {
  countListingsInPeriod,
  type ListingLimitPeriod,
} from '@/src/lib/marketplaces/listingLimits';
import {
  getDefaultMarketplaceSettings,
  readLocalMarketplaceSettings,
  type CardmarketChannelSettings,
  type EbayBusinessPoliciesPayload,
  type EbayChannelSettings,
  type ManaPoolChannelSettings,
  type MarketplaceChannelSettings,
  type ShopifyChannelSettings,
  type SquareChannelSettings,
  type TcgplayerChannelSettings,
  type WixChannelSettings,
  type WooCommerceChannelSettings,
} from '@/src/lib/marketplaces/settings';
import {SessionExpiredError, fetchWithAuth} from '@/src/lib/supabaseClient';
import {
  SUPPORTED_CURRENCIES,
  formatMoney,
  normalizeCurrency,
  type SupportedCurrency,
} from '@/src/lib/currency';
import {formatRoundingModeLabel} from '@/src/lib/merchantLabels';
import {
  buildPreviewBrackets,
  buildPriceRulePreview,
  createRepricingRuleEvaluator,
} from '@/src/lib/pricing/priceRulePreview';
import {buildDefaultTemplateForPlatform} from '@/src/lib/templates/defaults';
import {
  inventoryItemToTemplateInput,
  LISTING_MERGE_TOKENS,
  renderListingTemplate,
} from '@/src/lib/templates/renderer';
import {hasShopifyMetaobjectScopes} from '@/src/lib/marketplaces/settings';
import type {
  InventoryItem,
  ListingTemplate,
  MarketplaceConnectionSafe,
  MarketplaceListing,
  MarketplacePlatform,
  PlatformFeeConfig,
  RepricingRoundingMode,
  RepricingRule,
  RepricingStrategy,
} from '@/src/types/domain';

interface MarketplaceSettingsDrawerProps {
  open: boolean;
  orgId: string;
  connection: MarketplaceConnectionSafe | null;
  templates: ListingTemplate[];
  inventoryItems: InventoryItem[];
  listings?: MarketplaceListing[];
  repricingRules?: RepricingRule[];
  onClose: () => void;
  onSave: (connection: MarketplaceConnectionSafe, settings: MarketplaceChannelSettings) => Promise<void>;
  onSaveTemplate: (template: ListingTemplate) => Promise<void>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
  onSetDefaultTemplate: (template: ListingTemplate) => Promise<void>;
  onSaveRepricingRule?: (rule: RepricingRule) => Promise<void>;
  onDeleteRepricingRule?: (ruleId: string) => Promise<void>;
  feeConfig?: PlatformFeeConfig;
  onUpdateFeeConfig?: (cfg: PlatformFeeConfig) => Promise<void>;
  onReconnect?: (platform: MarketplacePlatform) => void;
  onOpenPriceRules?: () => void;
  connections?: MarketplaceConnectionSafe[];
  onSwitchConnection?: (connection: MarketplaceConnectionSafe) => void;
  onNotify?: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const PLATFORM_NAMES: Record<MarketplacePlatform, string> = {
  ebay: 'eBay',
  shopify: 'Shopify',
  square: 'Square',
  wix: 'Wix',
  mana_pool: 'Mana Pool',
  woocommerce: 'WooCommerce',
  tcgplayer: 'TCGplayer',
  cardmarket: 'Cardmarket',
};

const PLATFORM_TITLES: Record<MarketplacePlatform, string> = {
  ebay: 'eBay Settings',
  shopify: 'Shopify Settings',
  square: 'Square POS Settings',
  wix: 'Wix Store Settings',
  mana_pool: 'Mana Pool Settings',
  woocommerce: 'WooCommerce Settings',
  tcgplayer: 'TCGplayer Settings',
  cardmarket: 'Cardmarket Settings',
};

const SETTINGS_TABS = [
  {id: 'connection', label: 'Connection & Policies'},
  {id: 'listing', label: 'Listing & Sync'},
  {id: 'pricing', label: 'Pricing & Fees'},
  {id: 'templates', label: 'Templates'},
] as const;

const RULE_ROUNDING_PLAIN_LABELS: Record<RepricingRoundingMode, string> = {
  charm: 'round to .99 or .49',
  quarter: 'round to .25 or .50',
  nearest_dollar: 'round to the nearest dollar',
  exact: 'no rounding',
};

function describeRuleFormula(rule: RepricingRule, currency: SupportedCurrency): string {
  const adjustment = Number.isFinite(Number(rule.adjustment_value))
    ? Number(rule.adjustment_value)
    : 0;
  const money = (value: number) =>
    formatMoney(value, currency) ?? `${currency} ${value.toFixed(2)}`;
  let priceExpression = 'market price';
  switch (rule.strategy) {
    case 'pct_above':
    case 'markup_percent':
      priceExpression = `market price + ${adjustment}%`;
      break;
    case 'pct_below':
    case 'undercut_percent':
      priceExpression = `market price - ${adjustment}%`;
      break;
    case 'flat_above':
      priceExpression = `market price + ${money(adjustment)}`;
      break;
    case 'flat_below':
      priceExpression = `market price - ${money(adjustment)}`;
      break;
    case 'fee_offset':
      priceExpression = `market price, then adjusted to keep ${adjustment}% after fees`;
      break;
    case 'margin_floor':
      priceExpression = `price that keeps at least ${adjustment}% margin`;
      break;
    case 'match_market':
    default:
      priceExpression = 'market price';
      break;
  }
  const parts = [`List price = ${priceExpression}`];
  if (Number(rule.floor_price) > 0) {
    parts.push(`never below ${money(Number(rule.floor_price))}`);
  }
  if (Number(rule.min_margin_percent) > 0) {
    parts.push(`keep at least ${Number(rule.min_margin_percent)}% margin`);
  }
  const rounding = rule.rounding_mode ?? 'exact';
  parts.push(RULE_ROUNDING_PLAIN_LABELS[rounding] ?? formatRoundingModeLabel(rounding));
  return parts.join(', ');
}

const EBAY_SITE_TO_MARKETPLACE_ID: Record<EbayChannelSettings['marketplaceSite'], string> = {
  'ebay.ca': 'EBAY_CA',
  'ebay.com': 'EBAY_US',
  'ebay.co.uk': 'EBAY_GB',
  'ebay.com.au': 'EBAY_AU',
};

const CONTROL_CLASS =
  'h-[44px] sm:h-[40px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs leading-normal text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15 motion-safe:transition-colors';

const INPUT_CLASS = `mt-1.5 w-full ${CONTROL_CLASS}`;
const UNIT_SELECT_CLASS = `${CONTROL_CLASS} w-24 min-w-[88px] shrink-0`;
const DIMENSION_UNIT_CLASS = `${CONTROL_CLASS} mt-1.5 w-full sm:w-24`;

const BUTTON_BASE_CLASS =
  'inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 transition-colors whitespace-nowrap disabled:opacity-50';
const PRIMARY_BUTTON_CLASS = `${BUTTON_BASE_CLASS} bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 focus-visible:ring-emerald-500/40`;
const SECONDARY_BUTTON_CLASS = `${BUTTON_BASE_CLASS} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 focus-visible:ring-emerald-500/40`;
const SOFT_BUTTON_CLASS = `${BUTTON_BASE_CLASS} border border-emerald-200 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-100 focus-visible:ring-emerald-500/40`;
const DANGER_BUTTON_CLASS = `${BUTTON_BASE_CLASS} border border-red-200 bg-white text-red-700 hover:bg-red-50 focus-visible:ring-red-500/40`;
const COMPACT_SECONDARY_BUTTON_CLASS =
  'inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition-colors whitespace-nowrap disabled:opacity-50';
const COMPACT_SOFT_BUTTON_CLASS =
  'inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition-colors whitespace-nowrap disabled:opacity-50';
const COMPACT_DANGER_BUTTON_CLASS =
  'inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40 transition-colors whitespace-nowrap disabled:opacity-50';

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex w-full items-center justify-between gap-4 rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-2.5">
      <div className="min-w-0">
        <p className="text-xs font-medium text-slate-800">{label}</p>
        {description && <p className="text-xs text-slate-500 mt-0.5">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/30"
      >
        <span
          aria-hidden="true"
          className={`relative inline-flex h-6 w-11 items-center rounded-full border-2 border-transparent motion-safe:transition-colors duration-200 ${
            checked ? 'bg-emerald-600' : 'bg-slate-300'
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 motion-safe:transition duration-200 ${
              checked ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </span>
      </button>
    </div>
  );
}

function SettingsSectionCard({
  title,
  subtitle,
  pill,
  action,
  status,
  children,
}: {
  title: string;
  subtitle: string;
  pill?: string;
  action?: ReactNode;
  status?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            {pill && (
              <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                {pill}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>
        {action}
      </div>
      {status && (
        <div className="rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
          {status}
        </div>
      )}
      {children}
    </section>
  );
}

function SettingsFieldGrid({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 ${className ?? ''}`}>{children}</div>
  );
}

const LEGACY_DIALOG_STACK: string[] = [];
let LEGACY_DIALOG_OVERFLOW: string | null = null;
let LEGACY_DIALOG_SEQ = 0;

function useLegacyDialog(
  open: boolean,
  dialogRef: {current: HTMLElement | null},
  onClose: () => void,
  canClose = true,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const canCloseRef = useRef(canClose);
  canCloseRef.current = canClose;
  const idRef = useRef('');
  if (!idRef.current) idRef.current = `legacy-dialog-${++LEGACY_DIALOG_SEQ}`;

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const previousFocus =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const id = idRef.current;
    if (typeof document !== 'undefined') {
      if (LEGACY_DIALOG_STACK.length === 0) {
        LEGACY_DIALOG_OVERFLOW = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
      }
      LEGACY_DIALOG_STACK.push(id);
    }
    const getFocusable = () => getFocusableElements(dialog);
    const timer = window.setTimeout(() => {
      if (!dialog) return;
      const focusables = getFocusable();
      (focusables[0] ?? dialog).focus({preventScroll: true});
    }, 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (LEGACY_DIALOG_STACK[LEGACY_DIALOG_STACK.length - 1] !== id) return;
      if (event.key === 'Escape') {
        if (!canCloseRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      handleToastAwareTab(event, dialog, getFocusable);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      const index = LEGACY_DIALOG_STACK.lastIndexOf(id);
      if (index >= 0) LEGACY_DIALOG_STACK.splice(index, 1);
      if (LEGACY_DIALOG_STACK.length === 0 && typeof document !== 'undefined') {
        document.body.style.overflow = LEGACY_DIALOG_OVERFLOW ?? '';
        LEGACY_DIALOG_OVERFLOW = null;
      }
      previousFocus?.focus({preventScroll: true});
    };
  }, [open, dialogRef]);
}

export function MarketplaceSettingsDrawer({
  open,
  orgId,
  connection,
  templates,
  inventoryItems,
  listings = [],
  repricingRules = [],
  onClose,
  onSave,
  onSaveTemplate,
  onDeleteTemplate,
  onSetDefaultTemplate,
  onSaveRepricingRule,
  onDeleteRepricingRule,
  feeConfig,
  onUpdateFeeConfig,
  onReconnect,
  onOpenPriceRules,
  connections,
  onSwitchConnection,
  onNotify,
}: MarketplaceSettingsDrawerProps) {
  const [ruleNameDraft, setRuleNameDraft] = useState('');
  const [ruleStrategyDraft, setRuleStrategyDraft] = useState<RepricingStrategy>('pct_above');
  const [ruleAdjDraft, setRuleAdjDraft] = useState('10');
  const [ruleFloorDraft, setRuleFloorDraft] = useState('0.99');
  const [ruleMinMarginDraft, setRuleMinMarginDraft] = useState('15');
  const [ruleRoundingDraft, setRuleRoundingDraft] = useState<RepricingRoundingMode>('charm');
  const [ruleAutoApplyDraft, setRuleAutoApplyDraft] = useState(false);
  const [savingRule, setSavingRule] = useState(false);

  const channelRuleCurrency = normalizeCurrency(feeConfig?.currency, 'USD');
  const channelRulePreview = useMemo(() => {
    if (!connection) {
      return buildPriceRulePreview({
        evaluate: (marketPrice) => ({calculatedPrice: marketPrice}),
        currency: channelRuleCurrency,
      });
    }
    const draftRule: RepricingRule = {
      id: 'preview-rule',
      org_id: orgId,
      name: ruleNameDraft.trim() || 'Preview Rule',
      platform: connection.platform,
      platforms: [connection.platform],
      category: null,
      condition_filter: null,
      language_filter: 'ALL',
      min_market_price: null,
      max_market_price: null,
      skip_non_english: true,
      strategy: ruleStrategyDraft,
      adjustment_value: Number(ruleAdjDraft) || 0,
      min_margin_percent: Math.max(0, Number(ruleMinMarginDraft) || 0),
      floor_price: Math.max(0, Number(ruleFloorDraft) || 0),
      ceiling_price: null,
      rounding_mode: ruleRoundingDraft,
      priority: 50,
      auto_apply: ruleAutoApplyDraft,
      is_active: true,
      created_at: '',
      updated_at: '',
    };
    const brackets = buildPreviewBrackets([
      {id: 'floor', label: 'Min floor', value: Math.max(0, Number(ruleFloorDraft) || 0) || null},
    ]);
    return buildPriceRulePreview({
      evaluate: createRepricingRuleEvaluator({
        rule: draftRule,
        platform: connection.platform,
        feeConfigs: feeConfig ? [feeConfig] : [],
        currency: channelRuleCurrency,
      }),
      currency: channelRuleCurrency,
      brackets,
    });
  }, [
    connection,
    orgId,
    feeConfig,
    channelRuleCurrency,
    ruleNameDraft,
    ruleStrategyDraft,
    ruleAdjDraft,
    ruleFloorDraft,
    ruleMinMarginDraft,
    ruleRoundingDraft,
    ruleAutoApplyDraft,
  ]);
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] = useState<string | null>(null);
  const [confirmDeleteRuleId, setConfirmDeleteRuleId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'connection' | 'listing' | 'pricing' | 'templates'>(
    'connection',
  );
  const [addRuleOpen, setAddRuleOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [draft, setDraft] = useState<MarketplaceChannelSettings | null>(null);
  const [savedDraft, setSavedDraft] = useState<MarketplaceChannelSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useLegacyDialog(open, dialogRef, onClose, !saving);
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
      setSavedDraft(null);
      setValidationError(null);
      setPoliciesNote(null);
      setEditingTemplate(null);
      setTemplateError(null);
      setActiveTab('connection');
      setAddRuleOpen(false);
      setEditingRuleId(null);
      return;
    }
    const base = getDefaultMarketplaceSettings(connection.platform);
    const local = readLocalMarketplaceSettings(orgId, connection.platform);
    const existing = connection.settings ?? local;
    const nextDraft = {...base, ...existing} as MarketplaceChannelSettings;
    setDraft(nextDraft);
    setSavedDraft(nextDraft);
    setValidationError(null);
    setPoliciesNote(null);
    setEditingTemplate(null);
    setTemplateError(null);
    setActiveTab('connection');
    setAddRuleOpen(false);
    setEditingRuleId(null);
    setRuleNameDraft('');
    setRuleStrategyDraft('pct_above');
    setRuleAdjDraft('10');
    setRuleFloorDraft('0.99');
    setRuleMinMarginDraft('15');
    setRuleRoundingDraft('charm');
    setRuleAutoApplyDraft(false);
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

  const syncEbayPolicies = async (site: EbayChannelSettings['marketplaceSite']) => {
    setPoliciesLoading(true);
    setPoliciesNote(null);
    try {
      const res = await fetchWithAuth('/api/marketplaces/ebay/policies', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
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
    } catch (err) {
      setPoliciesNote(
        err instanceof SessionExpiredError
          ? err.message
          : 'Could not reach eBay right now. Using saved presets.',
      );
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

  const isDirty = Boolean(
    savedDraft && JSON.stringify(draft) !== JSON.stringify(savedDraft),
  );

  const handleCancelChanges = () => {
    if (isDirty && savedDraft) {
      setDraft(savedDraft);
      setValidationError(null);
      return;
    }
    onClose();
  };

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
      if (!d.merchantLocationKey.trim()) {
        setValidationError('Please enter a default merchant location key.');
        return;
      }
      if (!(Number(d.packageWeightValue) > 0)) {
        setValidationError('Package weight must be greater than zero.');
        return;
      }
      if (![d.packageLength, d.packageWidth, d.packageHeight].every((value) => Number(value) > 0)) {
        setValidationError('Package length, width, and height must be greater than zero.');
        return;
      }
      if (
        d.bestOfferEnabled &&
        (d.bestOfferAutoAcceptPct <= d.bestOfferAutoDeclinePct ||
          d.bestOfferAutoAcceptPct > 100 ||
          d.bestOfferAutoDeclinePct < 10)
      ) {
        setValidationError(
          'Best Offer auto-accept must be higher than auto-decline (between 10% and 100%).',
        );
        return;
      }
    }

    if (connection.platform === 'shopify') {
      const d = draft as ShopifyChannelSettings;
      if (!d.defaultLocationName.trim() || !d.defaultProductType.trim()) {
        setValidationError('Default location and product type are required.');
        return;
      }
    }

    if (connection.platform === 'square') {
      const d = draft as SquareChannelSettings;
      if (!d.posLocationName.trim() || !d.defaultCategory.trim()) {
        setValidationError('POS location and default category are required.');
        return;
      }
    }

    if (connection.platform === 'wix') {
      const d = draft as WixChannelSettings;
      if (!d.defaultCollection.trim()) {
        setValidationError('Please enter a default Wix store collection.');
        return;
      }
    }

    if (draft.listingLimitEnabled) {
      const cap = Number(draft.listingLimitCount ?? 0);
      if (!Number.isFinite(cap) || cap < 1) {
        setValidationError('Maximum listings must be at least 1 when listing limits are enabled.');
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
    try {
      await onSaveTemplate({
        ...tpl,
        id: crypto.randomUUID(),
        name: `${tpl.name} (Copy)`,
        is_default: false,
        created_at: now,
        updated_at: now,
      });
      onNotify?.(`Duplicated "${tpl.name}".`, 'success');
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : `Could not duplicate "${tpl.name}".`,
        'error',
      );
    }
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

  const resetRuleDraft = () => {
    setEditingRuleId(null);
    setRuleNameDraft('');
    setRuleStrategyDraft('pct_above');
    setRuleAdjDraft('10');
    setRuleFloorDraft('0.99');
    setRuleMinMarginDraft('15');
    setRuleRoundingDraft('charm');
    setRuleAutoApplyDraft(false);
  };

  const startEditRule = (rule: RepricingRule) => {
    setEditingRuleId(rule.id);
    setRuleNameDraft(rule.name);
    setRuleStrategyDraft(rule.strategy);
    setRuleAdjDraft(String(rule.adjustment_value ?? 0));
    setRuleFloorDraft(String(rule.floor_price ?? 0));
    setRuleMinMarginDraft(String(rule.min_margin_percent ?? 0));
    setRuleRoundingDraft(rule.rounding_mode ?? 'exact');
    setRuleAutoApplyDraft(Boolean(rule.auto_apply));
    setAddRuleOpen(true);
  };

  const handleSaveChannelRule = async () => {
    if (!onSaveRepricingRule) return;
    if (channelRulePreview.hasZeroOrNegative) {
      onNotify?.(
        channelRulePreview.warningMessage ??
          'Adjust the rule so every sample stays above $0.00.',
        'error',
      );
      return;
    }
    const existing = editingRuleId
      ? repricingRules.find((rule) => rule.id === editingRuleId)
      : undefined;
    const now = new Date().toISOString();
    const label = `${PLATFORM_NAMES[connection.platform]} ${
      ruleStrategyDraft === 'pct_below'
        ? 'Market Undercut'
        : ruleStrategyDraft === 'match_market'
          ? 'Match Market'
          : 'Channel Pricing'
    }`;
    const ruleName = ruleNameDraft.trim() || existing?.name || label;
    setSavingRule(true);
    try {
      await onSaveRepricingRule({
        id: existing?.id ?? crypto.randomUUID(),
        org_id: orgId,
        name: ruleName,
        platform: connection.platform,
        platforms: [connection.platform],
        category: existing?.category ?? null,
        set_filter: existing?.set_filter ?? null,
        condition_filter: existing?.condition_filter ?? null,
        language_filter: existing?.language_filter ?? 'ALL',
        min_market_price: existing?.min_market_price ?? null,
        max_market_price: existing?.max_market_price ?? null,
        skip_non_english: existing?.skip_non_english ?? true,
        strategy: ruleStrategyDraft,
        adjustment_value: Number(ruleAdjDraft) || 0,
        fee_percent_override: existing?.fee_percent_override ?? null,
        fixed_fee_override: existing?.fixed_fee_override ?? null,
        min_margin_percent: Math.max(0, Number(ruleMinMarginDraft) || 0),
        floor_price: Math.max(0, Number(ruleFloorDraft) || 0),
        ceiling_price: existing?.ceiling_price ?? null,
        rounding_mode: ruleRoundingDraft,
        priority: existing?.priority ?? 50,
        auto_apply: ruleAutoApplyDraft,
        is_active: existing?.is_active ?? true,
        created_at: existing?.created_at ?? now,
        updated_at: now,
      });
      onNotify?.(
        `${existing ? 'Updated' : 'Saved'} ${PLATFORM_NAMES[connection.platform]} repricing rule "${ruleName}".`,
        'success',
      );
      resetRuleDraft();
      setAddRuleOpen(false);
    } catch (err) {
      onNotify?.(
        err instanceof Error
          ? err.message
          : `Could not save ${PLATFORM_NAMES[connection.platform]} repricing rule.`,
        'error',
      );
    } finally {
      setSavingRule(false);
    }
  };

  const isLive = connection.mode === 'live';
  const policiesNeedReconnect = Boolean(
    policiesNote && /reconnect/i.test(policiesNote) && connection.platform === 'ebay',
  );

  const drawerContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="flex max-h-[calc(100dvh-2rem)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-slate-50 shadow-2xl animate-modal-in"
        role="dialog"
        aria-modal="true"
        aria-label={`${PLATFORM_TITLES[connection.platform]} settings`}
      >
        {/* Fixed Modal Header */}
        <div
          data-modal-header="true"
          className="shrink-0 border-b border-slate-200 bg-white px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4 sm:px-6"
        >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                if (!saving) onClose();
              }}
              className={`${SECONDARY_BUTTON_CLASS} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Marketplaces</span>
            </button>
            <MarketplaceLogo platform={connection.platform} size="md" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900 truncate">
                  {PLATFORM_TITLES[connection.platform]}
                </h2>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    isLive
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-slate-200 bg-slate-100 text-slate-700'
                  }`}
                >
                  {isLive ? 'Live Store' : 'Disconnected'}
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate mt-0.5">{connection.account_label}</p>
            </div>
          </div>

          {connections && connections.length > 0 && onSwitchConnection && (
            <label className="relative inline-flex min-w-0 items-center">
              <span className="sr-only">Switch channel</span>
              <select
                aria-label="Switch channel"
                value={connection.id}
                disabled={saving}
                onChange={(e) => {
                  const next = connections.find((item) => item.id === e.target.value);
                  if (next && next.id !== connection.id) {
                    onSwitchConnection(next);
                  }
                }}
                className={`${CONTROL_CLASS} w-full pr-8 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:max-w-[320px]`}
              >
                {connections.map((item) => (
                  <option key={item.id} value={item.id}>
                    {PLATFORM_NAMES[item.platform]}
                    {item.account_label && item.account_label.toLowerCase() !== 'not connected'
                      ? ` — ${item.account_label}`
                      : ''}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute right-2.5 h-4 w-4 text-slate-400"
              />
            </label>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Marketplace settings sections"
          className="mt-3 grid grid-cols-2 gap-0.5 rounded-xl border border-slate-200 bg-slate-100/80 p-0.5 sm:flex sm:flex-nowrap sm:gap-1 sm:p-1"
        >
          {SETTINGS_TABS.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`marketplace-settings-tab-${tab.id}`}
                aria-selected={selected}
                onClick={() => {
                  setActiveTab(tab.id);
                  if (tab.id !== 'templates') setEditingTemplate(null);
                }}
                className={`inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[11px] font-semibold motion-safe:transition-all sm:min-h-[34px] sm:px-3 sm:text-xs ${
                  selected
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{tab.label}</span>
                {tab.id === 'templates' && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                      selected
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-200/80 text-slate-700'
                    }`}
                  >
                    {channelTemplates.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        </div>

      {activeTab !== 'templates' ? (
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {validationError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
              {validationError}
            </div>
          )}

          <div hidden={activeTab !== 'connection'}>
            <SettingsSectionCard
              title="Connection"
              subtitle={`Account, mode, and sync status for ${PLATFORM_NAMES[connection.platform]}.`}
              pill={isLive ? 'Live Store' : 'Disconnected'}
              action={
                onReconnect ? (
                  <button
                    type="button"
                    onClick={() => onReconnect(connection.platform)}
                    className={COMPACT_SECONDARY_BUTTON_CLASS}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Reconnect {PLATFORM_NAMES[connection.platform]}</span>
                  </button>
                ) : undefined
              }
            >
              <SettingsFieldGrid>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5">
                  <p className="text-[11px] font-medium text-slate-500">Account</p>
                  <p className="mt-0.5 truncate text-xs font-semibold text-slate-900">
                    {connection.account_label}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5">
                  <p className="text-[11px] font-medium text-slate-500">Store ID</p>
                  <p className="mt-0.5 truncate text-xs font-semibold text-slate-900">
                    {connection.external_store_id || 'Not connected'}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5">
                  <p className="text-[11px] font-medium text-slate-500">Mode</p>
                  <p className="mt-0.5 text-xs font-semibold text-slate-900">
                    {isLive ? 'Live connection' : 'Simulated connection'}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5">
                  <p className="text-[11px] font-medium text-slate-500">Last synced</p>
                  <p className="mt-0.5 text-xs font-semibold text-slate-900">
                    {connection.last_synced_at
                      ? new Date(connection.last_synced_at).toLocaleString()
                      : 'Not synced yet'}
                  </p>
                </div>
              </SettingsFieldGrid>
            </SettingsSectionCard>
          </div>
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
              <div className="space-y-5">
                <div hidden={activeTab !== 'connection'}>
                {/* Business Policies Card */}
                <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">Business Policies</h3>
                        {ebayPolicies?.source === 'live_ebay' && (
                          <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            Synced from eBay
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Fulfillment, payment, and return policies applied to new eBay listings.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={policiesLoading}
                      onClick={() => void handleRefreshEbayPolicies()}
                      className={COMPACT_SECONDARY_BUTTON_CLASS}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${policiesLoading ? 'animate-spin' : ''}`} />
                      <span>{policiesLoading ? 'Syncing...' : 'Refresh from eBay'}</span>
                    </button>
                  </div>

                  {policiesNote && (
                    <div
                      className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                        policiesNeedReconnect
                          ? 'border-amber-200 bg-amber-50/80 text-amber-900'
                          : 'border-slate-200/80 bg-slate-50 text-slate-600'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-start gap-2">
                          {policiesNeedReconnect && (
                            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                          )}
                          <span>{policiesNote}</span>
                        </div>
                        {policiesNeedReconnect && onReconnect && (
                          <button
                            type="button"
                            onClick={() => onReconnect('ebay')}
                            className="inline-flex min-h-[44px] sm:min-h-[32px] items-center rounded-lg bg-emerald-600 px-3 text-[11px] font-semibold text-white hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition-colors"
                          >
                            Reconnect eBay
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="space-y-3">
                    <label className="block text-xs font-medium text-slate-700">
                      Fulfillment (Shipping) Policy
                      <select
                        value={d.fulfillmentPolicyId}
                        onChange={(e) => setDraft({...d, fulfillmentPolicyId: e.target.value})}
                        className={INPUT_CLASS}
                      >
                        {fulfillmentOptions.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))}
                      </select>
                      <span className="mt-1 block text-[11px] font-normal text-slate-500">
                        Policy ID: <span className="font-mono text-slate-400">{d.fulfillmentPolicyId}</span>
                      </span>
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <label className="block text-xs font-medium text-slate-700">
                        Payment Policy
                        <select
                          value={d.paymentPolicyId}
                          onChange={(e) => setDraft({...d, paymentPolicyId: e.target.value})}
                          className={INPUT_CLASS}
                        >
                          {paymentOptions.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                        </select>
                        <span className="mt-1 block text-[11px] font-normal text-slate-500">
                          Policy ID: <span className="font-mono text-slate-400">{d.paymentPolicyId}</span>
                        </span>
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Return Policy
                        <select
                          value={d.returnPolicyId}
                          onChange={(e) => setDraft({...d, returnPolicyId: e.target.value})}
                          className={INPUT_CLASS}
                        >
                          {returnOptions.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                        </select>
                        <span className="mt-1 block text-[11px] font-normal text-slate-500">
                          Policy ID: <span className="font-mono text-slate-400">{d.returnPolicyId}</span>
                        </span>
                      </label>
                    </div>
                  </div>
                </section>
                </div>

                <div hidden={activeTab !== 'listing'} className="space-y-5">
                {/* Listing Defaults Card */}
                <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">Listing Defaults</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Marketplace region, category, and condition mapping for new listings.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block text-xs font-medium text-slate-700">
                      Marketplace Site
                      <select
                        value={d.marketplaceSite}
                        onChange={(e) => {
                          const nextSite = e.target.value as EbayChannelSettings['marketplaceSite'];
                          setDraft({...d, marketplaceSite: nextSite});
                          if (connection.mode === 'live') {
                            void syncEbayPolicies(nextSite);
                          }
                        }}
                        className={INPUT_CLASS}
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
                        className={INPUT_CLASS}
                      >
                        <option value="ccg_singles">CCG Individual Cards</option>
                        <option value="sports_cards">Sports Trading Cards</option>
                        <option value="sealed_tcg">Sealed TCG Boxes &amp; Packs</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Listing Format
                      <input
                        type="text"
                        readOnly
                        value="Fixed Price (Good 'Til Cancelled)"
                        className="mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs text-slate-500"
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
                        className={INPUT_CLASS}
                      >
                        <option value="standard_tcg">Standard TCG (NM / LP / MP / HP / DMG)</option>
                        <option value="raw_and_graded">Raw + Graded Slab Mapping</option>
                      </select>
                    </label>
                  </div>
                </section>

                {/* Inventory & Fulfillment Card */}
                <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Inventory &amp; Fulfillment
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Warehouse location, dispatch window, and Best Offer automation.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block text-xs font-medium text-slate-700">
                      Default Merchant Location
                      <input
                        type="text"
                        value={d.merchantLocationKey}
                        onChange={(e) => setDraft({...d, merchantLocationKey: e.target.value})}
                        placeholder="e.g. main-shop"
                        className={INPUT_CLASS}
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Handling Time (Business Days)
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={30}
                        value={d.handlingTimeDays}
                        onChange={(e) =>
                          setDraft({...d, handlingTimeDays: Number(e.target.value || 0)})
                        }
                        className={`${INPUT_CLASS} tabular-nums`}
                      />
                    </label>
                  </div>

                  <div className="border-t border-slate-100 pt-4 space-y-3">
                    <div className="text-xs font-semibold text-slate-700">Shipping Package</div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                        Package Type
                        <select
                          value={d.packageType}
                          onChange={(e) => setDraft({...d, packageType: e.target.value as EbayChannelSettings['packageType']})}
                          className={INPUT_CLASS}
                        >
                          <option value="PARCEL_OR_PADDED_ENVELOPE">Parcel or Padded Envelope</option>
                          <option value="PACKAGE_THICK_ENVELOPE">Thick Envelope</option>
                          <option value="LETTER">Letter</option>
                          <option value="LARGE_ENVELOPE">Large Envelope</option>
                          <option value="PADDED_BAGS">Padded Bag</option>
                          <option value="MAILING_BOX">Mailing Box</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Package Weight
                        <div className="mt-1.5 flex gap-2">
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="0.1"
                            value={d.packageWeightValue}
                            onChange={(e) => setDraft({...d, packageWeightValue: Number(e.target.value || 0)})}
                            className={`${CONTROL_CLASS} min-w-0 flex-1 tabular-nums`}
                          />
                          <select
                            value={d.packageWeightUnit}
                            onChange={(e) => setDraft({...d, packageWeightUnit: e.target.value as EbayChannelSettings['packageWeightUnit']})}
                            className={UNIT_SELECT_CLASS}
                            aria-label="Package weight unit"
                          >
                            <option value="OUNCE">oz</option>
                            <option value="POUND">lb</option>
                            <option value="GRAM">g</option>
                            <option value="KILOGRAM">kg</option>
                          </select>
                        </div>
                      </label>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_1fr_auto] gap-4 items-end">
                      {(['packageLength', 'packageWidth', 'packageHeight'] as const).map((field) => (
                        <label key={field} className="block text-xs font-medium text-slate-700">
                          {field === 'packageLength' ? 'Length' : field === 'packageWidth' ? 'Width' : 'Height'} ({d.packageDimensionUnit === 'INCH' ? 'in' : 'cm'})
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="0.1"
                            value={d[field]}
                            onChange={(e) => setDraft({...d, [field]: Number(e.target.value || 0)})}
                            className={`${INPUT_CLASS} tabular-nums`}
                          />
                        </label>
                      ))}
                      <label className="block text-xs font-medium text-slate-700">
                        Unit
                        <select
                          value={d.packageDimensionUnit}
                          onChange={(e) => setDraft({...d, packageDimensionUnit: e.target.value as EbayChannelSettings['packageDimensionUnit']})}
                          className={DIMENSION_UNIT_CLASS}
                          aria-label="Package dimension unit"
                        >
                          <option value="INCH">in</option>
                          <option value="CENTIMETER">cm</option>
                        </select>
                      </label>
                    </div>
                  </div>

                  <div className="border-t border-slate-100 pt-4 space-y-3">
                    <div className="text-xs font-semibold text-slate-700">Best Offer</div>
                    <ToggleRow
                      label="Enable Best Offer on listings"
                      description="Allow buyers to submit offers with automatic accept/decline thresholds."
                      checked={d.bestOfferEnabled}
                      onChange={(next) => setDraft({...d, bestOfferEnabled: next})}
                    />

                    {d.bestOfferEnabled && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <label className="block text-xs font-medium text-slate-700">
                          Auto-Accept (% of price)
                          <input
                            type="number"
                            inputMode="numeric"
                            min={10}
                            max={100}
                            value={d.bestOfferAutoAcceptPct}
                            onChange={(e) =>
                              setDraft({
                                ...d,
                                bestOfferAutoAcceptPct: Number(e.target.value || 90),
                              })
                            }
                            className={`${INPUT_CLASS} tabular-nums`}
                          />
                        </label>
                        <label className="block text-xs font-medium text-slate-700">
                          Auto-Decline (% of price)
                          <input
                            type="number"
                            inputMode="numeric"
                            min={10}
                            max={99}
                            value={d.bestOfferAutoDeclinePct}
                            onChange={(e) =>
                              setDraft({
                                ...d,
                                bestOfferAutoDeclinePct: Number(e.target.value || 70),
                              })
                            }
                            className={`${INPUT_CLASS} tabular-nums`}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </section>

                {/* Sync Rules Card */}
                <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">Sync Rules</h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Control automatic delisting and fee-adjusted pricing for eBay.
                      </p>
                    </div>
                    {onOpenPriceRules && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenPriceRules();
                        }}
                        className={`${SOFT_BUTTON_CLASS} shrink-0`}
                      >
                        <span>Configure Price &amp; Fee Rules</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="space-y-2.5">
                    <ToggleRow
                      label="Auto-delist on sale"
                      description="Automatically end or zero out quantity when sold in-store or on another channel."
                      checked={d.autoDelistOnSale}
                      onChange={(next) => setDraft({...d, autoDelistOnSale: next})}
                    />
                    <ToggleRow
                      label="Apply channel price markup / fee rules"
                      description="Adjust list prices using your eBay fee & markup rules."
                      checked={d.applyPriceRules}
                      onChange={(next) => setDraft({...d, applyPriceRules: next})}
                    />
                  </div>
                </section>
                </div>
              </div>
            );
          })()}

          {connection.platform === 'shopify' && (() => {
            const d = draft as ShopifyChannelSettings;
            const hasMetaobjectScopes = hasShopifyMetaobjectScopes(
              connection.settings as ShopifyChannelSettings | null,
            );
            const taxonomyEnabled = d.shopifyTaxonomyEnabled !== false;
            const cachedCategoryPath =
              d.shopifyTaxonomyCache?.categoryFullName ??
              'Arts & Entertainment > Hobbies & Creative Arts > Collectibles > Collectible Trading Cards';
            return (
              <div className="space-y-5">
                <div hidden={activeTab !== 'listing'} className="space-y-5">
                <SettingsSectionCard
                  title="Store & Location"
                  subtitle="Default inventory location, sales channels, and collection routing."
                  pill={isLive ? 'Synced from Shopify' : undefined}
                  action={
                    isLive ? (
                      <button
                        type="button"
                        onClick={async () => {
                          const nextDraft = {
                            ...d,
                            shopifyTaxonomyCache: undefined,
                          } as ShopifyChannelSettings;
                          setDraft(nextDraft);
                          await onSave(connection, nextDraft);
                          onNotify?.(
                            'Shopify category cache cleared. It will refresh on the next publish.',
                            'success',
                          );
                        }}
                        className="inline-flex min-h-[44px] sm:min-h-[34px] items-center justify-center rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Refresh from Shopify
                      </button>
                    ) : undefined
                  }
                  status="Synced live locations, collections, and sales channels from your Shopify store."
                >
                  <SettingsFieldGrid>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Inventory Location
                      <input
                        type="text"
                        value={d.defaultLocationName}
                        onChange={(e) => setDraft({...d, defaultLocationName: e.target.value})}
                        className={INPUT_CLASS}
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Publish Status
                      <select
                        value={d.publishStatus}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            publishStatus: e.target.value as ShopifyChannelSettings['publishStatus'],
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="active">Active (Live immediately)</option>
                        <option value="draft">Draft (Review before publishing)</option>
                      </select>
                    </label>
                  </SettingsFieldGrid>
                  <ToggleRow
                    label="Publish to Online Store sales channel"
                    description="Make newly synced cards visible on your Shopify storefront."
                    checked={d.onlineStoreEnabled}
                    onChange={(next) => setDraft({...d, onlineStoreEnabled: next})}
                  />
                </SettingsSectionCard>

                <SettingsSectionCard
                  title="Product Defaults"
                  subtitle="Default product type, vendor, publish status, and automatic card tags."
                >
                  <SettingsFieldGrid>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Product Type
                      <input
                        type="text"
                        value={d.defaultProductType}
                        onChange={(e) => setDraft({...d, defaultProductType: e.target.value})}
                        className={INPUT_CLASS}
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Vendor
                      <input
                        type="text"
                        value={d.vendor}
                        onChange={(e) => setDraft({...d, vendor: e.target.value})}
                        className={INPUT_CLASS}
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
                        className={INPUT_CLASS}
                      >
                        <option value="game_set_num_finish">
                          Standard (Game-Set-Number-Condition)
                        </option>
                        <option value="custom_sku">Use DeckLedger SKU as-is</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Category / Taxonomy
                      <input
                        type="text"
                        value={cachedCategoryPath}
                        readOnly
                        className={`${INPUT_CLASS} bg-slate-50 text-slate-600`}
                      />
                    </label>
                  </SettingsFieldGrid>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <ToggleRow
                      label="Auto-tag Game"
                      description="Add the card game name as a product tag."
                      checked={d.autoTagGame}
                      onChange={(next) => setDraft({...d, autoTagGame: next})}
                    />
                    <ToggleRow
                      label="Auto-tag Set Name"
                      description="Add the set name as a product tag."
                      checked={d.autoTagSet}
                      onChange={(next) => setDraft({...d, autoTagSet: next})}
                    />
                    <ToggleRow
                      label="Auto-tag Finish (Foil / Holo)"
                      description="Add foil or holo finish as a product tag."
                      checked={d.autoTagFinish}
                      onChange={(next) => setDraft({...d, autoTagFinish: next})}
                    />
                  </div>
                </SettingsSectionCard>
                </div>

                <div hidden={activeTab !== 'pricing'}>
                <SettingsSectionCard
                  title="Pricing & Tax"
                  subtitle="Compare-at pricing, tax, and product tagging rules for new Shopify listings."
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <ToggleRow
                      label="Include Compare-at Price"
                      description="Show market price as compare-at price when discounted."
                      checked={d.useCompareAtPrice}
                      onChange={(next) => setDraft({...d, useCompareAtPrice: next})}
                    />
                    <ToggleRow
                      label="Charge sales tax on products"
                      description="Use Shopify's store tax settings for new listings."
                      checked={d.chargeTax}
                      onChange={(next) => setDraft({...d, chargeTax: next})}
                    />
                  </div>
                </SettingsSectionCard>
                </div>

                <div hidden={activeTab !== 'connection'}>
                <SettingsSectionCard
                  title="Shopify Native Category & Filters"
                  subtitle="Map trading card condition, finish, grading, and rarity to Shopify's standard Trading Cards category."
                >
                  <ToggleRow
                    label="Use Shopify Native Trading Card Category & Filters"
                    description={
                      hasMetaobjectScopes
                        ? 'Sets the standard Trading Cards category and category filters on publish. If Shopify denies access, publishing still succeeds.'
                        : 'Sets the standard Trading Cards category on publish. Category filters stay off until you reconnect Shopify to grant metaobject scopes.'
                    }
                    checked={taxonomyEnabled}
                    onChange={(next) => setDraft({...d, shopifyTaxonomyEnabled: next})}
                  />
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Resolved Shopify Category Path
                    </div>
                    <div className="mt-1 text-xs font-medium text-slate-800 break-words">
                      {cachedCategoryPath}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const nextDraft = {
                          ...d,
                          shopifyTaxonomyCache: undefined,
                        } as ShopifyChannelSettings;
                        setDraft(nextDraft);
                        await onSave(connection, nextDraft);
                        onNotify?.(
                          'Shopify category cache cleared. It will refresh on the next publish.',
                          'success',
                        );
                      }}
                      className="mt-2 inline-flex min-h-[44px] sm:min-h-[34px] items-center justify-center rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Refresh Category Lookup
                    </button>
                  </div>
                  {!hasMetaobjectScopes && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-3 text-xs text-amber-900">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <span>
                          Category lookup still works. Reconnect Shopify to enable native category filters (metaobject scopes). Publishing still works without them.
                        </span>
                        {onReconnect && (
                          <button
                            type="button"
                            onClick={() => onReconnect('shopify')}
                            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg bg-emerald-600 px-3 text-[11px] font-semibold text-white hover:bg-emerald-700"
                          >
                            Reconnect Shopify to Grant Category Filter Permissions
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </SettingsSectionCard>
                </div>
              </div>
            );
          })()}

          {connection.platform === 'square' && (() => {
            const d = draft as SquareChannelSettings;
            return (
              <div className="space-y-5">
                <div hidden={activeTab !== 'connection'}>
                <SettingsSectionCard
                  title="POS Location & Catalog"
                  subtitle="Register location, catalog category, and register visibility for in-person sales."
                  pill={isLive ? 'Synced from Square' : undefined}
                  status="Synced live register locations and catalog categories from your Square account."
                >
                  <SettingsFieldGrid>
                    <label className="block text-xs font-medium text-slate-700">
                      Target Retail Location
                      <input
                        type="text"
                        value={d.posLocationName}
                        onChange={(e) => setDraft({...d, posLocationName: e.target.value})}
                        className={INPUT_CLASS}
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Catalog Category
                      <input
                        type="text"
                        value={d.defaultCategory}
                        onChange={(e) => setDraft({...d, defaultCategory: e.target.value})}
                        className={INPUT_CLASS}
                      />
                    </label>
                  </SettingsFieldGrid>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <ToggleRow
                      label="Show synced cards on Square POS register"
                      description="Display synced cards in the Square POS item grid."
                      checked={d.posVisible}
                      onChange={(next) => setDraft({...d, posVisible: next})}
                    />
                    <ToggleRow
                      label="Apply store tax settings"
                      description="Use Square's store tax rules on card sales."
                      checked={d.chargeTax}
                      onChange={(next) => setDraft({...d, chargeTax: next})}
                    />
                  </div>
                </SettingsSectionCard>
                </div>

                <div hidden={activeTab !== 'listing'}>
                <SettingsSectionCard
                  title="Order & Stock Sync"
                  subtitle="In-person sale, refund, and restock inventory behavior."
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <ToggleRow
                      label="Auto-deduct inventory on in-person sale"
                      description="Immediately reduce DeckLedger stock when a card sells at the register."
                      checked={d.autoDeductOnInPersonSale}
                      onChange={(next) => setDraft({...d, autoDeductOnInPersonSale: next})}
                    />
                    <ToggleRow
                      label="Restock quantity automatically on refund/return"
                      description="Add sold stock back to DeckLedger when a Square sale is refunded."
                      checked={d.restockOnRefund}
                      onChange={(next) => setDraft({...d, restockOnRefund: next})}
                    />
                  </div>
                </SettingsSectionCard>
                </div>
              </div>
            );
          })()}

          {connection.platform === 'wix' && (() => {
            const d = draft as WixChannelSettings;
            return (
              <div className="space-y-5">
                <div hidden={activeTab !== 'listing'}>
                <SettingsSectionCard
                  title="Storefront & Inventory"
                  subtitle="Default store collection, stock tracking, and storefront visibility."
                  pill={isLive ? 'Synced from Wix' : undefined}
                  status="Synced live storefront collections and inventory settings from your Wix store."
                >
                  <SettingsFieldGrid>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Store Collection
                      <input
                        type="text"
                        value={d.defaultCollection}
                        onChange={(e) => setDraft({...d, defaultCollection: e.target.value})}
                        className={INPUT_CLASS}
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
                        className={INPUT_CLASS}
                      >
                        <option value="visible">Visible on storefront</option>
                        <option value="hidden">Hidden until reviewed</option>
                      </select>
                    </label>
                  </SettingsFieldGrid>
                  <ToggleRow
                    label="Track stock quantity in Wix Stores"
                    description="Reduce Wix inventory when a card sells in DeckLedger."
                    checked={d.trackInventory}
                    onChange={(next) => setDraft({...d, trackInventory: next})}
                  />
                </SettingsSectionCard>
                </div>

                <div hidden={activeTab !== 'connection'}>
                <SettingsSectionCard
                  title="Shipping & Fulfillment"
                  subtitle="Default package weight profile and order fulfillment sync behavior."
                >
                  <SettingsFieldGrid>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Package & Weight Profile
                      <select
                        value={d.packageProfile}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            packageProfile: e.target.value as WixChannelSettings['packageProfile'],
                          })
                        }
                        className={INPUT_CLASS}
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
                        className={INPUT_CLASS}
                      >
                        <option value="auto_fulfilled_on_ship">
                          Mark Fulfilled in Wix when packed in DeckLedger
                        </option>
                        <option value="manual_fulfillment">Manual fulfillment in Wix</option>
                      </select>
                    </label>
                  </SettingsFieldGrid>
                </SettingsSectionCard>
                </div>
              </div>
            );
          })()}

          {connection.platform === 'mana_pool' && (() => {
            const d = draft as ManaPoolChannelSettings;
            return (
              <div className="space-y-5">
                <div hidden={activeTab !== 'pricing'}>
                <SettingsSectionCard
                  title="Inventory & Pricing"
                  subtitle="Pricing source, markup, and inventory sync for Mana Pool."
                  pill={isLive ? 'Synced from Mana Pool' : undefined}
                  status="Synced live inventory and pricing settings from your Mana Pool account."
                >
                  <SettingsFieldGrid>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Pricing Source
                      <select
                        value={d.pricingSource}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            pricingSource: e.target.value as ManaPoolChannelSettings['pricingSource'],
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="market_price">Match Market Price</option>
                        <option value="custom_markup">Custom Markup %</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Markup Percentage (%)
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        value={d.markupPercent}
                        disabled={d.pricingSource !== 'custom_markup'}
                        onChange={(e) =>
                          setDraft({...d, markupPercent: Number(e.target.value || 0)})
                        }
                        className={`${INPUT_CLASS} tabular-nums ${d.pricingSource !== 'custom_markup' ? 'bg-slate-50 text-slate-500' : ''}`}
                      />
                    </label>
                  </SettingsFieldGrid>
                  <ToggleRow
                    label="Auto-sync inventory quantities"
                    description="Push quantity updates to Mana Pool whenever cards sell or restock."
                    checked={d.autoSyncInventory}
                    onChange={(next) => setDraft({...d, autoSyncInventory: next})}
                  />
                  {d.maskedTokenPreview && (
                    <p className="text-[11px] text-slate-500">
                      API Token: <span className="font-mono text-slate-700">{d.maskedTokenPreview}</span>
                    </p>
                  )}
                </SettingsSectionCard>
                </div>

                <div hidden={activeTab !== 'listing'}>
                <SettingsSectionCard
                  title="Order Sync"
                  subtitle="Order deduction and shipping notes for Mana Pool purchases."
                >
                  <SettingsFieldGrid>
                    <ToggleRow
                      label="Auto-deduct stock on order"
                      description="Reduce DeckLedger inventory immediately when a Mana Pool order arrives."
                      checked={d.autoDeductOnOrder}
                      onChange={(next) => setDraft({...d, autoDeductOnOrder: next})}
                    />
                    <label className="block text-xs font-medium text-slate-700">
                      Shipping & Fulfillment Note
                      <input
                        type="text"
                        value={d.shippingNote}
                        onChange={(e) => setDraft({...d, shippingNote: e.target.value})}
                        className={INPUT_CLASS}
                      />
                    </label>
                  </SettingsFieldGrid>
                </SettingsSectionCard>
                </div>
              </div>
            );
          })()}

          {connection.platform === 'woocommerce' && (() => {
            const d = draft as WooCommerceChannelSettings;
            return (
              <div className="space-y-5">
                <div hidden={activeTab !== 'listing'}>
                <SettingsSectionCard
                  title="Store & Catalog"
                  subtitle="Default product category, publish status, SKU format, and stock management."
                  pill={isLive ? 'Synced from WooCommerce' : undefined}
                  status="Synced live store catalog and inventory settings from your WooCommerce store."
                >
                  <SettingsFieldGrid>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Product Category
                      <input
                        type="text"
                        value={d.defaultCategory}
                        onChange={(e) => setDraft({...d, defaultCategory: e.target.value})}
                        className={INPUT_CLASS}
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Publish Status
                      <select
                        value={d.publishStatus}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            publishStatus: e.target.value as WooCommerceChannelSettings['publishStatus'],
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="publish">Published (Live)</option>
                        <option value="draft">Draft</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      SKU Format
                      <select
                        value={d.skuFormat}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            skuFormat: e.target.value as WooCommerceChannelSettings['skuFormat'],
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="game_set_num_finish">Standard (Game-Set-Number-Finish)</option>
                        <option value="custom_sku">DeckLedger SKU as-is</option>
                      </select>
                    </label>
                  </SettingsFieldGrid>
                  <ToggleRow
                    label="Manage stock in WooCommerce"
                    description="Track and update WooCommerce stock quantities from DeckLedger."
                    checked={d.manageStock}
                    onChange={(next) => setDraft({...d, manageStock: next})}
                  />
                </SettingsSectionCard>
                </div>

                <div hidden={activeTab !== 'pricing'}>
                <SettingsSectionCard
                  title="Pricing & Sync"
                  subtitle="Price mapping, tax class, and webhook retry behavior for WooCommerce."
                >
                  <SettingsFieldGrid>
                    <label className="block text-xs font-medium text-slate-700">
                      Price Mapping
                      <select
                        value={d.priceMapping}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            priceMapping: e.target.value as WooCommerceChannelSettings['priceMapping'],
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="regular_only">Regular Price Only</option>
                        <option value="regular_and_sale">Regular + Sale Price</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Tax Class
                      <select
                        value={d.taxClass}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            taxClass: e.target.value as WooCommerceChannelSettings['taxClass'],
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="standard">Standard</option>
                        <option value="reduced-rate">Reduced Rate</option>
                        <option value="zero-rate">Zero Rate</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Sync Retry Attempts
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={10}
                        value={d.webhookRetries}
                        onChange={(e) =>
                          setDraft({...d, webhookRetries: Number(e.target.value || 3)})
                        }
                        className={`${INPUT_CLASS} min-w-[88px] tabular-nums`}
                      />
                    </label>
                  </SettingsFieldGrid>
                  {d.maskedKeyPreview && (
                    <p className="text-[11px] text-slate-500">
                      Consumer Key: <span className="font-mono text-slate-700">{d.maskedKeyPreview}</span>
                    </p>
                  )}
                </SettingsSectionCard>
                </div>
              </div>
            );
          })()}

          {connection.platform === 'tcgplayer' && (() => {
            const d = draft as TcgplayerChannelSettings;
            return (
              <div className="space-y-5">
                <div hidden={activeTab !== 'pricing'}>
                <SettingsSectionCard
                  title="Export & Pricing"
                  subtitle="CSV format, markup, condition mapping, and inventory export tools."
                >
                  <SettingsFieldGrid>
                    <label className="block text-xs font-medium text-slate-700">
                      Default CSV Format
                      <select
                        value={d.csvFormat}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            csvFormat: e.target.value as TcgplayerChannelSettings['csvFormat'],
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="tcgplayer_native">TCGplayer Native Inventory CSV</option>
                        <option value="marketplace_price_override">Marketplace Price Override CSV</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Price Markup / Adjustment (%)
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        value={d.markupPercent}
                        onChange={(e) =>
                          setDraft({...d, markupPercent: Number(e.target.value || 0)})
                        }
                        className={`${INPUT_CLASS} tabular-nums`}
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Condition Mapping
                      <select
                        value={d.conditionMapping}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            conditionMapping: e.target.value as TcgplayerChannelSettings['conditionMapping'],
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="standard_tcg">Standard TCGplayer (NM / LP / MP / HP / DMG)</option>
                        <option value="strict_nm">Strict Near Mint Grading</option>
                      </select>
                    </label>
                  </SettingsFieldGrid>
                  <ToggleRow
                    label="Mark new listings Direct by TCGplayer eligible"
                    description="Publish new listings with the Direct by TCGplayer shipping flag."
                    checked={d.directEligibleDefault}
                    onChange={(next) => setDraft({...d, directEligibleDefault: next})}
                  />
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const csv = buildTcgplayerInventoryCsv(inventoryItems, d);
                        downloadCsvFile('deckledger-tcgplayer-inventory.csv', csv);
                        onNotify?.('Exported TCGplayer inventory CSV.', 'success');
                      }}
                      className={PRIMARY_BUTTON_CLASS}
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Export Inventory CSV</span>
                    </button>
                    <label className={`${SECONDARY_BUTTON_CLASS} cursor-pointer`}>
                      <Upload className="h-3.5 w-3.5" />
                      <span>Import Orders CSV</span>
                      <input
                        type="file"
                        accept=".csv,text/csv"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            onNotify?.(`Loaded "${file.name}" for TCGplayer order import.`, 'success');
                          }
                        }}
                      />
                    </label>
                  </div>
                </SettingsSectionCard>
                </div>

                <div hidden={activeTab !== 'connection'}>
                <SettingsSectionCard
                  title="Connection & API Mode"
                  subtitle="API availability and CSV import/export fallback for TCGplayer."
                  action={
                    <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                      CSV Sync (API: Legacy Only)
                    </span>
                  }
                  status={`Current mode: ${d.connectionMode === 'api' ? 'Legacy API Only' : 'CSV Export / Import Mode'}`}
                >
                  <p className="text-xs text-slate-600 leading-relaxed">
                    TCGplayer is not issuing new API keys. Only sellers with an existing legacy TCGplayer API key can sync all orders automatically without CSV exports/imports. Standard accounts use the built-in CSV import/export workflow.
                  </p>
                  <details className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                    <summary className="cursor-pointer text-xs font-semibold text-slate-700 select-none">
                      I have a legacy TCGplayer API key
                    </summary>
                    <div className="mt-3 space-y-3">
                      {d.maskedPublicKeyPreview && (
                        <p className="text-[11px] text-slate-500">
                          Public Key:{' '}
                          <span className="font-mono text-slate-700">{d.maskedPublicKeyPreview}</span>
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setDraft({
                            ...d,
                            connectionMode: d.connectionMode === 'api' ? 'csv' : 'api',
                          })
                        }
                        className={SECONDARY_BUTTON_CLASS}
                      >
                        Switch to {d.connectionMode === 'api' ? 'CSV Mode' : 'Legacy API Mode'}
                      </button>
                    </div>
                  </details>
                </SettingsSectionCard>
                </div>
              </div>
            );
          })()}

          {connection.platform === 'cardmarket' && (() => {
            const d = draft as CardmarketChannelSettings;
            return (
              <div className="space-y-5">
                <div hidden={activeTab !== 'pricing'}>
                <SettingsSectionCard
                  title="Region & Pricing"
                  subtitle="Currency, card language, condition mapping, and pricing rule."
                  pill={isLive ? 'Synced from Cardmarket' : undefined}
                  status="Synced live currency and pricing settings from your Cardmarket account."
                >
                  <SettingsFieldGrid>
                    <label className="block text-xs font-medium text-slate-700">
                      Currency
                      <input
                        type="text"
                        readOnly
                        value="EUR (€)"
                        className="mt-1.5 w-full min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs text-slate-500"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Default Card Language
                      <select
                        value={d.defaultLanguage}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            defaultLanguage: e.target.value as CardmarketChannelSettings['defaultLanguage'],
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="English">English</option>
                        <option value="German">German</option>
                        <option value="French">French</option>
                        <option value="Italian">Italian</option>
                        <option value="Spanish">Spanish</option>
                        <option value="Japanese">Japanese</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Condition Mapping
                      <select
                        value={d.conditionMapping}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            conditionMapping: e.target.value as CardmarketChannelSettings['conditionMapping'],
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="cardmarket_eu">Cardmarket EU (MT / NM / EX / GD / LP / PL / PO)</option>
                        <option value="tcg_to_cm">Auto-map from US TCG Grades</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Pricing Rule
                      <select
                        value={d.pricingRule}
                        onChange={(e) =>
                          setDraft({
                            ...d,
                            pricingRule: e.target.value as CardmarketChannelSettings['pricingRule'],
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="trend">Price Trend</option>
                        <option value="low">Lowest Available</option>
                        <option value="avg1">1-Day Average</option>
                        <option value="avg7">7-Day Average</option>
                      </select>
                    </label>
                  </SettingsFieldGrid>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <ToggleRow
                      label="Default Foil"
                      description="Mark new Cardmarket listings as foil by default."
                      checked={d.defaultFoil}
                      onChange={(next) => setDraft({...d, defaultFoil: next})}
                    />
                    <ToggleRow
                      label="Default Signed"
                      description="Mark new Cardmarket listings as signed by default."
                      checked={d.defaultSigned}
                      onChange={(next) => setDraft({...d, defaultSigned: next})}
                    />
                    <ToggleRow
                      label="Default Altered"
                      description="Mark new Cardmarket listings as altered by default."
                      checked={d.defaultAltered}
                      onChange={(next) => setDraft({...d, defaultAltered: next})}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const csv = buildCardmarketInventoryCsv(inventoryItems, d);
                        downloadCsvFile('deckledger-cardmarket-inventory.csv', csv);
                        onNotify?.('Exported Cardmarket inventory CSV.', 'success');
                      }}
                      className={PRIMARY_BUTTON_CLASS}
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Export Inventory CSV</span>
                    </button>
                  </div>
                </SettingsSectionCard>
                </div>

                <div hidden={activeTab !== 'connection'}>
                <SettingsSectionCard
                  title="API Credentials"
                  subtitle="API connection status, masked token, and daily request limit."
                  status={
                    <span className="tabular-nums">
                      Daily API request limit:{' '}
                      <strong className="text-slate-800">
                        {d.dailyRequestLimit.toLocaleString()}
                      </strong>{' '}
                      requests/day
                    </span>
                  }
                >
                  <p className="text-xs text-slate-600">
                    Status:{' '}
                    <strong className="text-slate-900">
                      {d.connectionMode === 'api'
                        ? 'Approved API 2.0 (OAuth 1.0a)'
                        : 'CSV / Export Mode'}
                    </strong>
                  </p>
                  {d.maskedTokenPreview && (
                    <p className="text-[11px] text-slate-500">
                      App Token:{' '}
                      <span className="font-mono text-slate-700">{d.maskedTokenPreview}</span>
                    </p>
                  )}
                </SettingsSectionCard>
                </div>
              </div>
            );
          })()}

          <div hidden={activeTab !== 'listing'}>
          {/* Listing Limits Card (shared across all channels) */}
          {(() => {
            const limitEnabled = Boolean(draft.listingLimitEnabled);
            const limitPeriod: ListingLimitPeriod =
              draft.listingLimitPeriod === 'weekly' ? 'weekly' : 'monthly';
            const limitCount = Math.max(1, Number(draft.listingLimitCount ?? 100));
            const usedInPeriod = countListingsInPeriod(listings, connection.platform, limitPeriod);
            const pctUsed = Math.min(100, Math.round((usedInPeriod / limitCount) * 100));
            const periodLabel = limitPeriod === 'weekly' ? 'this week' : 'this month';

            return (
              <SettingsSectionCard
                title="Listing Limits"
                subtitle={`Optionally cap how many new listings can be published to ${PLATFORM_NAMES[connection.platform]} each week or month.`}
                action={
                  limitEnabled ? (
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                        usedInPeriod >= limitCount
                          ? 'border-red-200 bg-red-50 text-red-700'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {usedInPeriod} / {limitCount} used {periodLabel}
                    </span>
                  ) : undefined
                }
              >
                <ToggleRow
                  label={`Cap new ${PLATFORM_NAMES[connection.platform]} listings`}
                  description="Prevent publishing once your weekly or monthly seller allowance is reached."
                  checked={limitEnabled}
                  onChange={(next) =>
                    setDraft({
                      ...draft,
                      listingLimitEnabled: next,
                      listingLimitPeriod: draft.listingLimitPeriod ?? 'monthly',
                      listingLimitCount: draft.listingLimitCount ?? 100,
                    })
                  }
                />

                {limitEnabled && (
                  <div className="space-y-3">
                    <SettingsFieldGrid>
                      <label className="block text-xs font-medium text-slate-700">
                        Limit Period
                        <select
                          value={limitPeriod}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              listingLimitPeriod: e.target.value as ListingLimitPeriod,
                            })
                          }
                          className={INPUT_CLASS}
                        >
                          <option value="monthly">Monthly (calendar month)</option>
                          <option value="weekly">Weekly (current week)</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Maximum Listings
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          step={1}
                          value={draft.listingLimitCount ?? 100}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              listingLimitCount: Math.max(0, Math.floor(Number(e.target.value || 0))),
                            })
                          }
                          className={`${INPUT_CLASS} tabular-nums`}
                        />
                      </label>
                    </SettingsFieldGrid>
                    <div className="space-y-1">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full motion-safe:transition-all ${
                            usedInPeriod >= limitCount ? 'bg-red-500' : 'bg-emerald-600'
                          }`}
                          style={{width: `${pctUsed}%`}}
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {usedInPeriod >= limitCount
                          ? `Limit reached (${usedInPeriod}/${limitCount} ${periodLabel}). New listings on ${PLATFORM_NAMES[connection.platform]} will be blocked until the next period.`
                          : `${Math.max(0, limitCount - usedInPeriod)} listing slots remaining ${periodLabel}.`}
                      </p>
                    </div>
                  </div>
                )}
              </SettingsSectionCard>
            );
          })()}
          </div>

          <div hidden={activeTab !== 'pricing'}>
          {/* Channel Fee & Currency Settings */}
          {feeConfig && onUpdateFeeConfig && (() => {
            const feeCurrency = normalizeCurrency(feeConfig.currency, 'USD');
            const sampleSalePrice = Math.max(
              0,
              Number(previewCard.list_price || previewCard.market_price || 0),
            );
            const percentFee = Math.max(0, Number(feeConfig.percent_fee) || 0);
            const fixedFee = Math.max(0, Number(feeConfig.fixed_fee) || 0);
            const estimatedFee = sampleSalePrice * (percentFee / 100) + fixedFee;
            const netPayout = Math.max(0, sampleSalePrice - estimatedFee);
            const formatPreview = (value: number) =>
              formatMoney(value, feeCurrency) ?? `${feeCurrency} ${value.toFixed(2)}`;
            return (
            <SettingsSectionCard
              title="Channel Fee & Currency"
              subtitle={`Used to calculate net payout and minimum profit floors for ${PLATFORM_NAMES[connection.platform]}.`}
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="block text-[11px] font-medium text-slate-600">
                  <span>Currency</span>
                  <select
                    value={normalizeCurrency(feeConfig.currency, 'USD')}
                    onChange={(e) =>
                      void onUpdateFeeConfig({
                        ...feeConfig,
                        currency: e.target.value as SupportedCurrency,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                  >
                    {SUPPORTED_CURRENCIES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-[11px] font-medium text-slate-600">
                  <span>Percent (%)</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min={0}
                    value={feeConfig.percent_fee}
                    onChange={(e) =>
                      void onUpdateFeeConfig({
                        ...feeConfig,
                        percent_fee: Math.max(0, Number.parseFloat(e.target.value) || 0),
                      })
                    }
                    className="mt-1 min-w-[88px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-right tabular-nums text-xs text-slate-900"
                  />
                </label>
                <label className="block text-[11px] font-medium text-slate-600">
                  <span>Fixed</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min={0}
                    value={feeConfig.fixed_fee}
                    onChange={(e) =>
                      void onUpdateFeeConfig({
                        ...feeConfig,
                        fixed_fee: Math.max(0, Number.parseFloat(e.target.value) || 0),
                      })
                    }
                    className="mt-1 min-w-[88px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-right tabular-nums text-xs text-slate-900"
                  />
                </label>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-3 space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-900">Live payout preview</h4>
                  <span className="text-[11px] text-slate-500">
                    Sample card: {previewCard.title}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Sale price
                    </div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                      {formatPreview(sampleSalePrice)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Fees ({percentFee}% + {formatPreview(fixedFee)})
                    </div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                      {formatPreview(estimatedFee)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                      Net payout
                    </div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-emerald-800">
                      {formatPreview(netPayout)}
                    </div>
                  </div>
                </div>
              </div>
            </SettingsSectionCard>
            );
          })()}
          </div>

          {/* Channel Repricing Rule Card (directly linked to Price Rules for this marketplace) */}
          {(() => {
            const channelRules = repricingRules
              .filter(
                (r) =>
                  r.platform === connection.platform ||
                  (Array.isArray(r.platforms) && r.platforms.includes(connection.platform)),
              )
              .sort((a, b) => {
                const pa = typeof a.priority === 'number' ? a.priority : 100;
                const pb = typeof b.priority === 'number' ? b.priority : 100;
                if (pa !== pb) return pa - pb;
                return a.name.localeCompare(b.name);
              });
            const ruleCurrency = normalizeCurrency(feeConfig?.currency, 'USD');

            return (
              <div hidden={activeTab !== 'pricing'}>
              <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {PLATFORM_NAMES[connection.platform]} Repricing Rules
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Rules are sorted by priority and sync directly with your Price Rules page
                      for {PLATFORM_NAMES[connection.platform]}.
                    </p>
                  </div>
                  {onOpenPriceRules && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenPriceRules();
                      }}
                      className={COMPACT_SECONDARY_BUTTON_CLASS}
                    >
                      <span>Open Price Rules</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {channelRules.length > 0 ? (
                  <div className="space-y-2">
                    {channelRules.map((rule) => (
                      <div
                        key={rule.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-slate-900">
                              {rule.name}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                rule.is_active
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-500 border border-slate-200'
                              }`}
                            >
                              {rule.is_active ? 'Active' : 'Paused'}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                            {describeRuleFormula(rule, ruleCurrency)}
                          </p>
                          <p className="mt-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-400 tabular-nums">
                            Priority {typeof rule.priority === 'number' ? rule.priority : 100}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {onSaveRepricingRule && (
                            <>
                              <button
                                type="button"
                                onClick={() => startEditRule(rule)}
                                className="inline-flex min-h-[44px] sm:min-h-[32px] items-center rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition-colors"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void onSaveRepricingRule({
                                    ...rule,
                                    is_active: !rule.is_active,
                                    updated_at: new Date().toISOString(),
                                  })
                                }
                                className="inline-flex min-h-[44px] sm:min-h-[32px] items-center rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition-colors"
                              >
                                {rule.is_active ? 'Pause' : 'Enable'}
                              </button>
                            </>
                          )}
                          {onDeleteRepricingRule &&
                            (confirmDeleteRuleId === rule.id ? (
                              <div className="flex items-center gap-2 border-l border-slate-200 pl-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteRuleId(null);
                                    void onDeleteRepricingRule(rule.id)
                                      .then(() =>
                                        onNotify?.(
                                          `Removed ${PLATFORM_NAMES[connection.platform]} rule "${rule.name}".`,
                                          'info',
                                        ),
                                      )
                                      .catch((err) =>
                                        onNotify?.(
                                          err instanceof Error
                                            ? err.message
                                            : 'Could not remove the repricing rule.',
                                          'error',
                                        ),
                                      );
                                  }}
                                  className="inline-flex min-h-[44px] sm:min-h-[32px] items-center rounded-lg border border-red-200 bg-red-50 px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                                >
                                  Confirm remove
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteRuleId(null)}
                                  className="inline-flex min-h-[44px] sm:min-h-[32px] items-center rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                                >
                                  Keep
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteRuleId(rule.id)}
                                className="inline-flex min-h-[44px] sm:min-h-[32px] items-center rounded-lg border border-red-200 bg-white px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/40 transition-colors"
                              >
                                Remove
                              </button>
                            ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-xs text-slate-500">
                    No {PLATFORM_NAMES[connection.platform]}-specific repricing rule yet. Add one below.
                  </p>
                )}

                {onSaveRepricingRule && (
                  <div className="space-y-3">
                    <button
                      type="button"
                      aria-expanded={addRuleOpen}
                      onClick={() => {
                        if (addRuleOpen) {
                          resetRuleDraft();
                          setAddRuleOpen(false);
                        } else {
                          resetRuleDraft();
                          setAddRuleOpen(true);
                        }
                      }}
                      className={`${SOFT_BUTTON_CLASS} w-full sm:w-auto`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Rule</span>
                      <ChevronDown
                        aria-hidden="true"
                        className={`h-3.5 w-3.5 transition-transform ${
                          addRuleOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {addRuleOpen && (
                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3.5 space-y-3">
                    <p className="text-xs font-semibold text-slate-800">
                      {editingRuleId
                        ? `Edit ${PLATFORM_NAMES[connection.platform]} Price Rule`
                        : `New ${PLATFORM_NAMES[connection.platform]} Price Rule`}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="block text-xs font-medium text-slate-700">
                        Rule Name
                        <input
                          type="text"
                          value={ruleNameDraft}
                          onChange={(e) => setRuleNameDraft(e.target.value)}
                          placeholder={`e.g. ${PLATFORM_NAMES[connection.platform]} Singles`}
                          className={INPUT_CLASS}
                        />
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Formula Mode
                        <select
                          value={ruleStrategyDraft}
                          onChange={(e) =>
                            setRuleStrategyDraft(e.target.value as RepricingStrategy)
                          }
                          className={INPUT_CLASS}
                        >
                          <option value="pct_above">% Above Market</option>
                          <option value="pct_below">% Below Market</option>
                          <option value="flat_above">$ Above Market</option>
                          <option value="flat_below">$ Below Market</option>
                          <option value="match_market">Match Market</option>
                          <option value="fee_offset">Fee Offset (Target Net %)</option>
                        </select>
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Adjustment (% or $)
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.1"
                          value={ruleAdjDraft}
                          onChange={(e) => setRuleAdjDraft(e.target.value)}
                          className={`${INPUT_CLASS} tabular-nums`}
                        />
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Floor Price ($)
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min={0}
                          value={ruleFloorDraft}
                          onChange={(e) => setRuleFloorDraft(e.target.value)}
                          className={`${INPUT_CLASS} tabular-nums`}
                        />
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Min Margin (%)
                        <input
                          type="number"
                          inputMode="numeric"
                          step="1"
                          min={0}
                          value={ruleMinMarginDraft}
                          onChange={(e) => setRuleMinMarginDraft(e.target.value)}
                          className={`${INPUT_CLASS} tabular-nums`}
                        />
                      </label>
                      <label className="block text-xs font-medium text-slate-700">
                        Rounding
                        <select
                          value={ruleRoundingDraft}
                          onChange={(e) =>
                            setRuleRoundingDraft(e.target.value as RepricingRoundingMode)
                          }
                          className={INPUT_CLASS}
                        >
                          <option value="charm">Charm (.99 / .49)</option>
                          <option value="quarter">Quarter (.25 / .50)</option>
                          <option value="nearest_dollar">Nearest Dollar</option>
                          <option value="exact">Exact</option>
                        </select>
                      </label>
                    </div>
                    <PriceRulePreviewStrip
                      preview={channelRulePreview}
                      currency={channelRuleCurrency}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="min-w-0 flex-1">
                        <ToggleRow
                          label="Apply automatically without waiting for approval"
                          description="Reprice live listings immediately when market price changes."
                          checked={ruleAutoApplyDraft}
                          onChange={setRuleAutoApplyDraft}
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            resetRuleDraft();
                            setAddRuleOpen(false);
                          }}
                          className={SECONDARY_BUTTON_CLASS}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingRule || channelRulePreview.hasZeroOrNegative}
                          title={
                            channelRulePreview.hasZeroOrNegative
                              ? 'Fix the $0.00 price example before saving.'
                              : undefined
                          }
                          onClick={() => void handleSaveChannelRule()}
                          className={`${PRIMARY_BUTTON_CLASS} disabled:cursor-not-allowed disabled:opacity-50`}
                        >
                          {savingRule ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Plus className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {savingRule
                              ? 'Saving...'
                              : editingRuleId
                                ? 'Save Changes'
                                : 'Add Rule'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                    )}
                  </div>
                )}
              </section>
              </div>
            );
          })()}

          </div>

          {/* Pinned Opaque Footer */}
          <div
            data-modal-footer="true"
            className="shrink-0 border-t border-slate-200 bg-white px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500" aria-live="polite">
                Changes apply to new {PLATFORM_NAMES[connection.platform]} listings and sync jobs.
                {isDirty && (
                  <span className="ml-2 font-medium text-amber-600">Unsaved changes</span>
                )}
              </p>
              <div className="flex items-center gap-2.5 ml-auto">
                <button
                  type="button"
                  onClick={handleCancelChanges}
                  className={SECONDARY_BUTTON_CLASS}
                >
                  {isDirty ? 'Cancel' : 'Close'}
                </button>
                <button
                  type="submit"
                  disabled={saving || !isDirty}
                  className={PRIMARY_BUTTON_CLASS}
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{saving ? 'Saving...' : 'Save Settings'}</span>
                </button>
              </div>
            </div>
          </div>
        </form>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {!editingTemplate ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {PLATFORM_NAMES[connection.platform]} Selling Templates
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Configure default titles, descriptions, tags, and notes for{' '}
                    {PLATFORM_NAMES[connection.platform]} listings.
                  </p>
                </div>
                {channelTemplates.length > 0 && (
                  <button
                    type="button"
                    onClick={openNewTemplate}
                    className={PRIMARY_BUTTON_CLASS}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>New {PLATFORM_NAMES[connection.platform]} Template</span>
                  </button>
                )}
              </div>

              {channelTemplates.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-3">
                  <p className="text-sm font-semibold text-slate-800">
                    No {PLATFORM_NAMES[connection.platform]} templates yet
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Create a reusable template with card placeholders so every{' '}
                    {PLATFORM_NAMES[connection.platform]} listing formats titles and descriptions
                    automatically.
                  </p>
                  <button
                    type="button"
                    onClick={openNewTemplate}
                    className={PRIMARY_BUTTON_CLASS}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>New {PLATFORM_NAMES[connection.platform]} Template</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {channelTemplates.map((tpl) => (
                    <div
                      key={tpl.id}
                      className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-slate-900">{tpl.name}</span>
                          {tpl.is_default && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                              <Star className="h-3 w-3 fill-emerald-600 text-emerald-600" />
                              <span>Default</span>
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-1.5 break-all">
                          {tpl.title_template}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => {
                            setTemplateError(null);
                            setEditingTemplate(tpl);
                          }}
                          className={COMPACT_SECONDARY_BUTTON_CLASS}
                        >
                          Edit
                        </button>
                        {!tpl.is_default && (
                          <button
                            type="button"
                            onClick={() => {
                              void onSetDefaultTemplate(tpl)
                                .then(() =>
                                  onNotify?.(`"${tpl.name}" set as default.`, 'success'),
                                )
                                .catch((err) =>
                                  onNotify?.(
                                    err instanceof Error
                                      ? err.message
                                      : 'Could not update the default template.',
                                    'error',
                                  ),
                                );
                            }}
                            className={COMPACT_SOFT_BUTTON_CLASS}
                          >
                            Set Default
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDuplicateTemplate(tpl)}
                          className={COMPACT_SECONDARY_BUTTON_CLASS}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          <span>Duplicate</span>
                        </button>
                        {confirmDeleteTemplateId === tpl.id ? (
                          <div className="ml-auto flex items-center gap-2 border-l border-slate-200 pl-2">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteTemplateId(null);
                                void onDeleteTemplate(tpl.id)
                                  .then(() => onNotify?.(`Deleted "${tpl.name}".`, 'info'))
                                  .catch((err) =>
                                    onNotify?.(
                                      err instanceof Error
                                        ? err.message
                                        : 'Could not delete the template.',
                                      'error',
                                    ),
                                  );
                              }}
                              className={`${COMPACT_DANGER_BUTTON_CLASS} min-h-[44px] sm:min-h-[36px]`}
                            >
                              Confirm delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTemplateId(null)}
                              className={`${COMPACT_SECONDARY_BUTTON_CLASS} min-h-[44px] sm:min-h-[36px]`}
                            >
                              Keep
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTemplateId(tpl.id)}
                            className={`${COMPACT_DANGER_BUTTON_CLASS} ml-auto min-h-[44px] sm:min-h-[36px]`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-5">
              {templateError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                  {templateError}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Editor Form */}
                <div className="lg:col-span-7 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                    <label className="block text-xs font-medium text-slate-700">
                      Template Name
                      <input
                        type="text"
                        value={editingTemplate.name}
                        onChange={(e) =>
                          setEditingTemplate({...editingTemplate, name: e.target.value})
                        }
                        className={INPUT_CLASS}
                      />
                    </label>
                    <ToggleRow
                      label={`Default for ${PLATFORM_NAMES[connection.platform]}`}
                      description="Use this template automatically for new listings on this marketplace."
                      checked={editingTemplate.is_default}
                      onChange={(next) =>
                        setEditingTemplate({...editingTemplate, is_default: next})
                      }
                    />
                  </div>

                  {/* Click-to-insert dynamic card placeholders */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                      <span>Insert Card Placeholder (into {activeTemplateField})</span>
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {LISTING_MERGE_TOKENS.map((token) => (
                        <button
                          key={token}
                          type="button"
                          onClick={() => insertTokenAtCursor(token)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-mono text-slate-700 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-800 motion-safe:transition-colors"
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
                      className={INPUT_CLASS}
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
                      className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15"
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
                        className={INPUT_CLASS}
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
                        className={INPUT_CLASS}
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
                      className={INPUT_CLASS}
                    />
                  </label>
                </div>

                {/* Live Preview Card */}
                {renderedTemplatePreview && (
                  <div className="lg:col-span-5 lg:sticky lg:top-4 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">Live Preview</span>
                      {inventoryItems.length > 0 && (
                        <select
                          value={previewCard.id}
                          onChange={(e) => setPreviewCardId(e.target.value)}
                          aria-label="Sample card for preview"
                          className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-700"
                        >
                          {inventoryItems.slice(0, 12).map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.title} ({item.condition})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                      <p className="text-xs font-semibold text-slate-900">
                        {renderedTemplatePreview.title}
                      </p>
                      <p className="text-xs text-slate-600 whitespace-pre-line leading-relaxed">
                        {renderedTemplatePreview.description}
                      </p>
                      {renderedTemplatePreview.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-2">
                          {renderedTemplatePreview.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600"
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

            </div>
          )}
        </div>

        <div
          data-modal-footer="true"
          className="shrink-0 border-t border-slate-200 bg-white px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6"
        >
          <div className="flex items-center justify-end gap-2.5">
            {editingTemplate ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditingTemplate(null);
                    setTemplateError(null);
                  }}
                  className={SECONDARY_BUTTON_CLASS}
                >
                  Back to Templates
                </button>
                <button
                  type="button"
                  disabled={savingTemplate}
                  onClick={() => void handleSaveTemplateDraft()}
                  className={PRIMARY_BUTTON_CLASS}
                >
                  {savingTemplate && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{savingTemplate ? 'Saving...' : 'Save Template'}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className={SECONDARY_BUTTON_CLASS}
              >
                Close
              </button>
            )}
          </div>
        </div>
        </div>
      )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(drawerContent, document.body) : drawerContent;
}
