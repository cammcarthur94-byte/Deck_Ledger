import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Eye,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {calculatePlatformFees, formatCurrency} from '@/src/lib/formatters';
import {Badge} from '@/src/components/ui/Badge';
import {Checkbox} from '@/src/components/ui/BooleanControls';
import {Button} from '@/src/components/ui/Button';
import {Field, Input, Select, Textarea} from '@/src/components/ui/FormControls';
import {useToast} from '@/src/components/ui/ToastProvider';
import {
  buildDefaultTemplateForPlatform,
  DEFAULT_CONDITION_MAPPING,
  DEFAULT_MAX_TITLE_LENGTH,
} from '@/src/lib/templates/defaults';
import {optimizeListingTitle} from '@/src/lib/marketplaces/titleOptimizer';
import {
  inventoryItemToTemplateInput,
  LISTING_MERGE_TOKENS,
  renderListingTemplate,
  sanitizeTemplateHtml,
} from '@/src/lib/templates/renderer';
import type {
  InventoryItem,
  ListingTemplate,
  MarketplacePlatform,
  PlatformFeeConfig,
} from '@/src/types/domain';

interface ListingTemplatesTabProps {
  orgId: string;
  templates: ListingTemplate[];
  inventoryItems: InventoryItem[];
  feeConfigs: PlatformFeeConfig[];
  onSaveTemplate: (template: ListingTemplate) => Promise<void>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
  onSetDefaultTemplate: (template: ListingTemplate) => Promise<void>;
}

const PLATFORM_LABELS: Record<MarketplacePlatform, string> = {
  ebay: 'eBay',
  shopify: 'Shopify',
  wix: 'Wix',
  square: 'Square',
  mana_pool: 'Mana Pool',
  woocommerce: 'WooCommerce',
  tcgplayer: 'TCGplayer',
  cardmarket: 'Cardmarket',
};

const PLATFORMS: MarketplacePlatform[] = [
  'ebay',
  'shopify',
  'wix',
  'square',
  'mana_pool',
  'woocommerce',
  'tcgplayer',
  'cardmarket',
];

