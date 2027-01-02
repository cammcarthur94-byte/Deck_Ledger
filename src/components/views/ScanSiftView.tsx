import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  Image as ImageIcon,
  Lock,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {FEATURES} from '@/src/config/features';
import {HotkeyToolbarControls, ShortcutSheetModal} from '@/src/components/ShortcutSheetModal';
import {useToast} from '@/src/components/ui/ToastProvider';
import {
  stepRowIndex,
  useHotkeys,
  useHotkeysEnabled,
  useRowFlash,
  type HotkeyBinding,
} from '@/src/hooks/useHotkeys';
import {getDisplayMarketPrice, getOrgCurrencyContext} from '@/src/lib/currency';
import {formatFinishLabel, formatImageQualityLabel} from '@/src/lib/merchantLabels';
import {
  deriveConditionsFromRule,
  evaluateSiftCandidate,
  validateSiftRuleDraft,
  type SiftEvaluationCandidate,
} from '@/src/lib/sifting/siftEngine';
import {
  MANUAL_REVIEW_CHUTE_CODE,
  resolveBinChuteCode,
  SORTER_CHUTE_CODES,
} from '@/src/lib/sorter/bridge';
import type {
  MarketplacePlatform,
  ScanItem,
  SiftBin,
  SiftCondition,
  SiftConditionField,
  SiftConditionOperator,
  SiftCumulativeAction,
  SiftMatchMode,
  SiftRule,
  TenantWorkspace,
} from '@/src/types/domain';

export type BinItemActionType = 'add_to_inventory' | 'add_and_list' | 'skip' | 'mark_bulk';

export interface BinListChannelSelection {
  platform: MarketplacePlatform;
  templateId: string;
}

interface ScanSiftViewProps {
  workspace: TenantWorkspace;
  categories: string[];
  onCreateScanSession: (name: string, mode: 'scan' | 'scan_and_sift') => Promise<void>;
  onSaveSiftRule: (rule: SiftRule) => Promise<void>;
  onDeleteSiftRule: (ruleId: string) => Promise<void>;
  onUpdateSiftBin: (bin: SiftBin) => Promise<void>;
  onBinItemAction: (
    scanItem: ScanItem,
    action: BinItemActionType,
    channelSelections?: BinListChannelSelection[],
  ) => Promise<void>;
}

const KNOWN_SET_CODE_NAMES: Record<string, string> = {
  RAD: 'Riftbound: Origins (RAD)',
  BASE5: 'Team Rocket (BASE5)',
  GYM2: 'Gym Challenge (GYM2)',
};

function resolveScanSiftSetName(item: {
  set_name?: string | null;
  set_code?: string | null;
  raw_ai_payload?: Record<string, unknown> | null;
}): string {
  const raw = (item.raw_ai_payload ?? {}) as Record<string, unknown>;
  const rawSetName =
    typeof raw.setName === 'string'
      ? raw.setName.trim()
      : typeof raw.set_name === 'string'
        ? raw.set_name.trim()
        : '';
  const rawSetCode =
    typeof raw.setCode === 'string'
      ? raw.setCode.trim().toUpperCase()
      : typeof raw.set_code === 'string'
        ? raw.set_code.trim().toUpperCase()
        : '';

  const name = (item.set_name ?? '').trim() || rawSetName;
  if (name && !/^unknown set$/i.test(name)) {
    return name;
  }
  const code = (item.set_code ?? '').trim().toUpperCase() || rawSetCode;
  if (code && KNOWN_SET_CODE_NAMES[code]) {
    return KNOWN_SET_CODE_NAMES[code];
  }
  return code || 'Unknown Set';
}

