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
import {useMemo, useRef, useState, type FormEvent} from 'react';
import {calculatePlatformFees, formatCurrency} from '@/src/lib/formatters';
import {
  buildDefaultTemplateForPlatform,
  DEFAULT_CONDITION_MAPPING,
  DEFAULT_MAX_TITLE_LENGTH,
} from '@/src/lib/templates/defaults';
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
  const [editing, setEditing] = useState<ListingTemplate | null>(null);
  const [previewCardId, setPreviewCardId] = useState<string>(inventoryItems[0]?.id ?? '');
  const [shopifyHtmlMode, setShopifyHtmlMode] = useState<'formatted' | 'raw'>('formatted');
  const [activeTargetField, setActiveTargetField] = useState<'title' | 'description' | 'tags'>('title');
  const [saving, setSaving] = useState(false);

  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const descInputRef = useRef<HTMLTextAreaElement | null>(null);
  const tagsInputRef = useRef<HTMLInputElement | null>(null);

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
    await onSaveTemplate({
      ...tpl,
      id: crypto.randomUUID(),
      name: `${tpl.name} (Copy)`,
      is_default: false,
      created_at: now,
      updated_at: now,
    });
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
      setEditing(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Per-Marketplace Listing Templates
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Automatically format titles, HTML or plain-text descriptions, mapped conditions, and channel attributes when pushing inventory live.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {PLATFORMS.map((platform) => (
            <button
              key={platform}
              type="button"
              onClick={() => openNewTemplate(platform)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5 text-blue-600" />
              <span>New {PLATFORM_LABELS[platform]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Platform-grouped cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {PLATFORMS.map((platform) => {
          const list = templates.filter((t) => t.platform === platform);
          return (
            <div key={platform} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-5 py-3">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {PLATFORM_LABELS[platform]} Templates
                  </h3>
                  <span className="font-mono-tabular text-xs text-slate-500">
                    Max {DEFAULT_MAX_TITLE_LENGTH[platform]} chars
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => openNewTemplate(platform)}
                  className="text-xs font-semibold text-blue-600 hover:underline"
                >
                  + Add
                </button>
              </div>

              <div className="divide-y divide-slate-100">
                {list.length === 0 ? (
                  <div className="px-5 py-6 text-xs text-slate-500">
                    No templates configured for {PLATFORM_LABELS[platform]}.
                  </div>
                ) : (
                  list.map((tpl) => (
                    <div key={tpl.id} className="px-5 py-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">{tpl.name}</span>
                          {tpl.is_default && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                              <Check className="h-3 w-3" />
                              Default
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {!tpl.is_default && (
                            <button
                              type="button"
                              onClick={() => void onSetDefaultTemplate(tpl)}
                              className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Set Default
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditing({...tpl})}
                            className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDuplicate(tpl)}
                            className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                            title="Duplicate template"
                            aria-label={`Duplicate ${tpl.name}`}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          {list.length > 1 && (
                            <button
                              type="button"
                              onClick={() => void onDeleteTemplate(tpl.id)}
                              className="rounded-md border border-slate-200 p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                              title="Delete template"
                              aria-label={`Delete ${tpl.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="font-mono-tabular text-xs text-slate-600 bg-slate-50 rounded-lg px-3 py-1.5">
                        {tpl.title_template}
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
          onSubmit={handleSave}
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 bg-slate-50/70">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-blue-600" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Template Builder — {PLATFORM_LABELS[editing.platform]}
                </h3>
                <p className="text-xs text-slate-500">
                  Click any merge token chip to insert at cursor in Title, Description, or Tags.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Template'}
              </button>
            </div>
          </div>

          {/* Clickable Merge Token Toolbar */}
          <div className="border-b border-slate-100 px-5 py-2.5 bg-slate-50/40 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mr-1">
              Insert into {activeTargetField}:
            </span>
            {LISTING_MERGE_TOKENS.map((token) => (
              <button
                key={token}
                type="button"
                onClick={() => insertTokenAtCursor(token)}
                className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono-tabular text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700"
              >
                {token}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-slate-200">
            {/* Left: Form Inputs (7 cols) */}
            <div className="xl:col-span-7 p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Template Name
                  </label>
                  <input
                    type="text"
                    required
                    value={editing.name}
                    onChange={(e) => setEditing({...editing, name: e.target.value})}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Max Title Length
                  </label>
                  <input
                    type="number"
                    min={20}
                    max={255}
                    value={editing.max_title_length}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        max_title_length: Math.max(20, Number.parseInt(e.target.value, 10) || 80),
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono-tabular focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-700">Title Template</label>
                  <span className="font-mono-tabular text-[11px] text-slate-500">
                    Rendered: {renderedPreview.title.length} / {editing.max_title_length}
                  </span>
                </div>
                <input
                  ref={titleInputRef}
                  type="text"
                  required
                  value={editing.title_template}
                  onFocus={() => setActiveTargetField('title')}
                  onChange={(e) => setEditing({...editing, title_template: e.target.value})}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {editing.platform === 'shopify'
                    ? 'Description HTML Template'
                    : 'Description Template'}
                </label>
                <textarea
                  ref={descInputRef}
                  rows={4}
                  value={editing.description_template}
                  onFocus={() => setActiveTargetField('description')}
                  onChange={(e) => setEditing({...editing, description_template: e.target.value})}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tags Template (comma-separated)
                </label>
                <input
                  ref={tagsInputRef}
                  type="text"
                  value={editing.tags_template}
                  onFocus={() => setActiveTargetField('tags')}
                  onChange={(e) => setEditing({...editing, tags_template: e.target.value})}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-tabular text-xs focus:border-blue-600 focus:outline-none"
                />
              </div>

              {/* Condition Mapping */}
              <div className="rounded-lg border border-slate-200 p-3.5 space-y-2.5">
                <div className="text-xs font-semibold text-slate-800">
                  Condition Mapping ({PLATFORM_LABELS[editing.platform]})
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {(['NM', 'LP', 'MP', 'HP', 'DMG'] as const).map((condKey) => (
                    <div key={condKey}>
                      <label className="block text-[11px] font-mono-tabular text-slate-500 mb-1">
                        {condKey} →
                      </label>
                      <input
                        type="text"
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
                        className="w-full rounded border border-slate-300 px-2 py-1 text-xs focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Platform-Specific Dynamic Fields */}
              {editing.platform === 'ebay' && (
                <div className="rounded-lg border border-slate-200 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      eBay Category ID
                    </label>
                    <input
                      type="text"
                      value={String(editing.category_config?.category_id ?? '183454')}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          category_config: {...editing.category_config, category_id: e.target.value},
                        })
                      }
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Shipping Policy ID
                    </label>
                    <input
                      type="text"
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
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Return Policy ID
                    </label>
                    <input
                      type="text"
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
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-tabular text-xs"
                    />
                  </div>
                </div>
              )}

              {editing.platform === 'shopify' && (
                <div className="rounded-lg border border-slate-200 p-3.5 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Product Type
                      </label>
                      <input
                        type="text"
                        value={String(editing.category_config?.product_type ?? '')}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            category_config: {...editing.category_config, product_type: e.target.value},
                          })
                        }
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Vendor</label>
                      <input
                        type="text"
                        value={String(editing.category_config?.vendor ?? '')}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            category_config: {...editing.category_config, vendor: e.target.value},
                          })
                        }
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-4">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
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
                      <span>Track Inventory (Anti-Oversell)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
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
                      <span>Requires Shipping</span>
                    </label>
                  </div>
                </div>
              )}

              {editing.platform === 'wix' && (
                <div className="rounded-lg border border-slate-200 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Storefront Ribbon
                    </label>
                    <input
                      type="text"
                      value={String(editing.platform_attributes?.ribbon ?? '')}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          platform_attributes: {...editing.platform_attributes, ribbon: e.target.value},
                        })
                      }
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Shipping Profile
                    </label>
                    <input
                      type="text"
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
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 pb-1.5">
                    <input
                      type="checkbox"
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
                    <span>Manage Variants</span>
                  </label>
                </div>
              )}

              {editing.platform === 'square' && (
                <div className="rounded-lg border border-slate-200 p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      POS Category Name
                    </label>
                    <input
                      type="text"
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
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Variation Name
                    </label>
                    <input
                      type="text"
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
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Receipt Label
                    </label>
                    <input
                      type="text"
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
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Right: Live Card Preview (5 cols) */}
            <div className="xl:col-span-5 p-5 bg-slate-50/40 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Live Card Preview
                </span>
                <select
                  value={previewCard.id}
                  onChange={(e) => setPreviewCardId(e.target.value)}
                  className="max-w-[230px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  {inventoryItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title} ({item.sku})
                    </option>
                  ))}
                </select>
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
                    <span className="font-mono-tabular">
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