export function ListingTemplatesTab({
  orgId,
  templates,
  inventoryItems,
  feeConfigs,
  onSaveTemplate,
  onDeleteTemplate,
  onSetDefaultTemplate,
}: ListingTemplatesTabProps) {
  const {showToast} = useToast();
  const [editing, setEditing] = useState<ListingTemplate | null>(null);
  const [previewCardId, setPreviewCardId] = useState<string>(inventoryItems[0]?.id ?? '');
  const [shopifyHtmlMode, setShopifyHtmlMode] = useState<'formatted' | 'raw'>('formatted');
  const [activeTargetField, setActiveTargetField] = useState<'title' | 'description' | 'tags'>('title');
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const descInputRef = useRef<HTMLTextAreaElement | null>(null);
  const tagsInputRef = useRef<HTMLInputElement | null>(null);
  const builderRef = useRef<HTMLFormElement | null>(null);
  const pickerRootRef = useRef<HTMLDivElement | null>(null);
  const pickerButtonRef = useRef<HTMLButtonElement | null>(null);
  const pickerPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!editing) return;
    const frame = window.requestAnimationFrame(() => {
      builderRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'});
      titleInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editing?.id]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!pickerRootRef.current?.contains(event.target as Node)) {
        setPickerOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setPickerOpen(false);
      window.setTimeout(() => pickerButtonRef.current?.focus({preventScroll: true}), 0);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    const frame = window.requestAnimationFrame(() => {
      pickerPanelRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [pickerOpen]);

  const previewCard = useMemo(() => {
    const found = inventoryItems.find((i) => i.id === previewCardId) ?? inventoryItems[0];
    if (found) {
      return found;
    }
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
    } satisfies InventoryItem;
  }, [inventoryItems, previewCardId, orgId]);

  const renderedPreview = useMemo(() => {
    if (!editing) {
      return null;
    }
    return renderListingTemplate(editing, inventoryItemToTemplateInput(previewCard));
  }, [editing, previewCard]);

  const previewFees = useMemo(() => {
    if (!editing) {
      return {estimatedFees: 0, estimatedEarnings: 0};
    }
    const price = previewCard.list_price > 0 ? previewCard.list_price : (previewCard.market_price ?? 0);
    return calculatePlatformFees(editing.platform, price, feeConfigs);
  }, [editing, previewCard, feeConfigs]);

  const openNewTemplate = (platform: MarketplacePlatform) => {
    const base = buildDefaultTemplateForPlatform(orgId, platform, {
      id: crypto.randomUUID(),
      name: `${PLATFORM_LABELS[platform]} Custom Template`,
      is_default: !templates.some((t) => t.platform === platform && t.is_default),
    });
    setEditing(base);
  };

  const handleDuplicate = async (tpl: ListingTemplate) => {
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
      showToast(`Duplicated ${tpl.name}.`, 'success');
    } catch (err) {
      showToast(
        'Could not duplicate template',
        'error',
        err instanceof Error ? err.message : 'Please try again.',
      );
    }
  };

  const handleSetDefault = async (tpl: ListingTemplate) => {
    try {
      await onSetDefaultTemplate(tpl);
      showToast(`${tpl.name} is now the default template.`, 'success');
    } catch (err) {
      showToast(
        'Could not set default template',
        'error',
        err instanceof Error ? err.message : 'Please try again.',
      );
    }
  };

  const handleDelete = async (tpl: ListingTemplate) => {
    try {
      await onDeleteTemplate(tpl.id);
      setPendingDeleteId(null);
      showToast(`Deleted ${tpl.name}.`, 'success');
    } catch (err) {
      showToast(
        'Could not delete template',
        'error',
        err instanceof Error ? err.message : 'Please try again.',
      );
    }
  };

  const insertTokenAtCursor = (token: string) => {
    if (!editing) {
      return;
    }
    const ref =
      activeTargetField === 'title'
        ? titleInputRef.current
        : activeTargetField === 'description'
          ? descInputRef.current
          : tagsInputRef.current;

    const currentVal =
      activeTargetField === 'title'
        ? editing.title_template
        : activeTargetField === 'description'
          ? editing.description_template
          : editing.tags_template;

    let nextVal = `${currentVal}${currentVal && !currentVal.endsWith(' ') ? ' ' : ''}${token}`;
    if (ref && typeof ref.selectionStart === 'number' && typeof ref.selectionEnd === 'number') {
      const start = ref.selectionStart;
      const end = ref.selectionEnd;
      nextVal = currentVal.slice(0, start) + token + currentVal.slice(end);
    }

    setEditing({
      ...editing,
      ...(activeTargetField === 'title' ? {title_template: nextVal} : {}),
      ...(activeTargetField === 'description' ? {description_template: nextVal} : {}),
      ...(activeTargetField === 'tags' ? {tags_template: nextVal} : {}),
    });
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) {
      return;
    }
    setSaving(true);
    try {
      await onSaveTemplate({
        ...editing,
        updated_at: new Date().toISOString(),
      });
      showToast(`Saved ${editing.name}.`, 'success');
      setEditing(null);
    } catch (err) {
      showToast(
        'Could not save template',
        'error',
        err instanceof Error ? err.message : 'Please try again.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Per-Marketplace Listing Templates
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Automatically format titles, HTML or plain-text descriptions, mapped conditions, and channel attributes when pushing inventory live.
          </p>
        </div>
        <div ref={pickerRootRef} className="relative flex flex-wrap items-center gap-2">
          <button
            ref={pickerButtonRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={pickerOpen}
            aria-controls="listing-template-picker"
            onClick={() => setPickerOpen((prev) => !prev)}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 sm:min-h-[36px]"
          >
            <Plus className="h-3.5 w-3.5" />
            New Template
          </button>
          {pickerOpen && (
            <div
              ref={pickerPanelRef}
              id="listing-template-picker"
              role="menu"
              aria-label="Choose a channel for the new template"
              className="absolute right-0 top-full z-30 mt-1.5 w-64 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl"
            >
              <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Choose a channel
              </div>
              <div className="grid grid-cols-2 gap-1">
                {PLATFORMS.map((platform) => (
                  <button
                    key={platform}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setPickerOpen(false);
                      openNewTemplate(platform);
                    }}
                    className="min-h-[44px] rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-inset"
                  >
                    {PLATFORM_LABELS[platform]}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Platform-grouped cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {PLATFORMS.map((platform) => {
          const list = templates.filter((t) => t.platform === platform);
          return (
            <div key={platform} className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-5 py-3">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {PLATFORM_LABELS[platform]} Templates
                  </h3>
                  <span className="font-mono-tabular text-xs text-slate-500">
                    Max {DEFAULT_MAX_TITLE_LENGTH[platform]} chars
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="compact"
                  onClick={() => openNewTemplate(platform)}
                  className="min-h-[44px] px-2 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 sm:min-h-[36px]"
                >
                  + Add
                </Button>
              </div>

              <div className="divide-y divide-slate-100">
                {list.length === 0 ? (
                  <div className="px-5 py-6 text-xs text-slate-500">
                    No templates configured for {PLATFORM_LABELS[platform]}.
                  </div>
                ) : (
                  list.map((tpl) => (
                    <div key={tpl.id} className="px-4 py-3 sm:px-5 sm:py-3.5 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-semibold text-slate-900">
                          {tpl.name}
                        </span>
                        {tpl.is_default && (
                          <Badge variant="success" className="shrink-0">
                            <Check className="h-3 w-3" />
                            Default
                          </Badge>
                        )}
                      </div>
                      <div className="truncate rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono-tabular text-[11px] text-slate-600">
                        {tpl.title_template}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                        <Button
                          variant="secondary"
                          size="compact"
                          onClick={() => setEditing({...tpl})}
                          className="min-h-[44px] px-3 py-1.5 sm:min-h-[32px]"
                        >
                          Edit
                        </Button>
                        {!tpl.is_default && (
                          <Button
                            variant="secondary"
                            size="compact"
                            onClick={() => void handleSetDefault(tpl)}
                            className="min-h-[44px] px-3 py-1.5 sm:min-h-[32px]"
                          >
                            Set Default
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="compact"
                          onClick={() => void handleDuplicate(tpl)}
                          title="Duplicate template"
                          aria-label={`Duplicate ${tpl.name}`}
                          className="min-h-[44px] min-w-[44px] px-2.5 py-1.5 sm:min-h-[32px] sm:min-w-[32px]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        {list.length > 1 &&
                          (pendingDeleteId === tpl.id ? (
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2 py-1">
                              <span className="text-[11px] font-medium text-red-800">Delete?</span>
                              <Button
                                variant="secondary"
                                size="compact"
                                onClick={() => setPendingDeleteId(null)}
                                className="min-h-[44px] px-2.5 sm:min-h-[32px]"
                              >
                                Cancel
                              </Button>
                              <Button
                                variant="danger"
                                size="compact"
                                onClick={() => void handleDelete(tpl)}
                                className="min-h-[44px] px-2.5 sm:min-h-[32px]"
                              >
                                Confirm
                              </Button>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5">
                              <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-slate-200" />
                              <Button
                                variant="danger"
                                size="compact"
                                onClick={() => setPendingDeleteId(tpl.id)}
                                title="Delete template"
                                aria-label={`Delete ${tpl.name}`}
                                className="min-h-[44px] min-w-[44px] border-slate-200 px-2.5 py-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 sm:min-h-[32px] sm:min-w-[32px]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </span>
                          ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Template Builder + Live Preview */}
      {editing && renderedPreview && (
        <form
          ref={builderRef}
          onSubmit={handleSave}
          className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 bg-slate-50/70">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-600" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Template Builder — {PLATFORM_LABELS[editing.platform]}
                </h3>
                <p className="text-xs text-slate-500">
                  Click any dynamic field chip to insert at cursor in Title, Description, or Tags.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="compact"
                onClick={() => setEditing(null)}
                className="min-h-[44px] sm:min-h-[36px]"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="compact"
                loading={saving}
                className="min-h-[44px] sm:min-h-[36px]"
              >
                {saving ? 'Saving...' : 'Save Template'}
              </Button>
            </div>
          </div>

          {/* Clickable Merge Token Toolbar */}
          <div className="border-b border-slate-100 px-5 py-2.5 bg-slate-50/40 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mr-1">
              Insert dynamic field into {activeTargetField}:
            </span>
            <div className="flex max-w-full items-center gap-1.5 overflow-x-auto pb-0.5">
              {LISTING_MERGE_TOKENS.map((token) => (
                <button
                  key={token}
                  type="button"
                  onClick={() => insertTokenAtCursor(token)}
                  className="min-h-[44px] shrink-0 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono-tabular text-[11px] font-medium text-slate-700 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-700 sm:min-h-[32px]"
                >
                  {token}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-slate-200">
            {/* Left: Form Inputs (7 cols) */}
            <div className="xl:col-span-7 p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field label="Template Name" className="sm:col-span-2" required>
                  <Input
                    type="text"
                    className="mt-1.5"
                    required
                    value={editing.name}
                    onChange={(e) => setEditing({...editing, name: e.target.value})}
                  />
                </Field>
                <Field label="Max Title Length">
                  <Input
                    type="number"
                    numeric
                    className="mt-1.5"
                    min={20}
                    max={255}
                    value={editing.max_title_length}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        max_title_length: Math.max(20, Number.parseInt(e.target.value, 10) || 80),
                      })
                    }
                  />
                </Field>
              </div>

              <Field
                label="Title Template"
                required
                helper={`Rendered: ${renderedPreview.title.length} / ${editing.max_title_length}`}
              >
                <Input
                  ref={titleInputRef}
                  type="text"
                  required
                  className="mt-1.5 font-mono-tabular"
                  value={editing.title_template}
                  onFocus={() => setActiveTargetField('title')}
                  onChange={(e) => setEditing({...editing, title_template: e.target.value})}
                />
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`font-mono-tabular text-[11px] font-semibold ${
                      renderedPreview.title.length > editing.max_title_length
                        ? 'text-rose-600'
                        : renderedPreview.title.length > 75
                          ? 'text-amber-600'
                          : 'text-slate-500'
                    }`}
                  >
                    {renderedPreview.title.length} / {editing.max_title_length} chars
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const optimized = optimizeListingTitle(
                        inventoryItemToTemplateInput(previewCard),
                        {maxLength: editing.max_title_length || 80},
                      );
                      setEditing({...editing, title_template: optimized.title});
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 sm:min-h-[34px]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Optimize for {editing.max_title_length || 80} chars
                  </button>
                </div>
              </Field>

              <Field
                label={
                  editing.platform === 'shopify'
                    ? 'Description HTML Template'
                    : 'Description Template'
                }
              >
                <Textarea
                  ref={descInputRef}
                  rows={4}
                  className="mt-1.5 font-mono-tabular"
                  value={editing.description_template}
                  onFocus={() => setActiveTargetField('description')}
                  onChange={(e) => setEditing({...editing, description_template: e.target.value})}
                />
              </Field>

              <Field label="Tags Template (comma-separated)">
                <Input
                  ref={tagsInputRef}
                  type="text"
                  className="mt-1.5 font-mono-tabular"
                  value={editing.tags_template}
                  onFocus={() => setActiveTargetField('tags')}
                  onChange={(e) => setEditing({...editing, tags_template: e.target.value})}
                />
              </Field>

              {/* Condition Mapping */}
              <div className="rounded-lg border border-slate-200 p-3.5 space-y-2.5">
                <div className="text-xs font-semibold text-slate-800">
                  Condition Mapping ({PLATFORM_LABELS[editing.platform]})
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {(['NM', 'LP', 'MP', 'HP', 'DMG'] as const).map((condKey) => (
                    <Field key={condKey} label={`${condKey} →`}>
                      <Input
                        type="text"
                        className="mt-1.5 px-2 font-mono-tabular"
                        value={
                          editing.condition_mapping?.[condKey] ??
                          DEFAULT_CONDITION_MAPPING[condKey]
                        }
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            condition_mapping: {
                              ...DEFAULT_CONDITION_MAPPING,
                              ...editing.condition_mapping,
                              [condKey]: e.target.value,
                            },
                          })
                        }
                      />
                    </Field>
                  ))}
                </div>
              </div>

              {/* Platform-Specific Dynamic Fields */}
              {editing.platform === 'ebay' && (
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 p-3.5 sm:grid-cols-3">
                  <Field label="eBay Category ID">
                    <Input
                      type="text"
                      className="mt-1.5 font-mono-tabular"
                      value={String(editing.category_config?.category_id ?? '183454')}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          category_config: {...editing.category_config, category_id: e.target.value},
                        })
                      }
                    />
                  </Field>
                  <Field label="Shipping Policy ID">
                    <Input
                      type="text"
                      className="mt-1.5 font-mono-tabular"
                      value={String(editing.shipping_config?.shipping_policy_id ?? '')}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          shipping_config: {
                            ...editing.shipping_config,
                            shipping_policy_id: e.target.value,
                          },
                        })
                      }
                    />
                  </Field>
                  <Field label="Return Policy ID">
                    <Input
                      type="text"
                      className="mt-1.5 font-mono-tabular"
                      value={String(editing.shipping_config?.return_policy_id ?? '')}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          shipping_config: {
                            ...editing.shipping_config,
                            return_policy_id: e.target.value,
                          },
                        })
                      }
                    />
                  </Field>
                </div>
              )}

              {editing.platform === 'shopify' && (
                <div className="space-y-3 rounded-xl border border-slate-200 p-3.5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Product Type">
                      <Input
                        type="text"
                        className="mt-1.5"
                        value={String(editing.category_config?.product_type ?? '')}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            category_config: {...editing.category_config, product_type: e.target.value},
                          })
                        }
                      />
                    </Field>
                    <Field label="Vendor">
                      <Input
                        type="text"
                        className="mt-1.5"
                        value={String(editing.category_config?.vendor ?? '')}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            category_config: {...editing.category_config, vendor: e.target.value},
                          })
                        }
                      />
                    </Field>
                  </div>
                  <div className="flex flex-wrap gap-4">
                    <Checkbox
                      label="Track Inventory (Anti-Oversell)"
                      checked={Boolean(editing.platform_attributes?.track_inventory ?? true)}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          platform_attributes: {
                            ...editing.platform_attributes,
                            track_inventory: e.target.checked,
                          },
                        })
                      }
                    />
                    <Checkbox
                      label="Requires Shipping"
                      checked={Boolean(editing.shipping_config?.requires_shipping ?? true)}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          shipping_config: {
                            ...editing.shipping_config,
                            requires_shipping: e.target.checked,
                          },
                        })
                      }
                    />
                  </div>
                </div>
              )}

              {editing.platform === 'wix' && (
                <div className="grid grid-cols-1 items-end gap-3 rounded-xl border border-slate-200 p-3.5 sm:grid-cols-3">
                  <Field label="Storefront Ribbon">
                    <Input
                      type="text"
                      className="mt-1.5"
                      value={String(editing.platform_attributes?.ribbon ?? '')}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          platform_attributes: {...editing.platform_attributes, ribbon: e.target.value},
                        })
                      }
                    />
                  </Field>
                  <Field label="Shipping Profile">
                    <Input
                      type="text"
                      className="mt-1.5"
                      value={String(editing.shipping_config?.shipping_profile ?? '')}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          shipping_config: {
                            ...editing.shipping_config,
                            shipping_profile: e.target.value,
                          },
                        })
                      }
                    />
                  </Field>
                  <div className="pb-2.5">
                    <Checkbox
                      label="Manage Variants"
                      checked={Boolean(editing.platform_attributes?.manage_variants ?? false)}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          platform_attributes: {
                            ...editing.platform_attributes,
                            manage_variants: e.target.checked,
                          },
                        })
                      }
                    />
                  </div>
                </div>
              )}

              {editing.platform === 'square' && (
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 p-3.5 sm:grid-cols-3">
                  <Field label="POS Category Name">
                    <Input
                      type="text"
                      className="mt-1.5"
                      value={String(editing.category_config?.category_name ?? '')}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          category_config: {
                            ...editing.category_config,
                            category_name: e.target.value,
                          },
                        })
                      }
                    />
                  </Field>
                  <Field label="Variation Name">
                    <Input
                      type="text"
                      className="mt-1.5"
                      value={String(editing.platform_attributes?.item_variation_name ?? '')}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          platform_attributes: {
                            ...editing.platform_attributes,
                            item_variation_name: e.target.value,
                          },
                        })
                      }
                    />
                  </Field>
                  <Field label="Receipt Label">
                    <Input
                      type="text"
                      className="mt-1.5"
                      value={String(editing.platform_attributes?.receipt_label ?? '')}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          platform_attributes: {
                            ...editing.platform_attributes,
                            receipt_label: e.target.value,
                          },
                        })
                      }
                    />
                  </Field>
                </div>
              )}
            </div>

            {/* Right: Live Card Preview (5 cols) */}
            <div className="xl:col-span-5 p-5 bg-slate-50/40 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Live Card Preview
                </span>
                <Select
                  value={previewCard.id}
                  onChange={(e) => setPreviewCardId(e.target.value)}
                  aria-label="Preview card"
                  className="sm:w-72"
                >
                  {inventoryItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title} ({item.sku})
                    </option>
                  ))}
                </Select>
              </div>

              {renderedPreview.warnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>{renderedPreview.warnings.join(' ')}</div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                    <span>Rendered Title</span>
                    <span
                      className={`font-mono-tabular font-semibold ${
                        renderedPreview.title.length > editing.max_title_length
                          ? 'text-rose-600'
                          : renderedPreview.title.length > 75
                            ? 'text-amber-600'
                            : 'text-slate-500'
                      }`}
                    >
                      {renderedPreview.title.length} / {editing.max_title_length} chars
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 break-words">
                    {renderedPreview.title}
                  </div>
                </div>

                <div className="border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] text-slate-500">Rendered Description</span>
                    {editing.platform === 'shopify' && (
                      <div className="inline-flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                        <button
                          type="button"
                          onClick={() => setShopifyHtmlMode('formatted')}
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
                            shopifyHtmlMode === 'formatted'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600'
                          }`}
                        >
                          <Eye className="h-3 w-3" />
                          <span>Formatted</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShopifyHtmlMode('raw')}
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
                            shopifyHtmlMode === 'raw'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600'
                          }`}
                        >
                          <Code2 className="h-3 w-3" />
                          <span>Raw HTML</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {editing.platform === 'shopify' && shopifyHtmlMode === 'formatted' ? (
                    <div
                      className="text-xs text-slate-700 leading-relaxed space-y-1 [&_ul]:list-disc [&_ul]:pl-4 [&_strong]:font-semibold"
                      dangerouslySetInnerHTML={{
                        __html: sanitizeTemplateHtml(renderedPreview.description),
                      }}
                    />
                  ) : (
                    <pre className="whitespace-pre-wrap font-mono-tabular text-xs text-slate-700 bg-slate-50 rounded-lg p-2.5">
                      {renderedPreview.description}
                    </pre>
                  )}
                </div>

                {renderedPreview.tags.length > 0 && (
                  <div className="border-t border-slate-100 pt-2.5 text-xs text-slate-600">
                    <span className="text-[11px] text-slate-500 mr-1.5">Tags:</span>
                    <span>{renderedPreview.tags.join(', ')}</span>
                  </div>
                )}

                <div className="border-t border-slate-100 pt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600">
                    Condition:{' '}
                    <span className="font-semibold text-slate-900">
                      {renderedPreview.condition}
                    </span>
                  </span>
                  <span className="font-mono-tabular text-slate-700">
                    Est. Fees {formatCurrency(previewFees.estimatedFees)} · Net{' '}
                    <span className="font-semibold text-emerald-700">
                      {formatCurrency(previewFees.estimatedEarnings)}
                    </span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