function formatFinishDisplay(raw: string | null | undefined): string {
  const clean = (raw ?? '').trim().toLowerCase();
  if (!clean || clean === 'unknown') return 'Unknown';
  if (clean === 'reverse_holo') return 'Reverse Holo';
  if (clean === 'full_art') return 'Full Art';
  if (clean === 'alt_art') return 'Alt Art';
  return clean
    .split('_')
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

function normalizeConditionDisplay(raw: string | null | undefined): string {
  const clean = (raw ?? '').trim();
  const key = clean.toLowerCase().replace(/[\s_-]+/g, ' ');
  if (key === 'near mint' || key === 'nearmint' || key === 'nm' || key === 'mint' || key === 'mt') return 'NM';
  if (
    key === 'lightly played' ||
    key === 'light played' ||
    key === 'lightlyplayed' ||
    key === 'lp' ||
    key === 'excellent' ||
    key === 'ex'
  )
    return 'LP';
  if (key === 'moderately played' || key === 'moderatelyplayed' || key === 'mp' || key === 'good' || key === 'gd')
    return 'MP';
  if (key === 'heavily played' || key === 'heavilyplayed' || key === 'hp' || key === 'played' || key === 'pl')
    return 'HP';
  if (key === 'damaged' || key === 'dmg' || key === 'poor' || key === 'po') return 'DMG';
  return clean || 'NM';
}

function NavigatorCardImage({src, alt}: {src: string | null; alt: string}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const trimmed = (src ?? '').trim();
  const showImage = trimmed.length > 0 && failedSrc !== src;
  return (
    <div className="flex h-28 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 sm:h-36 sm:w-28">
      {showImage ? (
        <img
          src={trimmed}
          alt={alt}
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-contain"
          loading="lazy"
        />
      ) : (
        <div className="flex flex-col items-center gap-1 px-1 text-center text-[10px] font-medium text-slate-400">
          <ImageIcon className="h-5 w-5" aria-hidden="true" />
          <span>No photo</span>
        </div>
      )}
    </div>
  );
}

const CONDITION_FIELD_LABELS: Record<SiftConditionField, string> = {
  market_price: 'Market Price ($)',
  category: 'Category / Game',
  rarity: 'Rarity',
  condition: 'Condition',
  finish: 'Finish',
  set_name: 'Set Name',
  is_foil: 'Is Foil',
};

const OPERATORS_BY_FIELD: Record<SiftConditionField, SiftConditionOperator[]> = {
  market_price: ['gte', 'lte', 'gt', 'lt', 'equals'],
  category: ['equals', 'not_equals', 'contains', 'in'],
  rarity: ['equals', 'not_equals', 'contains', 'in'],
  condition: ['in', 'equals', 'not_equals'],
  finish: ['equals', 'not_equals', 'in'],
  set_name: ['contains', 'equals', 'not_equals'],
  is_foil: ['equals'],
};

const OPERATOR_LABELS: Record<SiftConditionOperator, string> = {
  equals: 'equals',
  not_equals: 'not equals',
  contains: 'contains',
  gte: '>=',
  lte: '<=',
  gt: '>',
  lt: '<',
  in: 'in list',
};

const CUMULATIVE_ACTION_LABELS: Record<SiftCumulativeAction, string> = {
  route_to_bin: 'Route to Bin',
  mark_bulk: 'Mark as Bulk',
  list_immediately: 'Queue for Listing',
  tag_high_value: 'Tag High Value',
  tag_needs_sleeve: 'Tag Needs Sleeve',
};

export function ScanSiftView({
  workspace,
  categories,
  onCreateScanSession,
  onSaveSiftRule,
  onDeleteSiftRule,
  onUpdateSiftBin,
  onBinItemAction,
}: ScanSiftViewProps) {
  const {showToast} = useToast();
  const [hotkeysEnabled, setHotkeysEnabled] = useHotkeysEnabled();
  const [shortcutSheetOpen, setShortcutSheetOpen] = useState(false);
  const {flashedRowId, triggerRowFlash} = useRowFlash(200);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const activeQueueRowRef = useRef<HTMLButtonElement | null>(null);

  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );
  const [sessionName, setSessionName] = useState('');
  const [showHardwareMapping, setShowHardwareMapping] = useState(false);
  const [binSearch, setBinSearch] = useState('');

  // Rule builder state
  const [ruleName, setRuleName] = useState('');
  const [rulePriority, setRulePriority] = useState('15');
  const [ruleMatchMode, setRuleMatchMode] = useState<SiftMatchMode>('all');
  const [targetBinId, setTargetBinId] = useState(
    workspace.siftBins.find((b) => !b.is_system_locked)?.id ?? workspace.siftBins[0]?.id ?? '',
  );
  const [ruleAction, setRuleAction] = useState<SiftRule['action']>('route_to_bin');
  const [cumulativeActions, setCumulativeActions] = useState<SiftCumulativeAction[]>(['route_to_bin']);
  const [conditions, setConditions] = useState<SiftCondition[]>([
    {field: 'market_price', operator: 'gte', value: 25},
  ]);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [savingRule, setSavingRule] = useState(false);

  // Live Rule Test (preview-only) state
  const [testTitle, setTestTitle] = useState('Charizard ex SIR');
  const [testCategory, setTestCategory] = useState(categories[0] ?? 'Pokémon');
  const [testRarity, setTestRarity] = useState('Special Illustration Rare');
  const [testFinish, setTestFinish] = useState('holo');
  const [testCondition, setTestCondition] = useState('NM');
  const [testHasPrice, setTestHasPrice] = useState(true);
  const [testPrice, setTestPrice] = useState('125.00');
  const [testConfidence, setTestConfidence] = useState('94');
  const [testQuality, setTestQuality] = useState('clear');

  // Post-Scan Bin Navigator state
  const [selectedBinId, setSelectedBinId] = useState<string>('all');
  const [navigatorIndex, setNavigatorIndex] = useState(0);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [listChannels, setListChannels] = useState<MarketplacePlatform[]>(() => {
    const supportedListChannels = new Set<MarketplacePlatform>(['ebay', 'shopify', 'wix', 'square']);
    const connected = workspace.marketplaceConnections
      .filter((c) => c.status === 'connected' && supportedListChannels.has(c.platform))
      .map((c) => c.platform);
    return connected.length > 0 ? connected : ['ebay'];
  });
  const [templateOverrideByChannel, setTemplateOverrideByChannel] = useState<
    Record<MarketplacePlatform, string>
  >(() => {
    const map: Record<MarketplacePlatform, string> = {
      ebay: '',
      shopify: '',
      wix: '',
      square: '',
      mana_pool: '',
      woocommerce: '',
      tcgplayer: '',
      cardmarket: '',
    };
    for (const p of [
      'ebay',
      'shopify',
      'wix',
      'square',
      'mana_pool',
      'woocommerce',
      'tcgplayer',
      'cardmarket',
    ] as const) {
      const def =
        workspace.listingTemplates.find((t) => t.platform === p && t.is_default) ??
        workspace.listingTemplates.find((t) => t.platform === p);
      map[p] = def?.id ?? '';
    }
    return map;
  });

  const sortedRules = useMemo(
    () => [...workspace.siftRules].sort((a, b) => a.priority - b.priority),
    [workspace.siftRules],
  );

  const pendingScanItems = useMemo(
    () => workspace.scanItems.filter((item) => item.status !== 'committed'),
    [workspace.scanItems],
  );

  const manualReviewBinId = useMemo(() => {
    const locked = workspace.siftBins.find(
      (bin) => bin.is_system_locked && bin.name.toLowerCase().includes('manual review'),
    );
    return (
      locked?.id ??
      workspace.siftBins.find((bin) => bin.name.toLowerCase().includes('manual review'))?.id ??
      null
    );
  }, [workspace.siftBins]);

  const manualReviewCount = useMemo(
    () =>
      pendingScanItems.filter((item) => {
        if (item.status === 'manual_review') return true;
        // Match the bin tab counting rule so the KPI and the Manual Review tab agree.
        const binId = item.assigned_bin_id ?? workspace.siftBins[0]?.id;
        return manualReviewBinId !== null && binId === manualReviewBinId;
      }).length,
    [pendingScanItems, manualReviewBinId, workspace.siftBins],
  );

  const binCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const bin of workspace.siftBins) {
      counts.set(bin.id, 0);
    }
    for (const item of pendingScanItems) {
      const binId = item.assigned_bin_id ?? workspace.siftBins[0]?.id;
      if (binId) {
        counts.set(binId, (counts.get(binId) ?? 0) + 1);
      }
    }
    return counts;
  }, [workspace.siftBins, pendingScanItems]);

  const binTabIds = useMemo(
    () => ['all', ...workspace.siftBins.map((bin) => bin.id)],
    [workspace.siftBins],
  );

  const navigatorItems = useMemo(() => {
    const byBin =
      selectedBinId === 'all'
        ? pendingScanItems
        : pendingScanItems.filter((item) => item.assigned_bin_id === selectedBinId);
    const q = binSearch.trim().toLowerCase();
    if (!q) {
      return byBin;
    }
    return byBin.filter((item) =>
      `${item.title} ${item.category} ${item.set_name} ${item.card_number} ${item.condition}`
        .toLowerCase()
        .includes(q),
    );
  }, [pendingScanItems, selectedBinId, binSearch]);

  useEffect(() => {
    setNavigatorIndex((prev) => {
      if (navigatorItems.length === 0) {
        return 0;
      }
      return Math.min(prev, navigatorItems.length - 1);
    });
  }, [navigatorItems.length]);

  const activeNavigatorItem = navigatorItems[navigatorIndex] ?? null;

  const selectedBin = workspace.siftBins.find((bin) => bin.id === selectedBinId) ?? null;
  const viewingManualReviewBin = Boolean(
    selectedBin && selectedBin.name.toLowerCase().includes('manual review'),
  );
  const sorterConnected = workspace.sorterDevices.some((device) => device.is_active);

  useEffect(() => {
    if (!activeNavigatorItem) {
      return;
    }
    activeQueueRowRef.current?.scrollIntoView({block: 'nearest', behavior: 'smooth'});
  }, [activeNavigatorItem?.id]);

  const liveTestCandidate: SiftEvaluationCandidate = useMemo(() => {
    const parsedConf = Number.parseFloat(testConfidence);
    const normalizedConf = Number.isFinite(parsedConf) ? Math.max(0, Math.min(100, parsedConf)) / 100 : 0;
    const parsedPrice = Number.parseFloat(testPrice);
    return {
      id: 'live-rule-preview',
      title: testTitle.trim() || 'Sample Card',
      category: testCategory,
      rarity: testRarity,
      finish: testFinish,
      condition: testCondition,
      market_price: testHasPrice && Number.isFinite(parsedPrice) ? parsedPrice : null,
      confidence: normalizedConf,
      image_quality: testQuality,
    };
  }, [
    testTitle,
    testCategory,
    testRarity,
    testFinish,
    testCondition,
    testHasPrice,
    testPrice,
    testConfidence,
    testQuality,
  ]);

  const liveTestResult = useMemo(() => {
    if (workspace.siftBins.length === 0) {
      return null;
    }
    return evaluateSiftCandidate({
      candidate: liveTestCandidate,
      rules: workspace.siftRules,
      bins: workspace.siftBins,
      previewOnly: true,
    });
  }, [liveTestCandidate, workspace.siftRules, workspace.siftBins]);

  const handleCreateSession = async (e: FormEvent) => {
    e.preventDefault();
    if (!sessionName.trim()) {
      return;
    }
    try {
      await onCreateScanSession(sessionName.trim(), 'scan_and_sift');
      setSessionName('');
      showToast(`Started Scan & Sift session "${sessionName.trim()}"`, 'success');
    } catch (err) {
      showToast(
        'Could not start Scan & Sift session',
        'error',
        err instanceof Error ? err.message : 'Please try again.',
      );
    }
  };

  const handleAddCondition = () => {
    setConditions((prev) => [
      ...prev,
      {field: 'category', operator: 'equals', value: categories[0] ?? 'Pokémon'},
    ]);
  };

  const handleUpdateCondition = (idx: number, patch: Partial<SiftCondition>) => {
    setConditions((prev) =>
      prev.map((c, i) => {
        if (i !== idx) {
          return c;
        }
        const nextField = patch.field ?? c.field;
        const allowedOps = OPERATORS_BY_FIELD[nextField];
        const nextOp =
          patch.operator && allowedOps.includes(patch.operator)
            ? patch.operator
            : allowedOps.includes(c.operator)
              ? c.operator
              : allowedOps[0];
        let nextVal = patch.value !== undefined ? patch.value : c.value;
        if (patch.field && patch.field !== c.field) {
          if (nextField === 'market_price') {
            nextVal = 10;
          } else if (nextField === 'is_foil') {
            nextVal = true;
          } else if (nextField === 'condition') {
            nextVal = ['NM', 'LP'];
          } else if (nextField === 'category') {
            nextVal = categories[0] ?? 'Pokémon';
          } else {
            nextVal = '';
          }
        }
        return {field: nextField, operator: nextOp, value: nextVal};
      }),
    );
  };

  const handleToggleCumulative = (action: SiftCumulativeAction) => {
    setCumulativeActions((prev) =>
      prev.includes(action) ? prev.filter((a) => a !== action) : [...prev, action],
    );
  };

  const handleSaveRule = async (e: FormEvent) => {
    e.preventDefault();
    const priorityNum = Number.parseInt(rulePriority, 10);

    const normalizedConditions = conditions.map((c) => {
      if (c.field === 'market_price') {
        return {...c, value: Number(c.value) || 0};
      }
      if (c.field === 'is_foil') {
        return {...c, value: c.value === true || c.value === 'true'};
      }
      if (c.operator === 'in' && typeof c.value === 'string') {
        return {
          ...c,
          value: c.value
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean),
        };
      }
      return c;
    });

    const minPriceCond = normalizedConditions.find(
      (c) => c.field === 'market_price' && (c.operator === 'gte' || c.operator === 'gt'),
    );
    const maxPriceCond = normalizedConditions.find(
      (c) => c.field === 'market_price' && (c.operator === 'lte' || c.operator === 'lt'),
    );
    const catCond = normalizedConditions.find((c) => c.field === 'category');
    const condInCond = normalizedConditions.find((c) => c.field === 'condition');
    const foilCond = normalizedConditions.find((c) => c.field === 'is_foil');

    const now = new Date().toISOString();
    const draft: SiftRule = {
      id: crypto.randomUUID(),
      org_id: workspace.organization.id,
      rule_set_id: workspace.siftRuleSets[0]?.id ?? crypto.randomUUID(),
      target_bin_id: targetBinId,
      priority: priorityNum,
      name: ruleName.trim() || `Priority #${priorityNum} Rule`,
      match_mode: ruleMatchMode,
      conditions: normalizedConditions,
      cumulative_actions:
        cumulativeActions.length > 0 ? cumulativeActions : ['route_to_bin'],
      category: typeof catCond?.value === 'string' ? catCond.value : null,
      min_market_price: minPriceCond ? Number(minPriceCond.value) : null,
      max_market_price: maxPriceCond ? Number(maxPriceCond.value) : null,
      condition_in: Array.isArray(condInCond?.value)
        ? condInCond.value
        : typeof condInCond?.value === 'string' && condInCond.value
          ? condInCond.value.split(',').map((s) => s.trim())
          : null,
      is_foil: foilCond ? Boolean(foilCond.value) : null,
      action: ruleAction,
      is_active: true,
      created_at: now,
      updated_at: now,
    };

    const errs = validateSiftRuleDraft(draft);
    for (const c of normalizedConditions) {
      if (
        c.field !== 'market_price' &&
        c.field !== 'is_foil' &&
        (Array.isArray(c.value) ? c.value.length === 0 : String(c.value).trim() === '')
      ) {
        errs.push(`Provide a value for ${CONDITION_FIELD_LABELS[c.field]}.`);
      }
    }

    if (errs.length > 0) {
      setValidationErrors(errs);
      return;
    }

    setValidationErrors([]);
    setSavingRule(true);
    try {
      await onSaveSiftRule(draft);
      setRuleName('');
      setRulePriority(String(priorityNum + 10));
      showToast('Sift rule saved', 'success');
    } catch (err) {
      showToast(
        'Could not save sift rule',
        'error',
        err instanceof Error ? err.message : 'Please try again.',
      );
    } finally {
      setSavingRule(false);
    }
  };

  const handleAdjustPriority = async (rule: SiftRule, delta: number) => {
    const nextPriority = Math.max(1, rule.priority + delta);
    if (nextPriority === rule.priority) return;
    try {
      await onSaveSiftRule({
        ...rule,
        priority: nextPriority,
        updated_at: new Date().toISOString(),
      });
      showToast(`Rule priority set to #${nextPriority}`, 'success');
    } catch (err) {
      showToast(
        'Could not update rule priority',
        'error',
        err instanceof Error ? err.message : 'Please try again.',
      );
    }
  };

  const handleToggleRuleActive = async (rule: SiftRule) => {
    try {
      await onSaveSiftRule({
        ...rule,
        is_active: !rule.is_active,
        updated_at: new Date().toISOString(),
      });
      showToast(rule.is_active ? 'Sift rule paused' : 'Sift rule resumed', 'success');
    } catch (err) {
      showToast(
        'Could not update sift rule',
        'error',
        err instanceof Error ? err.message : 'Please try again.',
      );
    }
  };

  const handleDeleteRule = async (rule: SiftRule) => {
    try {
      await onDeleteSiftRule(rule.id);
      showToast('Sift rule deleted', 'success');
    } catch (err) {
      showToast(
        'Could not delete sift rule',
        'error',
        err instanceof Error ? err.message : 'Please try again.',
      );
    }
  };

  const loadScanItemIntoTest = (item: ScanItem) => {
    const payload = item.raw_ai_payload ?? {};
    setTestTitle(item.title);
    setTestCategory(item.category);
    setTestRarity(typeof payload.rarity === 'string' ? payload.rarity : '');
    setTestFinish(typeof payload.finish === 'string' ? payload.finish : 'unknown');
    setTestCondition(item.condition || 'NM');
    if (item.estimated_price > 0) {
      setTestHasPrice(true);
      setTestPrice(item.estimated_price.toFixed(2));
    } else {
      setTestHasPrice(false);
      setTestPrice('0.00');
    }
    setTestConfidence(String(Math.round(item.confidence * 100)));
    setTestQuality(typeof payload.imageQuality === 'string' ? payload.imageQuality : 'clear');
  };

  const handleBinAction = useCallback(
    async (item: ScanItem, action: BinItemActionType) => {
      if (action === 'add_and_list' && listChannels.length === 0) {
        showToast('Select at least one marketplace channel to list this card.', 'warning');
        return;
      }
      setActionBusyId(item.id);
      triggerRowFlash(item.id);
      try {
        const channelSelections: BinListChannelSelection[] | undefined =
          action === 'add_and_list'
            ? listChannels.map((platform) => ({
                platform,
                templateId: templateOverrideByChannel[platform] || '',
              }))
            : undefined;
        await onBinItemAction(item, action, channelSelections);
        if (action === 'skip') {
          showToast(`Skipped "${item.title}"`, 'info');
        }
      } catch (err) {
        showToast(
          'Could not update this card',
          'error',
          err instanceof Error ? err.message : 'Please try again.',
        );
      } finally {
        setActionBusyId(null);
      }
    },
    [listChannels, onBinItemAction, showToast, templateOverrideByChannel, triggerRowFlash],
  );

  const switchBinTab = useCallback(
    (delta: -1 | 1) => {
      if (binTabIds.length === 0) {
        return;
      }
      const currentIdx = Math.max(0, binTabIds.indexOf(selectedBinId));
      const nextIdx = stepRowIndex(currentIdx, delta, binTabIds.length);
      if (nextIdx < 0 || nextIdx === currentIdx) {
        return;
      }
      const nextId = binTabIds[nextIdx];
      setSelectedBinId(nextId);
      setNavigatorIndex(0);
      const binName =
        nextId === 'all'
          ? 'All Bins'
          : workspace.siftBins.find((b) => b.id === nextId)?.name ?? 'Bin';
      showToast(`Switched Bin → ${binName}`, 'info');
    },
    [binTabIds, selectedBinId, showToast, workspace.siftBins],
  );

  const hotkeyBindings = useMemo<HotkeyBinding[]>(() => {
    const moveRow = (delta: -1 | 1) => {
      if (navigatorItems.length === 0) {
        return;
      }
      setNavigatorIndex((prev) => {
        const next = stepRowIndex(prev, delta, navigatorItems.length);
        return next >= 0 ? next : 0;
      });
    };

    const runAction = (action: BinItemActionType) => {
      if (!activeNavigatorItem || actionBusyId === activeNavigatorItem.id) {
        return;
      }
      void handleBinAction(activeNavigatorItem, action);
    };

    return [
      {
        key: '/',
        handler: () => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        },
      },
      {
        key: '?',
        handler: () => setShortcutSheetOpen((open) => !open),
      },
      {key: 'ArrowDown', handler: () => moveRow(1)},
      {key: 'j', handler: () => moveRow(1)},
      {key: 'ArrowUp', handler: () => moveRow(-1)},
      {key: 'k', handler: () => moveRow(-1)},
      {key: '[', handler: () => switchBinTab(-1)},
      {key: 'ArrowLeft', handler: () => switchBinTab(-1)},
      {key: ']', handler: () => switchBinTab(1)},
      {key: 'ArrowRight', handler: () => switchBinTab(1)},
      {key: 'a', handler: () => runAction('add_to_inventory')},
      {key: 'l', handler: () => runAction('add_and_list')},
      {key: 'b', handler: () => runAction('mark_bulk')},
      {key: 's', handler: () => runAction('skip')},
      {
        key: 'Enter',
        shift: false,
        handler: () => {
          if (!activeNavigatorItem || actionBusyId === activeNavigatorItem.id) {
            return;
          }
          const assignedBin = workspace.siftBins.find(
            (b) => b.id === activeNavigatorItem.assigned_bin_id,
          );
          const isBulkBin = assignedBin?.name.toLowerCase().includes('bulk') ?? false;
          void handleBinAction(activeNavigatorItem, isBulkBin ? 'mark_bulk' : 'add_to_inventory');
        },
      },
    ];
  }, [
    actionBusyId,
    activeNavigatorItem,
    handleBinAction,
    navigatorItems.length,
    switchBinTab,
    workspace.siftBins,
  ]);

  useHotkeys(hotkeyBindings, {
    enabled: hotkeysEnabled,
    onEscape: () => {
      if (shortcutSheetOpen) {
        setShortcutSheetOpen(false);
        return true;
      }
      return false;
    },
  });

  return (
    <div className="space-y-6">
      {/* Calm Bin-Routing Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-2.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div className="text-xs font-semibold text-slate-500">Active Sift Bins</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
            {workspace.siftBins.length}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-2.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div className="text-xs font-semibold text-slate-500">Routed Cards</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">
            {workspace.scanItems.filter((i) => Boolean(i.assigned_bin_id)).length}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white px-4 py-2.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div className="text-xs font-semibold text-slate-500">Pending in Bin Navigator</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-amber-700">
            {pendingScanItems.length}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {manualReviewCount} flagged for manual review
          </div>
        </div>
      </div>

      {/* Session Header */}
      <form
        onSubmit={handleCreateSession}
        className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Scan & Sift Intake Session</h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Safety locks automatically route confidence below 80%, missing rarity, unknown finish, or poor image quality into Manual Review.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
              Active Rule Set: {workspace.siftRuleSets[0]?.name ?? 'Default Intake Sifter'}
            </div>
            {!sorterConnected && (
              <button
                type="button"
                onClick={() => setShowHardwareMapping((v) => !v)}
                aria-expanded={showHardwareMapping}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-semibold text-slate-600 hover:border-emerald-300 hover:bg-emerald-50/60 hover:text-emerald-800 motion-safe:transition-colors whitespace-nowrap"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    showHardwareMapping ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                Hardware: Practice Mode · Configure
              </button>
            )}
            <HotkeyToolbarControls
              enabled={hotkeysEnabled}
              onToggleEnabled={() => setHotkeysEnabled(!hotkeysEnabled)}
              onOpenSheet={() => setShortcutSheetOpen(true)}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <input
            type="text"
            required
            value={sessionName}
            onChange={(e) => setSessionName(e.target.value)}
            placeholder={
              FEATURES.buylistEnabled
                ? 'New session name (e.g. Saturday Trade-In Counter #15)'
                : 'New session name (e.g. Saturday Showcase #15)'
            }
            className="flex-1 min-w-[240px] rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Start Scan & Sift Session</span>
          </button>
        </div>
      </form>

      {/* Physical Sorter Chute Mapping (shown when connected or configured) */}
      {(sorterConnected || showHardwareMapping) && (
      <section className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Physical Sorter Chute Mapping
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                  sorterConnected
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-slate-100 text-slate-700'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    sorterConnected ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
                {sorterConnected ? 'Connected' : 'Practice Mode'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Optional tabletop sorter chute commands (<span className="tabular-nums">BIN_1</span>–<span className="tabular-nums">BIN_8</span>). Uncertain scans always route to Manual Review.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowHardwareMapping((v) => !v)}
            className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            {showHardwareMapping ? 'Hide Hardware Mapping' : 'Configure Hardware'}
          </button>
        </div>
        {showHardwareMapping && (
        <div className="divide-y divide-slate-100 border-t border-slate-200">
          {workspace.siftBins.map((bin) => {
            const currentChute = resolveBinChuteCode(bin);
            const destLocation = bin.destination_location_id
              ? workspace.storageLocations.find((l) => l.id === bin.destination_location_id)?.name
              : null;
            return (
              <div
                key={bin.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3"
              >
                <div>
                  <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                    <span>{bin.name}</span>
                    {bin.is_system_locked && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                        <Lock className="h-3 w-3" />
                        Locked Reject Chute
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    <span className="tabular-nums">Code {bin.bin_code}</span>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span>{destLocation ? `Destination: ${destLocation}` : 'Hold for Review'}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">Hardware Chute</span>
                  {bin.is_system_locked ? (
                    <span className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 tabular-nums text-xs font-semibold text-amber-900">
                      {MANUAL_REVIEW_CHUTE_CODE}
                    </span>
                  ) : (
                    <select
                      value={currentChute}
                      aria-label={`Sorter chute for ${bin.name}`}
                      onChange={(e) =>
                        void onUpdateSiftBin({
                          ...bin,
                          sorter_bin_code: e.target.value,
                          updated_at: new Date().toISOString(),
                        })
                      }
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 tabular-nums text-xs font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
                    >
                      {SORTER_CHUTE_CODES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        )}
      </section>
      )}

      {/* Post-Scan Bin Navigator */}
      <section className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
        <div className="border-b border-slate-200 px-5 py-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Post-Scan Bin Navigator ({pendingScanItems.length} pending)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Use [ / ] or arrow keys to switch bins, J / K to step through cards, and A / L / B / S to process without touching the mouse.
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={binSearch}
                onChange={(e) => {
                  setBinSearch(e.target.value);
                  setNavigatorIndex(0);
                }}
                placeholder="Search cards in bin (press /)..."
                aria-label="Search cards in bin"
                className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-8 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none"
              />
              {binSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setBinSearch('');
                    setNavigatorIndex(0);
                  }}
                  aria-label="Clear bin search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setSelectedBinId('all');
                setNavigatorIndex(0);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedBinId === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Bins ({pendingScanItems.length})
            </button>
            {workspace.siftBins.map((bin) => {
              const count = binCounts.get(bin.id) ?? 0;
              const active = selectedBinId === bin.id;
              return (
                <button
                  key={bin.id}
                  type="button"
                  onClick={() => {
                    setSelectedBinId(bin.id);
                    setNavigatorIndex(0);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {bin.is_system_locked && <Lock className="h-3 w-3 text-amber-600" />}
                  <span>
                    {bin.name} ({count})
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {navigatorItems.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {binSearch
              ? 'No cards in this bin match your search.'
              : 'No pending cards in this bin. Send scanned cards to Scan & Sift bins from Scanning, or run Live Rule Test below.'}
          </div>
        ) : (
          <div className="p-4 sm:p-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 min-w-0 space-y-3 lg:flex lg:flex-col">
                {/* Stepper Header */}
                <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-500 tabular-nums">
                Card {navigatorIndex + 1} of {navigatorItems.length}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={navigatorIndex === 0}
                  onClick={() => setNavigatorIndex((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  disabled={navigatorIndex >= navigatorItems.length - 1}
                  onClick={() =>
                    setNavigatorIndex((i) => Math.min(navigatorItems.length - 1, i + 1))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <span>Next</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Selectable Bin Queue List */}
            <div
              className="max-h-52 lg:max-h-[calc(100dvh-21rem)] overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100"
              role="listbox"
              aria-label="Cards in selected bin"
            >
              {navigatorItems.map((item, idx) => {
                const isActive = idx === navigatorIndex;
                const isFlashed = flashedRowId === item.id;
                const binName =
                  workspace.siftBins.find((b) => b.id === item.assigned_bin_id)?.name ?? 'Manual Review';
                const market = getDisplayMarketPrice(
                  {
                    market_price_usd: item.estimated_price > 0 ? item.estimated_price : null,
                    source_currency: 'USD',
                  },
                  currencyCtx,
                );
                return (
                  <button
                    key={item.id}
                    ref={isActive ? activeQueueRowRef : undefined}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onClick={() => setNavigatorIndex(idx)}
                    className={`w-full px-4 py-2.5 text-left flex flex-wrap items-center justify-between gap-3 transition-colors duration-150 focus:outline-none ${
                      isActive
                        ? 'ring-2 ring-inset ring-emerald-500/40 bg-emerald-50/40'
                        : 'bg-white hover:bg-slate-50/80'
                    } ${isFlashed ? 'animate-row-flash' : ''}`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                        <span>{item.title}</span>
                        {!viewingManualReviewBin &&
                          selectedBinId === 'all' &&
                          !binName.toLowerCase().includes('manual review') && (
                            <span className="text-xs font-medium text-emerald-700">{binName}</span>
                          )}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {item.category} · {resolveScanSiftSetName(item)} · {normalizeConditionDisplay(item.condition)} ·{' '}
                        <span className="tabular-nums">
                          {Math.round(item.confidence * 100)}%
                        </span>
                      </div>
                    </div>
                    <div className="tabular-nums text-sm font-semibold text-slate-900 whitespace-nowrap">
                      {market.formatted ?? 'Unpriced'}
                    </div>
                  </button>
                );
              })}
                </div>
              </div>

              <div className="lg:col-span-7 min-w-0 lg:max-h-[calc(100dvh-17rem)] lg:overflow-y-auto lg:pr-1">
                {activeNavigatorItem && (() => {
              const payload = activeNavigatorItem.raw_ai_payload ?? {};
              const evalRes = evaluateSiftCandidate({
                candidate: {
                  id: activeNavigatorItem.id,
                  title: activeNavigatorItem.title,
                  category: activeNavigatorItem.category,
                  set_name: activeNavigatorItem.set_name,
                  card_number: activeNavigatorItem.card_number,
                  rarity: typeof payload.rarity === 'string' ? payload.rarity : '',
                  finish: typeof payload.finish === 'string' ? payload.finish : 'unknown',
                  condition: activeNavigatorItem.condition,
                  market_price:
                    activeNavigatorItem.estimated_price > 0
                      ? activeNavigatorItem.estimated_price
                      : null,
                  confidence: activeNavigatorItem.confidence,
                  image_quality:
                    typeof payload.imageQuality === 'string' ? payload.imageQuality : 'clear',
                },
                rules: workspace.siftRules,
                bins: workspace.siftBins,
                previewOnly: true,
              });
              const assignedBin = workspace.siftBins.find(
                (b) => b.id === (activeNavigatorItem.assigned_bin_id ?? evalRes.targetBinId),
              );
              const busy = actionBusyId === activeNavigatorItem.id;

              return (
                <div className="rounded-xl border border-slate-200 p-4 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex min-w-0 flex-1 flex-wrap items-start gap-3">
                      <NavigatorCardImage
                        src={activeNavigatorItem.image_url ?? null}
                        alt={activeNavigatorItem.title}
                      />
                      <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-base font-semibold text-slate-900">
                          {activeNavigatorItem.title}
                        </h4>
                        <span className="text-xs font-semibold text-emerald-700">
                          {assignedBin?.name ?? evalRes.targetBinName}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-1">
                        <span>{activeNavigatorItem.category}</span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>{resolveScanSiftSetName(activeNavigatorItem)}</span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className="tabular-nums">#{activeNavigatorItem.card_number || 'N/A'}</span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>{normalizeConditionDisplay(activeNavigatorItem.condition)}</span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>
                          Finish: {formatFinishDisplay(typeof payload.finish === 'string' ? payload.finish : null)}
                        </span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {Math.round(activeNavigatorItem.confidence * 100)}% confidence
                        </span>
                      </div>
                      </div>
                    </div>

                    <div className="text-right">
                      {(() => {
                        const market = getDisplayMarketPrice(
                          {
                            market_price_usd:
                              activeNavigatorItem.estimated_price > 0
                                ? activeNavigatorItem.estimated_price
                                : null,
                            source_currency: 'USD',
                          },
                          currencyCtx,
                        );
                        return (
                          <>
                            <div className="tabular-nums text-base font-bold text-slate-900">
                              {market.formatted ?? 'Unpriced'}
                            </div>
                            {market.showUsdSubLabel && market.usdFormatted && (
                              <div className="tabular-nums text-[11px] text-slate-500">
                                USD {market.usdFormatted}
                              </div>
                            )}
                          </>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => loadScanItemIntoTest(activeNavigatorItem)}
                        className="mt-1 text-xs font-medium text-blue-600 hover:underline"
                      >
                        Load into Live Rule Test
                      </button>
                    </div>
                  </div>

                  {evalRes.safetyReasons.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold">Safety Lock Routed to Manual Review: </span>
                        <span>{evalRes.safetyReasons.join(' · ')}</span>
                      </div>
                    </div>
                  )}

                  {/* Add & List Channel & Template Override Selector */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Add & List Target Channels (Pre-selected Connected + Per-Channel Template)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(['ebay', 'shopify', 'wix', 'square'] as const).map((plat) => {
                        const checked = listChannels.includes(plat);
                        const tpls = workspace.listingTemplates.filter(
                          (t) => t.platform === plat,
                        );
                        return (
                          <div
                            key={plat}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 space-y-1.5"
                          >
                            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 capitalize cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setListChannels((prev) =>
                                    prev.includes(plat)
                                      ? prev.filter((p) => p !== plat)
                                      : [...prev, plat],
                                  )
                                }
                              />
                              <span>{plat}</span>
                            </label>
                            <select
                              disabled={!checked}
                              value={templateOverrideByChannel[plat] ?? ''}
                              onChange={(e) =>
                                setTemplateOverrideByChannel((prev) => ({
                                  ...prev,
                                  [plat]: e.target.value,
                                }))
                              }
                              className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 disabled:opacity-40"
                            >
                              {tpls.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name} {t.is_default ? '(Default)' : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleBinAction(activeNavigatorItem, 'add_to_inventory')}
                        title="Add directly to Inventory from this Scan & Sift bin"
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        <span>Add directly to Inventory</span>
                        <kbd className="rounded bg-blue-500/60 px-1.5 py-0.5 tabular-nums text-[11px]">
                          A
                        </kbd>
                      </button>
                      <button
                        type="button"
                        disabled={busy || listChannels.length === 0}
                        onClick={() => void handleBinAction(activeNavigatorItem, 'add_and_list')}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
                      >
                        <span>Add & List ({listChannels.length})</span>
                        <kbd className="rounded border border-emerald-200 bg-white px-1.5 py-0.5 tabular-nums text-[11px] text-emerald-700">
                          L
                        </kbd>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleBinAction(activeNavigatorItem, 'mark_bulk')}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                      >
                        <span>Mark as Bulk</span>
                        <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 tabular-nums text-[11px] text-slate-600">
                          B
                        </kbd>
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleBinAction(activeNavigatorItem, 'skip')}
                      className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50 whitespace-nowrap"
                    >
                      <span>Skip</span>
                      <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 tabular-nums text-[11px] text-slate-600">
                        S
                      </kbd>
                    </button>
                  </div>
                </div>
              );
            })()}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Priority Rule Builder + Live Rule Test */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Rule Builder (7 cols) */}
        <section className="xl:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Priority-Ordered Sift Rules ({sortedRules.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Lowest priority number runs first. Safety locks always evaluate before rules; null market prices never match numeric price rules.
            </p>
          </div>

          <div className="divide-y divide-slate-100">
            {sortedRules.map((rule) => {
              const targetBin = workspace.siftBins.find((b) => b.id === rule.target_bin_id);
              const ruleConditions = deriveConditionsFromRule(rule);
              const matchLabel = (rule.match_mode ?? 'all') === 'all' ? 'Match ALL' : 'Match ANY';

              return (
                <div key={rule.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="tabular-nums text-xs font-semibold text-emerald-700">
                        #{rule.priority}
                      </span>
                      <span className="text-sm font-semibold text-slate-900">
                        {rule.name || `Priority #${rule.priority} Rule`}
                      </span>
                      <span className="text-xs text-slate-500">
                        {matchLabel} → {targetBin?.name ?? 'Unknown Bin'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-1">
                      {ruleConditions
                        .map(
                          (c) =>
                            `${CONDITION_FIELD_LABELS[c.field]} ${OPERATOR_LABELS[c.operator]} ${
                              Array.isArray(c.value) ? c.value.join(', ') : String(c.value)
                            }`,
                        )
                        .join(rule.match_mode === 'any' ? ' OR ' : ' AND ')}
                    </div>
                    {rule.cumulative_actions && rule.cumulative_actions.length > 0 && (
                      <div className="text-xs text-slate-500 mt-0.5">
                        Actions: {rule.cumulative_actions.map((a) => CUMULATIVE_ACTION_LABELS[a]).join(' · ')}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleAdjustPriority(rule, -5)}
                      className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                      title="Higher priority (lower number)"
                      aria-label={`Increase priority for ${rule.name || rule.id}`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjustPriority(rule, 5)}
                      className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                      title="Lower priority (higher number)"
                      aria-label={`Decrease priority for ${rule.name || rule.id}`}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleRuleActive(rule)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${
                        rule.is_active
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-slate-50 text-slate-500'
                      }`}
                    >
                      {rule.is_active ? 'Active' : 'Paused'}
                    </button>
                    <span className="mx-0.5 h-5 w-px bg-slate-200" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => void handleDeleteRule(rule)}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      aria-label={`Delete rule ${rule.name || rule.id}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <form onSubmit={handleSaveRule} className="border-t border-slate-200 p-5 space-y-4 bg-slate-50/50">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Add Sift Rule
            </h4>

            {validationErrors.length > 0 && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 space-y-0.5">
                {validationErrors.map((err) => (
                  <div key={err}>{err}</div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Rule Name</label>
                <input
                  type="text"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder="e.g. Pokémon Holo Showcase"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
                <input
                  type="number"
                  min={1}
                  value={rulePriority}
                  onChange={(e) => setRulePriority(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Match Mode</label>
                <select
                  value={ruleMatchMode}
                  onChange={(e) => setRuleMatchMode(e.target.value as SiftMatchMode)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                >
                  <option value="all">Match ALL</option>
                  <option value="any">Match ANY</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">Conditions</span>
                <button
                  type="button"
                  onClick={handleAddCondition}
                  className="text-xs font-semibold text-blue-600 hover:underline"
                >
                  + Add Condition
                </button>
              </div>
              {conditions.map((cond, idx) => {
                const ops = OPERATORS_BY_FIELD[cond.field];
                return (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <select
                      value={cond.field}
                      onChange={(e) =>
                        handleUpdateCondition(idx, {field: e.target.value as SiftConditionField})
                      }
                      className="sm:col-span-4 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-emerald-600 focus:outline-none"
                    >
                      {Object.entries(CONDITION_FIELD_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={cond.operator}
                      onChange={(e) =>
                        handleUpdateCondition(idx, {
                          operator: e.target.value as SiftConditionOperator,
                        })
                      }
                      className="sm:col-span-3 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-emerald-600 focus:outline-none"
                    >
                      {ops.map((op) => (
                        <option key={op} value={op}>
                          {OPERATOR_LABELS[op]}
                        </option>
                      ))}
                    </select>
                    {cond.field === 'is_foil' ? (
                      <select
                        value={String(Boolean(cond.value))}
                        onChange={(e) =>
                          handleUpdateCondition(idx, {value: e.target.value === 'true'})
                        }
                        className="sm:col-span-4 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-emerald-600 focus:outline-none"
                      >
                        <option value="true">True (Foil / Holo)</option>
                        <option value="false">False (Non-Foil)</option>
                      </select>
                    ) : (
                      <input
                        type={cond.field === 'market_price' ? 'number' : 'text'}
                        step={cond.field === 'market_price' ? '0.01' : undefined}
                        value={
                          Array.isArray(cond.value) ? cond.value.join(', ') : String(cond.value)
                        }
                        onChange={(e) => handleUpdateCondition(idx, {value: e.target.value})}
                        placeholder={
                          cond.operator === 'in' ? 'Comma-separated values' : 'Condition value'
                        }
                        className="sm:col-span-4 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs focus:border-emerald-600 focus:outline-none"
                      />
                    )}
                    <button
                      type="button"
                      disabled={conditions.length <= 1}
                      onClick={() =>
                        setConditions((prev) => prev.filter((_, cIdx) => cIdx !== idx))
                      }
                      className="sm:col-span-1 rounded-md p-1.5 text-slate-400 hover:text-red-600 disabled:opacity-30"
                      aria-label="Remove condition"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Destination Bin
                </label>
                <select
                  value={targetBinId}
                  onChange={(e) => setTargetBinId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                >
                  {workspace.siftBins.map((bin) => (
                    <option key={bin.id} value={bin.id}>
                      {bin.name} ({bin.bin_code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Primary Routing Action
                </label>
                <select
                  value={ruleAction}
                  onChange={(e) => setRuleAction(e.target.value as SiftRule['action'])}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                >
                  <option value="route_to_bin">Route to Bin</option>
                  <option value="list_immediately">Add & Queue Listing</option>
                  <option value="bulk_box">Mark as Bulk Lot</option>
                </select>
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1.5">
                Cumulative Metadata Actions
              </span>
              <div className="flex flex-wrap gap-3">
                {(Object.keys(CUMULATIVE_ACTION_LABELS) as SiftCumulativeAction[]).map((act) => (
                  <label
                    key={act}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={cumulativeActions.includes(act)}
                      onChange={() => handleToggleCumulative(act)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                    />
                    <span>{CUMULATIVE_ACTION_LABELS[act]}</span>
                  </label>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={savingRule}
              className="min-h-[44px] sm:min-h-[36px] rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {savingRule ? 'Saving Rule...' : 'Save Sift Rule'}
            </button>
          </form>
        </section>

        {/* Live Rule Test (Preview-Only) (5 cols) */}
        <section className="xl:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
          <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <FlaskConical className="h-4 w-4 text-blue-600" />
                <h3 className="text-sm font-semibold text-slate-900">Live Rule Test</h3>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Preview-only simulation — tests safety locks and rule priority without writing records.
              </p>
            </div>
            <span className="text-xs font-semibold text-slate-500">Preview Only</span>
          </div>

          <div className="p-5 space-y-3 flex-1">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Card Title</label>
                <input
                  type="text"
                  value={testTitle}
                  onChange={(e) => setTestTitle(e.target.value)}
                  className="w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-slate-300 px-3 py-1.5 text-base sm:text-sm focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={testCategory}
                  onChange={(e) => setTestCategory(e.target.value)}
                  className="w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-base sm:text-sm focus:border-emerald-600 focus:outline-none"
                >
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Rarity</label>
                <input
                  type="text"
                  value={testRarity}
                  onChange={(e) => setTestRarity(e.target.value)}
                  placeholder="Leave blank to send to manual review"
                  className="w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-base sm:text-xs focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Finish</label>
                <select
                  value={testFinish}
                  onChange={(e) => setTestFinish(e.target.value)}
                  className="w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
                >
                  <option value="normal">{formatFinishLabel('normal')}</option>
                  <option value="holo">{formatFinishLabel('holo')}</option>
                  <option value="reverse_holo">{formatFinishLabel('reverse_holo')}</option>
                  <option value="etched">{formatFinishLabel('etched')}</option>
                  <option value="unknown">{formatFinishLabel('unknown')}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Condition</label>
                <select
                  value={testCondition}
                  onChange={(e) => setTestCondition(e.target.value)}
                  className="w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
                >
                  <option value="NM">NM</option>
                  <option value="LP">LP</option>
                  <option value="MP">MP</option>
                  <option value="HP">HP</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-700">Price ($)</label>
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-500 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!testHasPrice}
                      onChange={(e) => setTestHasPrice(!e.target.checked)}
                    />
                    <span>Null</span>
                  </label>
                </div>
                <input
                  type="number"
                  step="0.01"
                  disabled={!testHasPrice}
                  value={testPrice}
                  onChange={(e) => setTestPrice(e.target.value)}
                  className="w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums disabled:bg-slate-100 focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Confidence (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={testConfidence}
                  onChange={(e) => setTestConfidence(e.target.value)}
                  className="w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Image Quality</label>
                <select
                  value={testQuality}
                  onChange={(e) => setTestQuality(e.target.value)}
                  className="w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
                >
                  <option value="clear">{formatImageQualityLabel('clear')}</option>
                  <option value="glare">{formatImageQualityLabel('glare')}</option>
                  <option value="poor">{formatImageQualityLabel('poor')}</option>
                  <option value="blur">{formatImageQualityLabel('blur')}</option>
                </select>
              </div>
            </div>

            {liveTestResult && (
              <div
                className={`mt-3 rounded-xl border p-4 space-y-2 ${
                  liveTestResult.lockedToManualReview
                    ? 'border-amber-200 bg-amber-50'
                    : 'border-emerald-200 bg-emerald-50/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    {liveTestResult.lockedToManualReview ? (
                      <Lock className="h-3.5 w-3.5 text-amber-700" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                    )}
                    <span>Routed Bin: {liveTestResult.targetBinName}</span>
                  </div>
                  <span className="text-xs tabular-nums text-slate-600">
                    {liveTestResult.matchedRuleName ?? 'Safety / Default Fallback'}
                  </span>
                </div>

                {liveTestResult.safetyReasons.length > 0 ? (
                  <div className="text-xs text-amber-900 space-y-0.5">
                    {liveTestResult.safetyReasons.map((reason) => (
                      <div key={reason}>• {reason}</div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-emerald-900">
                    All safety checks passed.
                    {liveTestResult.cumulativeActions.length > 0 && (
                      <span>
                        {' '}
                        Cumulative actions:{' '}
                        {liveTestResult.cumulativeActions
                          .map((a) => CUMULATIVE_ACTION_LABELS[a])
                          .join(' · ')}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      <ShortcutSheetModal
        open={shortcutSheetOpen}
        screen="scan_sift"
        onClose={() => setShortcutSheetOpen(false)}
      />
    </div>
  );
}
