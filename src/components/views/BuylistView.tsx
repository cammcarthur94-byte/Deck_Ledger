import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  HelpCircle,
  Lock,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {getSupabaseAuthHeaders} from '@/src/lib/supabaseClient';
import {ShortcutSheetModal} from '@/src/components/ShortcutSheetModal';
import {useFocusTrap} from '@/src/hooks/useFocusTrap';
import {QrCodeSvg} from '@/src/components/growth/PublicBinderModal';
import {DataTable, type DataTableColumn, type DataTableFilterDef} from '@/src/components/ui/DataTable';
import {InlineSavedCheck, useToast} from '@/src/components/ui/ToastProvider';
import {
  CONDITION_HOTKEY_MAP,
  stepRowIndex,
  useHotkeys,
  useHotkeysEnabled,
  useRowFlash,
  type HotkeyBinding,
} from '@/src/hooks/useHotkeys';
import {
  BUYLIST_CONDITIONS,
  calculateBuylistOffer,
  computeBuylistSessionRollup,
  DEFAULT_CONDITION_MULTIPLIERS,
  exportBuylistReceiptCsv,
  recalculateBuylistItems,
  resolvePerUnitPurchaseCost,
  roundMoney,
  type BuylistLocationAssignmentMode,
} from '@/src/lib/buylist/payouts';
import {triggerTextDownload} from '@/src/lib/catalog/intelligence';
import {formatMoney, formatMoneyOrDash, getCurrencySymbol, getOrgCurrencyContext} from '@/src/lib/currency';
import {buildCompositeScanImage} from '@/src/lib/scanning/cropRegions';
import type {
  BuylistCondition,
  BuylistConditionMultipliers,
  BuylistItem,
  BuylistPayoutRule,
  BuylistPayoutType,
  BuylistSession,
  TenantWorkspace,
} from '@/src/types/domain';

interface BuylistViewProps {
  workspace: TenantWorkspace;
  categories: string[];
  onCreateSession: (customerName?: string, customerEmail?: string) => Promise<BuylistSession>;
  onUpdateSession: (session: BuylistSession) => Promise<void>;
  onDeleteSession?: (sessionId: string) => Promise<void>;
  onUpsertBuylistItem: (item: BuylistItem) => Promise<void>;
  onUpsertBuylistItems: (items: BuylistItem[]) => Promise<void>;
  onDeleteBuylistItem: (itemId: string) => Promise<void>;
  onSavePayoutRule: (rule: BuylistPayoutRule) => Promise<void>;
  onDeletePayoutRule: (ruleId: string) => Promise<void>;
  onCommitSession: (params: {
    sessionId: string;
    locationMode: BuylistLocationAssignmentMode;
    targetLocationId: string | null;
  }) => Promise<{committedLineCount: number; committedUnitCount: number; finalPayout: number}>;
}

const PAYOUT_LABELS: Record<BuylistPayoutType, string> = {
  cash: 'Cash',
  store_credit: 'Store Credit',
  split: 'Split: Cash + Credit',
};

const FINISH_OPTIONS = ['Regular', 'Foil', 'Holo', 'Reverse Holo', 'Alt Art', 'Full Art', 'Borderless', 'Promo'];

export function BuylistView({
  workspace,
  categories,
  onCreateSession,
  onUpdateSession,
  onDeleteSession,
  onUpsertBuylistItem,
  onUpsertBuylistItems,
  onDeleteBuylistItem,
  onSavePayoutRule,
  onDeletePayoutRule,
  onCommitSession,
}: BuylistViewProps) {
  const {showToast} = useToast();
  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );
  const currency = currencyCtx.baseCurrency;

  const [subTab, setSubTab] = useState<'quote' | 'rules' | 'history'>('quote');
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [discardingDraft, setDiscardingDraft] = useState(false);
  const [previewMarket, setPreviewMarket] = useState('20.00');
  const [previewCondition, setPreviewCondition] = useState<BuylistCondition>('NM');
  const [previewGame, setPreviewGame] = useState(categories[0] ?? 'Pokémon');
  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    () => workspace.buylistSessions.find((s) => s.status !== 'accepted')?.id ?? workspace.buylistSessions[0]?.id ?? '',
  );

  // Active intake controls
  const [hotkeysEnabled, setHotkeysEnabled] = useHotkeysEnabled();
  const [shortcutSheetOpen, setShortcutSheetOpen] = useState(false);
  const [showConfirmIntakeModal, setShowConfirmIntakeModal] = useState(false);
  const [showManualForm, setShowManualForm] = useState(false);
  const [showCustomerFields, setShowCustomerFields] = useState(false);
  const [showPhoneQrModal, setShowPhoneQrModal] = useState(false);
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [scanningCard, setScanningCard] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [savedRowId, setSavedRowId] = useState<string | null>(null);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [visibleRowIds, setVisibleRowIds] = useState<string[]>([]);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const receiptDialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(receiptDialogRef, showReceiptModal, () => setShowReceiptModal(false));

  useEffect(() => {
    if (!showReceiptModal || typeof document === 'undefined') return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [showReceiptModal]);

  const {flashedRowId, triggerRowFlash} = useRowFlash(200);

  // Storage destination defaults to confirmed preference: Send to a chosen binder or box
  const [locationMode, setLocationMode] = useState<BuylistLocationAssignmentMode>('chosen_location');
  const [targetLocationId, setTargetLocationId] = useState<string>(
    () => workspace.storageLocations[0]?.id ?? '',
  );

  // Manual quick-add fields
  const [manualName, setManualName] = useState('');
  const [manualGame, setManualGame] = useState(categories[0] ?? 'Pokémon');
  const [manualSet, setManualSet] = useState('');
  const [manualNumber, setManualNumber] = useState('');
  const [manualCondition, setManualCondition] = useState<BuylistCondition>('NM');
  const [manualFinish, setManualFinish] = useState('Regular');
  const [manualQty, setManualQty] = useState('1');
  const [manualMarketPrice, setManualMarketPrice] = useState('');

  // Payout Rule builder state
  const [ruleName, setRuleName] = useState('');
  const [rulePriority, setRulePriority] = useState('10');
  const [ruleGame, setRuleGame] = useState<string>('all');
  const [ruleMinPrice, setRuleMinPrice] = useState('');
  const [ruleMaxPrice, setRuleMaxPrice] = useState('');
  const [ruleCashPct, setRuleCashPct] = useState('50');
  const [ruleCreditPct, setRuleCreditPct] = useState('65');
  const [ruleMinPayout, setRuleMinPayout] = useState('0.00');
  const [ruleMults, setRuleMults] = useState<BuylistConditionMultipliers>({
    ...DEFAULT_CONDITION_MULTIPLIERS,
  });

  const scanFileInputRef = useRef<HTMLInputElement | null>(null);

  const activeSession = useMemo(() => {
    const found = workspace.buylistSessions.find((s) => s.id === selectedSessionId);
    return found ?? workspace.buylistSessions[0] ?? null;
  }, [workspace.buylistSessions, selectedSessionId]);

  const activeItems = useMemo(() => {
    if (!activeSession) {
      return [];
    }
    return workspace.buylistItems.filter((item) => item.session_id === activeSession.id);
  }, [workspace.buylistItems, activeSession]);

  const isLocked = activeSession?.status === 'accepted' || activeSession?.status === 'cancelled';

  const rollup = useMemo(() => {
    if (!activeSession) {
      return computeBuylistSessionRollup([], 'store_credit', null);
    }
    return computeBuylistSessionRollup(
      activeItems,
      activeSession.payout_type,
      activeSession.split_cash_amount,
      activeSession.status === 'accepted',
    );
  }, [activeItems, activeSession]);

  const flashSaved = useCallback((rowId: string) => {
    setSavedRowId(rowId);
    window.setTimeout(() => {
      setSavedRowId((prev) => (prev === rowId ? null : prev));
    }, 1800);
  }, []);

  useEffect(() => {
    if (visibleRowIds.length === 0) {
      setActiveRowId(null);
      return;
    }
    setActiveRowId((prev) => (prev && visibleRowIds.includes(prev) ? prev : visibleRowIds[0]));
  }, [visibleRowIds]);

  const activeLineItem = useMemo(
    () => activeItems.find((item) => item.id === activeRowId) ?? null,
    [activeItems, activeRowId],
  );

  const syncSessionRollups = async (session: BuylistSession, nextItems: BuylistItem[]) => {
    const nextRollup = computeBuylistSessionRollup(
      nextItems,
      session.payout_type,
      session.split_cash_amount,
      false,
    );
    await onUpdateSession({
      ...session,
      status: nextItems.length > 0 && session.status === 'draft' ? 'quoted' : session.status,
      total_market_value: nextRollup.totalMarketValue,
      total_cash_offer: nextRollup.totalCashOffer,
      total_credit_offer: nextRollup.totalCreditOffer,
      final_payout_amount: nextRollup.finalPayoutAmount,
      updated_at: new Date().toISOString(),
    });
  };

  const handleStartNewQuote = async () => {
    try {
      const created = await onCreateSession('', '');
      setSelectedSessionId(created.id);
      setSubTab('quote');
      showToast(`Started new trade-in quote ${created.reference_code}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to start quote.', 'error');
    }
  };

  const handleDiscardDraft = async () => {
    if (!activeSession || !onDeleteSession || isLocked) {
      return;
    }
    setDiscardingDraft(true);
    try {
      const deletedCode = activeSession.reference_code;
      await onDeleteSession(activeSession.id);
      setConfirmDiscardOpen(false);
      setSelectedSessionId('');
      showToast(`Discarded draft quote ${deletedCode}.`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to discard draft quote.', 'error');
    } finally {
      setDiscardingDraft(false);
    }
  };

  const handleManualAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!manualName.trim()) {
      return;
    }
    let session = activeSession;
    if (!session || session.status === 'accepted') {
      session = await onCreateSession('', '');
      setSelectedSessionId(session.id);
    }

    const parsedMarket = Number.parseFloat(manualMarketPrice);
    const marketPrice = Number.isFinite(parsedMarket) && parsedMarket > 0 ? roundMoney(parsedMarket) : null;
    const qty = Math.max(1, Number.parseInt(manualQty, 10) || 1);
    const calc = calculateBuylistOffer(
      {
        marketPrice,
        game: manualGame,
        condition: manualCondition,
        quantity: qty,
      },
      workspace.buylistPayoutRules,
    );
    const now = new Date().toISOString();
    const newItem: BuylistItem = {
      id: crypto.randomUUID(),
      org_id: workspace.organization.id,
      session_id: session.id,
      game: manualGame,
      card_name: manualName.trim(),
      set_name: manualSet.trim(),
      set_code: '',
      collector_number: manualNumber.trim(),
      rarity: '',
      finish: manualFinish,
      condition: manualCondition,
      quantity: qty,
      market_price: marketPrice,
      cash_offer: calc.unitCashOffer,
      credit_offer: calc.unitCreditOffer,
      manual_offer_override: false,
      status: 'accepted',
      inventory_item_id: null,
      scan_item_id: null,
      created_at: now,
      updated_at: now,
    };

    await onUpsertBuylistItem(newItem);
    const nextList = [newItem, ...activeItems];
    await syncSessionRollups(session, nextList);

    setManualName('');
    setManualSet('');
    setManualNumber('');
    setManualQty('1');
    setManualMarketPrice('');

    if (calc.needsManualPrice) {
      showToast(
        `Added ${newItem.card_name} — missing market price, please enter an offer manually.`,
        'warning',
      );
    } else {
      showToast(
        `Added ${newItem.card_name} (${formatMoneyOrDash(calc.unitCashOffer, currency)} cash / ${formatMoneyOrDash(calc.unitCreditOffer, currency)} credit).`,
        'success',
      );
    }
  };

  const handleScanCardFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) {
      return;
    }

    let session = activeSession;
    if (!session || session.status === 'accepted') {
      session = await onCreateSession('', '');
      setSelectedSessionId(session.id);
    }

    setScanningCard(true);
    try {
      const composite = await buildCompositeScanImage(file, {
        quality: 0.8,
        includeMidRight: true,
      });
      let detectedName = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || 'Scanned Single';
      let detectedGame = categories[0] ?? 'Pokémon';
      let detectedSet = '';
      let detectedSetCode = '';
      let detectedNumber = '';
      let detectedRarity = '';
      let detectedFinish = 'Regular';
      let detectedMarket: number | null = null;

      try {
        const authHeaders = await getSupabaseAuthHeaders();
        const res = await fetch('/api/scan', {
          method: 'POST',
          headers: {'Content-Type': 'application/json', ...authHeaders},
          body: JSON.stringify({
            orgId: workspace.organization.id,
            mode: 'composite',
            composite: {
              mimeType: composite.mimeType,
              base64Data: composite.base64Data,
              includedRegions: composite.includedRegions,
            },
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            result?: {
              cardName?: string;
              game?: string | null;
              setName?: string | null;
              setCode?: string | null;
              collectorNumber?: string | null;
              rarity?: string | null;
              finish?: string;
              marketPrice?: number | null;
            };
            card?: {
              name?: string;
              game?: string | null;
              setName?: string;
              setCode?: string;
              collectorNumber?: string;
              rarity?: string;
              finish?: string;
              estimatedMarketPrice?: number | null;
            };
          };
          const scannedName = data.result?.cardName ?? data.card?.name;
          const scannedGame = data.result?.game ?? data.card?.game;
          const scannedSet = data.result?.setName ?? data.card?.setName;
          const scannedSetCode = data.result?.setCode ?? data.card?.setCode;
          const scannedNumber = data.result?.collectorNumber ?? data.card?.collectorNumber;
          const scannedRarity = data.result?.rarity ?? data.card?.rarity;
          const scannedFinish = data.result?.finish ?? data.card?.finish;
          const scannedMarket = data.result?.marketPrice ?? data.card?.estimatedMarketPrice;

          if (scannedName) {
            detectedName = scannedName;
          }
          if (scannedGame) {
            detectedGame = scannedGame;
          }
          if (scannedSet) {
            detectedSet = scannedSet;
          }
          if (scannedSetCode) {
            detectedSetCode = scannedSetCode;
          }
          if (scannedNumber) {
            detectedNumber = scannedNumber;
          }
          if (scannedRarity) {
            detectedRarity = scannedRarity;
          }
          if (scannedFinish && scannedFinish !== 'unknown') {
            detectedFinish = scannedFinish;
          }
          if (typeof scannedMarket === 'number' && scannedMarket > 0) {
            detectedMarket = roundMoney(scannedMarket);
          }
        }
      } catch {
        // Offline demo fallback — continue with photo filename and let staff confirm price
      }

      const calc = calculateBuylistOffer(
        {
          marketPrice: detectedMarket,
          game: detectedGame,
          condition: 'NM',
          quantity: 1,
        },
        workspace.buylistPayoutRules,
      );
      const now = new Date().toISOString();
      const scannedItem: BuylistItem = {
        id: crypto.randomUUID(),
        org_id: workspace.organization.id,
        session_id: session.id,
        game: detectedGame,
        card_name: detectedName,
        set_name: detectedSet,
        set_code: detectedSetCode,
        collector_number: detectedNumber,
        rarity: detectedRarity,
        finish: detectedFinish,
        condition: 'NM',
        quantity: 1,
        market_price: detectedMarket,
        cash_offer: calc.unitCashOffer,
        credit_offer: calc.unitCreditOffer,
        manual_offer_override: false,
        status: 'accepted',
        inventory_item_id: null,
        scan_item_id: null,
        created_at: now,
        updated_at: now,
      };

      await onUpsertBuylistItem(scannedItem);
      await syncSessionRollups(session, [scannedItem, ...activeItems]);
      showToast(
        calc.needsManualPrice
          ? `Scanned "${detectedName}" — enter market price or custom offer to finalize.`
          : `Scanned "${detectedName}" (${formatMoneyOrDash(calc.unitCashOffer, currency)} cash / ${formatMoneyOrDash(calc.unitCreditOffer, currency)} credit).`,
        calc.needsManualPrice ? 'warning' : 'success',
      );
    } finally {
      setScanningCard(false);
    }
  };

  const handleUpdateLine = useCallback(
    async (
      item: BuylistItem,
      patch: Partial<BuylistItem>,
      recalculateFromRules: boolean,
      toastMessage: string,
    ) => {
      if (!activeSession || isLocked) {
        return;
      }
      const now = new Date().toISOString();
      let nextItem: BuylistItem = {...item, ...patch, updated_at: now};
      if (recalculateFromRules && !nextItem.manual_offer_override) {
        const calc = calculateBuylistOffer(
          {
            marketPrice: nextItem.market_price,
            game: nextItem.game,
            condition: nextItem.condition,
            quantity: nextItem.quantity,
          },
          workspace.buylistPayoutRules,
        );
        nextItem = {
          ...nextItem,
          cash_offer: calc.unitCashOffer,
          credit_offer: calc.unitCreditOffer,
        };
      }

      await onUpsertBuylistItem(nextItem);
      const nextList = activeItems.map((row) => (row.id === item.id ? nextItem : row));
      await syncSessionRollups(activeSession, nextList);
      flashSaved(item.id);
      triggerRowFlash(item.id);
      showToast(toastMessage, 'success');
    },
    [
      activeItems,
      activeSession,
      flashSaved,
      isLocked,
      onUpsertBuylistItem,
      showToast,
      triggerRowFlash,
      workspace.buylistPayoutRules,
    ],
  );

  const handleRecalculateActiveQuote = async () => {
    if (!activeSession || isLocked || activeItems.length === 0) {
      return;
    }
    const recalculated = recalculateBuylistItems(activeItems, workspace.buylistPayoutRules);
    const lockedCount = recalculated.filter((i) => i.manual_offer_override).length;
    await onUpsertBuylistItems(recalculated);
    await syncSessionRollups(activeSession, recalculated);
    showToast(
      `Recalculated open offers${lockedCount > 0 ? ` (${lockedCount} Offer Locked line(s) protected)` : ''}.`,
      'success',
    );
  };

  const handleSaveNewRule = async (e: FormEvent) => {
    e.preventDefault();
    const now = new Date().toISOString();
    const parsedMin = Number.parseFloat(ruleMinPrice);
    const parsedMax = Number.parseFloat(ruleMaxPrice);
    const newRule: BuylistPayoutRule = {
      id: crypto.randomUUID(),
      org_id: workspace.organization.id,
      name:
        ruleName.trim() ||
        `${ruleGame === 'all' ? 'All Games' : ruleGame} (${ruleCashPct}% Cash / ${ruleCreditPct}% Credit)`,
      priority: Math.max(1, Number.parseInt(rulePriority, 10) || 10),
      game: ruleGame === 'all' ? null : ruleGame,
      min_market_price: Number.isFinite(parsedMin) && parsedMin >= 0 ? roundMoney(parsedMin) : null,
      max_market_price: Number.isFinite(parsedMax) && parsedMax > 0 ? roundMoney(parsedMax) : null,
      cash_pct: Math.max(0, Math.min(200, Number.parseFloat(ruleCashPct) || 50)),
      credit_pct: Math.max(0, Math.min(200, Number.parseFloat(ruleCreditPct) || 65)),
      condition_multipliers: {...ruleMults},
      min_payout: Math.max(0, Number.parseFloat(ruleMinPayout) || 0),
      is_active: true,
      created_at: now,
      updated_at: now,
    };
    await onSavePayoutRule(newRule);
    setRuleName('');
    setRuleMinPrice('');
    setRuleMaxPrice('');
    showToast(`Saved payout rule "${newRule.name}".`, 'success');
  };

  const handleCommitClick = async () => {
    if (!activeSession || isLocked) {
      return;
    }
    setCommitting(true);
    try {
      const res = await onCommitSession({
        sessionId: activeSession.id,
        locationMode,
        targetLocationId: locationMode === 'unassigned' ? null : targetLocationId || null,
      });
      showToast(
        `Trade-in ${activeSession.reference_code} completed! Added ${res.committedUnitCount} card(s) to Inventory (${formatMoney(res.finalPayout, currency)}).`,
        'success',
      );
      setShowReceiptModal(true);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not complete trade-in intake.',
        'error',
      );
    } finally {
      setCommitting(false);
    }
  };

  const handleExportReceiptCsv = () => {
    if (!activeSession) {
      return;
    }
    const csv = exportBuylistReceiptCsv(activeSession, activeItems);
    triggerTextDownload(
      `deckledger-tradein-${activeSession.reference_code.toLowerCase()}.csv`,
      csv,
      'text/csv;charset=utf-8;',
    );
    showToast(`Exported ${activeSession.reference_code} receipt CSV.`, 'success');
  };

  const phoneQrUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://deckledger.app';
    return `${origin}/?buylist=${encodeURIComponent(activeSession?.reference_code ?? 'NEW')}`;
  }, [activeSession?.reference_code]);

  const hotkeyBindings = useMemo<HotkeyBinding[]>(() => {
    const moveRow = (delta: -1 | 1) => {
      if (subTab !== 'quote' || visibleRowIds.length === 0) {
        return;
      }
      const curIdx = activeRowId ? visibleRowIds.indexOf(activeRowId) : -1;
      const nextIdx = stepRowIndex(curIdx, delta, visibleRowIds.length);
      if (nextIdx >= 0) {
        setActiveRowId(visibleRowIds[nextIdx]);
      }
    };

    const advanceToNextRow = (currentId: string) => {
      const curIdx = visibleRowIds.indexOf(currentId);
      if (curIdx < 0) {
        return;
      }
      const nextIdx = stepRowIndex(curIdx, 1, visibleRowIds.length);
      if (nextIdx >= 0 && nextIdx !== curIdx) {
        setActiveRowId(visibleRowIds[nextIdx]);
      }
    };

    const applyStatus = (status: 'accepted' | 'declined') => {
      if (subTab !== 'quote' || !activeLineItem) {
        return;
      }
      if (isLocked) {
        showToast('This trade-in quote is already completed and locked.', 'info');
        return;
      }
      const label = status === 'accepted' ? 'Accepted' : 'Declined';
      const targetId = activeLineItem.id;
      void handleUpdateLine(
        activeLineItem,
        {status},
        false,
        `${label} "${activeLineItem.card_name}"`,
      ).then(() => {
        advanceToNextRow(targetId);
      });
    };

    const applyCondition = (key: string) => {
      if (subTab !== 'quote' || !activeLineItem) {
        return;
      }
      if (isLocked) {
        showToast('This trade-in quote is already completed and locked.', 'info');
        return;
      }
      const condition = CONDITION_HOTKEY_MAP[key];
      if (!condition) {
        return;
      }
      void handleUpdateLine(
        activeLineItem,
        {condition},
        true,
        `Set Condition → ${condition} (${activeLineItem.card_name})`,
      );
    };

    const adjustQuantity = (delta: -1 | 1) => {
      if (subTab !== 'quote' || !activeLineItem) {
        return;
      }
      if (isLocked) {
        showToast('This trade-in quote is already completed and locked.', 'info');
        return;
      }
      const nextQty = Math.max(1, activeLineItem.quantity + delta);
      if (nextQty === activeLineItem.quantity) {
        triggerRowFlash(activeLineItem.id);
        showToast(`Quantity for "${activeLineItem.card_name}" is already 1.`, 'info');
        return;
      }
      void handleUpdateLine(
        activeLineItem,
        {quantity: nextQty},
        false,
        `Set Quantity → ${nextQty} (${activeLineItem.card_name})`,
      );
    };

    return [
      {
        key: '/',
        handler: () => {
          if (subTab !== 'quote') {
            return;
          }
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
      {key: 'a', handler: () => applyStatus('accepted')},
      {key: 'x', handler: () => applyStatus('declined')},
      {key: '1', handler: () => applyCondition('1')},
      {key: '2', handler: () => applyCondition('2')},
      {key: '3', handler: () => applyCondition('3')},
      {key: '4', handler: () => applyCondition('4')},
      {key: '5', handler: () => applyCondition('5')},
      {key: '+', handler: () => adjustQuantity(1)},
      {key: '=', handler: () => adjustQuantity(1)},
      {key: '-', handler: () => adjustQuantity(-1)},
      {
        key: 'Enter',
        shift: true,
        handler: () => {
          if (subTab !== 'quote' || !activeSession) {
            return;
          }
          if (isLocked) {
            showToast('This trade-in quote has already been added to inventory.', 'info');
            return;
          }
          if (rollup.acceptedCount === 0) {
            showToast('Accept at least one card before completing intake.', 'warning');
            return;
          }
          setShowConfirmIntakeModal(true);
        },
      },
    ];
  }, [
    activeLineItem,
    activeRowId,
    activeSession,
    handleUpdateLine,
    isLocked,
    rollup.acceptedCount,
    showToast,
    subTab,
    triggerRowFlash,
    visibleRowIds,
  ]);

  useHotkeys(hotkeyBindings, {
    enabled: hotkeysEnabled,
    textEntryModalOpen: showPhoneQrModal || showReceiptModal || showConfirmIntakeModal,
    onEscape: () => {
      if (shortcutSheetOpen) {
        setShortcutSheetOpen(false);
        return true;
      }
      if (showConfirmIntakeModal) {
        setShowConfirmIntakeModal(false);
        return true;
      }
      if (showPhoneQrModal) {
        setShowPhoneQrModal(false);
        return true;
      }
      if (showReceiptModal) {
        setShowReceiptModal(false);
        return true;
      }
      return false;
    },
  });

  const itemColumns: DataTableColumn<BuylistItem>[] = [
    {
      id: 'card',
      header: 'Card',
      accessor: (i) => i.card_name,
      sortable: true,
      render: (item) => (
        <div>
          <div className="font-medium text-slate-900 flex items-center gap-1.5">
            <span>{item.card_name}</span>
            <InlineSavedCheck visible={savedRowId === item.id} />
          </div>
          <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
            {item.set_name && <span>{item.set_name}</span>}
            {item.collector_number && (
              <span className="tabular-nums">#{item.collector_number}</span>
            )}
            {item.manual_offer_override && (
              <span className="font-semibold text-emerald-700 inline-flex items-center gap-0.5">
                <Lock className="h-3 w-3" />
                Offer Locked
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      id: 'game',
      header: 'Game',
      accessor: (i) => i.game,
      sortable: true,
      render: (item) => (
        <span className="text-xs font-medium text-slate-700 whitespace-nowrap">{item.game}</span>
      ),
    },
    {
      id: 'condition',
      header: 'Condition',
      accessor: (i) => i.condition,
      sortable: true,
      render: (item) => (
        <select
          value={item.condition}
          disabled={isLocked}
          aria-label={`Condition for ${item.card_name}`}
          onChange={(e) =>
            void handleUpdateLine(
              item,
              {condition: e.target.value as BuylistCondition},
              true,
              `Updated ${item.card_name} to ${e.target.value}.`,
            )
          }
          className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none disabled:bg-slate-50"
        >
          {BUYLIST_CONDITIONS.map((cond) => (
            <option key={cond} value={cond}>
              {cond}
            </option>
          ))}
        </select>
      ),
    },
    {
      id: 'finish',
      header: 'Finish',
      accessor: (i) => i.finish,
      sortable: true,
      render: (item) => (
        <span className="text-xs text-slate-700 whitespace-nowrap">{item.finish}</span>
      ),
    },
    {
      id: 'market_price',
      header: 'Market Price',
      accessor: (i) => i.market_price ?? -1,
      sortable: true,
      align: 'right',
      render: (item) => {
        const missing = item.market_price === null || item.market_price <= 0;
        return (
          <div className="flex flex-col items-end gap-0.5">
            <input
              type="number"
              step="0.01"
              min={0}
              disabled={isLocked}
              value={item.market_price ?? ''}
              placeholder="Enter price"
              aria-label={`Market price for ${item.card_name}`}
              onChange={(e) => {
                const parsed = Number.parseFloat(e.target.value);
                const nextMarket = Number.isFinite(parsed) && parsed > 0 ? roundMoney(parsed) : null;
                void handleUpdateLine(
                  item,
                  {market_price: nextMarket},
                  true,
                  `Updated market price for ${item.card_name}.`,
                );
              }}
              className={`w-24 rounded-md border px-2 py-1 text-right tabular-nums text-xs focus:border-emerald-600 focus:outline-none disabled:bg-slate-50 ${
                missing ? 'border-amber-400 bg-amber-50/50 text-amber-900' : 'border-slate-200 text-slate-900'
              }`}
            />
            {missing && (
              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-700 whitespace-nowrap">
                <AlertTriangle className="h-3 w-3" />
                Enter Price
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: 'cash_offer',
      header: 'Cash Offer',
      accessor: (i) => i.cash_offer ?? -1,
      sortable: true,
      align: 'right',
      render: (item) => (
        <div className="inline-flex items-center justify-end gap-1">
          <input
            type="number"
            step="0.01"
            min={0}
            disabled={isLocked}
            value={item.cash_offer ?? ''}
            placeholder="—"
            aria-label={`Cash offer for ${item.card_name}`}
            onChange={(e) => {
              const parsed = Number.parseFloat(e.target.value);
              const val = Number.isFinite(parsed) && parsed >= 0 ? roundMoney(parsed) : null;
              void handleUpdateLine(
                item,
                {cash_offer: val, manual_offer_override: true},
                false,
                `Cash offer locked at ${formatMoneyOrDash(val, currency)} for ${item.card_name}.`,
              );
            }}
            className="w-24 rounded-md border border-slate-200 px-2 py-1 text-right tabular-nums text-xs font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none disabled:bg-slate-50"
          />
          {item.manual_offer_override && !isLocked && (
            <button
              type="button"
              title="Unlock to use payout rules again"
              onClick={() =>
                void handleUpdateLine(
                  item,
                  {manual_offer_override: false},
                  true,
                  `Unlocked rule pricing for ${item.card_name}.`,
                )
              }
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-blue-600"
            >
              <Unlock className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ),
    },
    {
      id: 'credit_offer',
      header: 'Credit Offer',
      accessor: (i) => i.credit_offer ?? -1,
      sortable: true,
      align: 'right',
      render: (item) => (
        <input
          type="number"
          step="0.01"
          min={0}
          disabled={isLocked}
          value={item.credit_offer ?? ''}
          placeholder="—"
          aria-label={`Store credit offer for ${item.card_name}`}
          onChange={(e) => {
            const parsed = Number.parseFloat(e.target.value);
            const val = Number.isFinite(parsed) && parsed >= 0 ? roundMoney(parsed) : null;
            void handleUpdateLine(
              item,
              {credit_offer: val, manual_offer_override: true},
              false,
              `Store credit offer locked at ${formatMoneyOrDash(val, currency)} for ${item.card_name}.`,
            );
          }}
          className="w-24 rounded-md border border-slate-200 px-2 py-1 text-right tabular-nums text-xs font-semibold text-emerald-700 focus:border-emerald-600 focus:outline-none disabled:bg-slate-50"
        />
      ),
    },
    {
      id: 'quantity',
      header: 'Qty',
      accessor: (i) => i.quantity,
      sortable: true,
      align: 'right',
      render: (item) => (
        <input
          type="number"
          inputMode="numeric"
          min={1}
          disabled={isLocked}
          value={item.quantity}
          aria-label={`Quantity for ${item.card_name}`}
          onChange={(e) => {
            const qty = Math.max(1, Number.parseInt(e.target.value, 10) || 1);
            void handleUpdateLine(
              item,
              {quantity: qty},
              false,
              `Updated quantity to ${qty} for ${item.card_name}.`,
            );
          }}
          className="w-24 min-w-[88px] rounded-md border border-slate-200 px-2 py-1 text-right tabular-nums text-base font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none disabled:bg-slate-50 sm:text-sm"
        />
      ),
    },
    {
      id: 'status',
      header: 'Decision',
      accessor: (i) => i.status,
      sortable: true,
      align: 'right',
      render: (item) => (
        <div className="inline-flex items-center justify-end gap-1">
          <button
            type="button"
            disabled={isLocked}
            onClick={() =>
              void handleUpdateLine(
                item,
                {status: item.status === 'accepted' ? 'pending' : 'accepted'},
                false,
                `${item.card_name} marked ${item.status === 'accepted' ? 'pending' : 'accepted'}.`,
              )
            }
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
              item.status === 'accepted'
                ? 'bg-emerald-600 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:text-emerald-700'
            } disabled:opacity-60`}
          >
            <Check className="h-3 w-3" />
            <span>Accept</span>
          </button>
          <button
            type="button"
            disabled={isLocked}
            onClick={() =>
              void handleUpdateLine(
                item,
                {status: item.status === 'declined' ? 'pending' : 'declined'},
                false,
                `${item.card_name} marked ${item.status === 'declined' ? 'pending' : 'declined'}.`,
              )
            }
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
              item.status === 'declined'
                ? 'bg-slate-700 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
            } disabled:opacity-60`}
          >
            <X className="h-3 w-3" />
            <span>Decline</span>
          </button>
          {!isLocked && (
            <button
              type="button"
              onClick={() => {
                void onDeleteBuylistItem(item.id).then(() => {
                  const nextList = activeItems.filter((r) => r.id !== item.id);
                  if (activeSession) {
                    void syncSessionRollups(activeSession, nextList);
                  }
                  showToast(`Removed ${item.card_name} from quote.`, 'info');
                });
              }}
              aria-label={`Remove ${item.card_name}`}
              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ),
    },
  ];

  const itemFilters: DataTableFilterDef<BuylistItem>[] = [
    {
      id: 'game',
      label: 'Game',
      allLabel: 'Games',
      options: Array.from(new Set(activeItems.map((i) => i.game))).map((g) => ({
        value: g,
        label: g,
      })),
      predicate: (row, val) => row.game === val,
    },
    {
      id: 'condition',
      label: 'Condition',
      allLabel: 'Conditions',
      options: BUYLIST_CONDITIONS.map((c) => ({value: c, label: c})),
      predicate: (row, val) => row.condition === val,
    },
    {
      id: 'status',
      label: 'Decision',
      allLabel: 'Decisions',
      options: [
        {value: 'accepted', label: 'Accepted'},
        {value: 'pending', label: 'Pending'},
        {value: 'declined', label: 'Declined'},
      ],
      predicate: (row, val) => row.status === val,
    },
  ];

  const totalUnits = useMemo(
    () => activeItems.reduce((sum, item) => sum + item.quantity, 0),
    [activeItems],
  );
  const pendingCount = useMemo(
    () => activeItems.filter((item) => item.status === 'pending').length,
    [activeItems],
  );

  const splitCashValue =
    activeSession?.payout_type === 'split'
      ? Math.min(
          rollup.totalCashOffer,
          Math.max(
            0,
            activeSession.split_cash_amount ?? roundMoney(rollup.totalCashOffer / 2),
          ),
        )
      : 0;
  const splitCreditValue =
    activeSession?.payout_type === 'split'
      ? roundMoney(rollup.totalCreditOffer * rollup.splitCreditShare)
      : 0;
  const splitCashPct =
    rollup.totalCashOffer > 0 ? Math.round(rollup.splitCashShare * 100) : 0;
  const splitCreditPct =
    rollup.totalCashOffer > 0
      ? Math.round(rollup.splitCreditShare * 100)
      : rollup.totalCreditOffer > 0
        ? 100
        : 0;
  const hasCustomerInfo = Boolean(
    activeSession?.customer_name.trim() ||
      activeSession?.customer_email.trim() ||
      activeSession?.notes.trim(),
  );

  return (
    <div className="space-y-4 pb-32">
      {/* Top Bar: Session Switcher & View Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] print:hidden">
        <div>
          <h2 className="text-base font-bold text-slate-900">Buylist &amp; Trade-In Desk</h2>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Scan walk-in cards, quote cash or store credit payouts, print customer receipts, and move accepted cards directly into stock.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Buylist views"
            className="relative grid grid-cols-3 rounded-full bg-slate-100 p-1"
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-full bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
              style={{
                transform: `translateX(${
                  subTab === 'quote' ? 0 : subTab === 'rules' ? 100 : 200
                }%)`,
              }}
            />
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'quote'}
              onClick={() => setSubTab('quote')}
              className={`relative z-10 min-h-[34px] px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                subTab === 'quote' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Active Quote
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'rules'}
              onClick={() => setSubTab('rules')}
              className={`relative z-10 inline-flex min-h-[34px] items-center justify-center gap-1.5 px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                subTab === 'rules' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Payout Rules</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'history'}
              onClick={() => setSubTab('history')}
              className={`relative z-10 min-h-[34px] px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                subTab === 'history' ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Past Intakes
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleStartNewQuote()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap motion-safe:transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Quote</span>
          </button>

          {subTab === 'quote' && activeSession && !isLocked && onDeleteSession && (
            <button
              type="button"
              onClick={() => setConfirmDiscardOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 whitespace-nowrap motion-safe:transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Discard Draft</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShortcutSheetOpen(true)}
            title={`Keyboard Shortcuts (${hotkeysEnabled ? 'On' : 'Off'}) — Press ?`}
            aria-label="Keyboard Shortcuts"
            className={`relative inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border text-xs font-semibold whitespace-nowrap transition-colors ${
              hotkeysEnabled
                ? 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40'
                : 'border-slate-200 bg-slate-50 text-slate-400 hover:text-slate-700'
            }`}
          >
            <HelpCircle className="h-4 w-4" />
            {hotkeysEnabled && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-emerald-500"
              />
            )}
          </button>
        </div>
      </div>

      {subTab === 'history' ? (
        <div className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-sm font-semibold text-slate-900">Past Intakes</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Completed walk-in trade-ins and buylist intakes with customer receipts.
            </p>
          </div>
          {workspace.buylistSessions.filter((s) => s.status === 'accepted' || Boolean(s.accepted_at)).length === 0 ? (
            <div className="px-6 py-12 text-center space-y-2">
              <div className="text-sm font-semibold text-slate-900">No completed intakes yet</div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Completed trade-in quotes will appear here with payout totals and printable receipts.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {workspace.buylistSessions
                .filter((s) => s.status === 'accepted' || Boolean(s.accepted_at))
                .map((sess) => (
                  <div
                    key={sess.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/70"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {sess.customer_name || 'Walk-In Customer'}
                        </span>
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                          Completed
                        </span>
                        <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                          {PAYOUT_LABELS[sess.payout_type]}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {sess.reference_code} ·{' '}
                        {new Date(sess.accepted_at ?? sess.updated_at).toLocaleString()}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-bold tabular-nums text-slate-900">
                        {formatMoney(sess.final_payout_amount, currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSessionId(sess.id);
                          setShowReceiptModal(true);
                        }}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>View Receipt</span>
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      ) : subTab === 'rules' ? (
        <div className="space-y-5">
          {/* Payout Rules List */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Trade-In Payout Rules
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Game-specific rules beat global fallback rules. Lower priority numbers apply first. Default fallback is 50% cash / 65% store credit.
                </p>
              </div>
              {activeSession && !isLocked && activeItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRecalculateActiveQuote()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Recalculate Active Quote</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-5 py-3">Priority & Rule</th>
                    <th className="px-4 py-3">Game & Price Tier</th>
                    <th className="px-4 py-3 text-right">Cash %</th>
                    <th className="px-4 py-3 text-right">Credit %</th>
                    <th className="px-4 py-3">Condition Multipliers</th>
                    <th className="px-5 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...workspace.buylistPayoutRules]
                    .sort((a, b) => a.priority - b.priority)
                    .map((rule) => (
                      <tr key={rule.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3">
                          <div className="font-semibold text-slate-900">
                            <span className="tabular-nums text-xs text-slate-400 mr-2">
                              #{rule.priority}
                            </span>
                            {rule.name}
                          </div>
                          {rule.min_payout > 0 && (
                            <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                              Min payout floor: {formatMoney(rule.min_payout, currency)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          <div>{rule.game || 'All Games (Default)'}</div>
                          <div className="tabular-nums text-slate-500 mt-0.5">
                            {rule.min_market_price !== null || rule.max_market_price !== null
                              ? `${rule.min_market_price !== null ? formatMoney(rule.min_market_price, currency) : '$0.00'} – ${rule.max_market_price !== null ? formatMoney(rule.max_market_price, currency) : 'Any'}`
                              : 'All Prices'}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.5"
                            min={0}
                            max={200}
                            value={rule.cash_pct}
                            aria-label={`Cash percentage for ${rule.name}`}
                            onChange={(e) => {
                              const next = Math.max(0, Number.parseFloat(e.target.value) || 0);
                              void onSavePayoutRule({
                                ...rule,
                                cash_pct: next,
                                updated_at: new Date().toISOString(),
                              }).then(() => showToast(`Updated ${rule.name} cash rate to ${next}%.`, 'success'));
                            }}
                            className="w-24 min-w-[88px] rounded-md border border-slate-200 px-2 py-1 text-right tabular-nums text-base font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none sm:text-sm"
                          />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.5"
                            min={0}
                            max={200}
                            value={rule.credit_pct}
                            aria-label={`Store credit percentage for ${rule.name}`}
                            onChange={(e) => {
                              const next = Math.max(0, Number.parseFloat(e.target.value) || 0);
                              void onSavePayoutRule({
                                ...rule,
                                credit_pct: next,
                                updated_at: new Date().toISOString(),
                              }).then(() => showToast(`Updated ${rule.name} store credit rate to ${next}%.`, 'success'));
                            }}
                            className="w-24 min-w-[88px] rounded-md border border-slate-200 px-2 py-1 text-right tabular-nums text-base font-semibold text-emerald-700 focus:border-emerald-600 focus:outline-none sm:text-sm"
                          />
                        </td>
                        <td className="px-4 py-3 tabular-nums text-xs text-slate-600">
                          NM {(rule.condition_multipliers.NM * 100).toFixed(0)}% · LP{' '}
                          {(rule.condition_multipliers.LP * 100).toFixed(0)}% · MP{' '}
                          {(rule.condition_multipliers.MP * 100).toFixed(0)}% · HP{' '}
                          {(rule.condition_multipliers.HP * 100).toFixed(0)}% · DMG{' '}
                          {(rule.condition_multipliers.DMG * 100).toFixed(0)}%
                        </td>
                        <td className="px-5 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                void onSavePayoutRule({
                                  ...rule,
                                  is_active: !rule.is_active,
                                  updated_at: new Date().toISOString(),
                                }).then(() =>
                                  showToast(
                                    `${rule.name} ${rule.is_active ? 'paused' : 'activated'}.`,
                                    'info',
                                  ),
                                )
                              }
                              className={`rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                                rule.is_active
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-slate-200 bg-slate-50 text-slate-500'
                              }`}
                            >
                              {rule.is_active ? 'Active' : 'Paused'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void onDeletePayoutRule(rule.id).then(() =>
                                  showToast(`Removed payout rule "${rule.name}".`, 'info'),
                                )
                              }
                              aria-label={`Delete payout rule ${rule.name}`}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Add New Payout Rule Form */}
          <form
            onSubmit={handleSaveNewRule}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
          >
            <h3 className="text-sm font-semibold text-slate-900">Add Payout Rule</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Rule Name</label>
                <input
                  type="text"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder="e.g. High-End Pokémon ($50+)"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Game</label>
                <select
                  value={ruleGame}
                  onChange={(e) => setRuleGame(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="all">All Games</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
                <input
                  type="number"
                  min={1}
                  value={rulePriority}
                  onChange={(e) => setRulePriority(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Cash (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={200}
                  value={ruleCashPct}
                  onChange={(e) => setRuleCashPct(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Credit (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min={0}
                  max={200}
                  value={ruleCreditPct}
                  onChange={(e) => setRuleCreditPct(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Min Market ({getCurrencySymbol(currency)})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  placeholder="Any"
                  value={ruleMinPrice}
                  onChange={(e) => setRuleMinPrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 tabular-nums text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Max Market ({getCurrencySymbol(currency)})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  placeholder="Any"
                  value={ruleMaxPrice}
                  onChange={(e) => setRuleMaxPrice(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 tabular-nums text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Min Payout ({getCurrencySymbol(currency)})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={ruleMinPayout}
                  onChange={(e) => setRuleMinPayout(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 tabular-nums text-xs"
                />
              </div>
              {BUYLIST_CONDITIONS.map((cond) => (
                <div key={cond}>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {cond} Mult
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min={0}
                    max={1.5}
                    value={ruleMults[cond]}
                    onChange={(e) =>
                      setRuleMults((prev) => ({
                        ...prev,
                        [cond]: Math.max(0, Number.parseFloat(e.target.value) || 0),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 tabular-nums text-xs"
                  />
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Save Payout Rule</span>
              </button>
            </div>
          </form>
        </div>
      ) : (
        <>
          {/* Quote Header & Intake Controls */}
          {activeSession ? (
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 space-y-3.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] print:hidden">
              {/* Row 1: Quote Selector, Progress & Payout Mode */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    value={activeSession.id}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                    aria-label="Select trade-in quote session"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 tabular-nums text-xs font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
                  >
                    {workspace.buylistSessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.reference_code} · {s.customer_name || 'Walk-In Customer'} ({s.status})
                      </option>
                    ))}
                  </select>

                  {isLocked ? (
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 whitespace-nowrap">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Completed &amp; Locked</span>
                    </span>
                  ) : (
                    <span className="text-xs text-slate-500 whitespace-nowrap">
                      Auto-saves
                    </span>
                  )}

                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 tabular-nums whitespace-nowrap">
                    <span>
                      {totalUnits} {totalUnits === 1 ? 'card' : 'cards'} · {activeItems.length}{' '}
                      {activeItems.length === 1 ? 'line' : 'lines'}
                    </span>
                    {activeItems.length > 0 && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="text-emerald-700 font-semibold">
                          {rollup.acceptedCount} Accepted
                        </span>
                        {pendingCount > 0 && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="text-amber-700 font-semibold">
                              {pendingCount} Pending
                            </span>
                          </>
                        )}
                        {rollup.declinedCount > 0 && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-500">
                              {rollup.declinedCount} Declined
                            </span>
                          </>
                        )}
                      </>
                    )}
                  </span>
                </div>

                {/* Payout Mode Segmented Control */}
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                  {(['cash', 'store_credit', 'split'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      disabled={isLocked}
                      onClick={() => {
                        const nextRollup = computeBuylistSessionRollup(
                          activeItems,
                          mode,
                          activeSession.split_cash_amount,
                        );
                        void onUpdateSession({
                          ...activeSession,
                          payout_type: mode,
                          final_payout_amount: nextRollup.finalPayoutAmount,
                          updated_at: new Date().toISOString(),
                        });
                      }}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                        activeSession.payout_type === mode
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      } disabled:opacity-60`}
                    >
                      {PAYOUT_LABELS[mode]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Row 2: Primary Intake Actions Above the Fold */}
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                {!isLocked ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={scanFileInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={handleScanCardFile}
                    />
                    <button
                      type="button"
                      disabled={scanningCard}
                      onClick={() => scanFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      <span>{scanningCard ? 'Scanning Card...' : 'Scan Card'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPhoneQrModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      <span>Scan via Phone QR</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowManualForm((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{showManualForm ? 'Hide Manual Entry' : 'Add Manually'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">
                    This intake is locked and added to inventory.
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {activeItems.length > 0 && !isLocked && (
                    <button
                      type="button"
                      onClick={() => void handleRecalculateActiveQuote()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Refresh Rule Offers</span>
                    </button>
                  )}

                  <button
                    type="button"
                    aria-expanded={showCustomerFields}
                    onClick={() => setShowCustomerFields((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <span>
                      {showCustomerFields
                        ? 'Hide Customer / Notes'
                        : hasCustomerInfo
                          ? 'Customer / Notes (Added)'
                          : 'Add Customer / Notes'}
                    </span>
                    {showCustomerFields ? (
                      <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                    )}
                  </button>
                </div>
              </div>

              {/* Collapsible Customer & Counter Notes (collapsed by default) */}
              {showCustomerFields && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Customer Name (Optional)
                    </label>
                    <input
                      type="text"
                      disabled={isLocked}
                      value={activeSession.customer_name}
                      placeholder="Walk-in collector name"
                      onChange={(e) =>
                        void onUpdateSession({
                          ...activeSession,
                          customer_name: e.target.value,
                          updated_at: new Date().toISOString(),
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Customer Email (Optional)
                    </label>
                    <input
                      type="email"
                      disabled={isLocked}
                      value={activeSession.customer_email}
                      placeholder="receipt@collector.com"
                      onChange={(e) =>
                        void onUpdateSession({
                          ...activeSession,
                          customer_email: e.target.value,
                          updated_at: new Date().toISOString(),
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Counter Notes
                    </label>
                    <input
                      type="text"
                      disabled={isLocked}
                      value={activeSession.notes}
                      placeholder="e.g. Local trade night binder buy"
                      onChange={(e) =>
                        void onUpdateSession({
                          ...activeSession,
                          notes: e.target.value,
                          updated_at: new Date().toISOString(),
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none disabled:bg-slate-50"
                    />
                  </div>
                </div>
              )}

              {/* Split Payout Controls */}
              {activeSession.payout_type === 'split' && (
                <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3.5 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-slate-900">
                      Split Payout Ratio ({splitCashPct}% Cash / {splitCreditPct}% Store Credit)
                    </div>
                    <div className="text-xs text-slate-600">
                      Each card&apos;s inventory purchase cost uses the weighted blend of its cash and credit offers.
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1">
                      {[
                        {label: '25% Cash', share: 0.25},
                        {label: '50/50', share: 0.5},
                        {label: '75% Cash', share: 0.75},
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          disabled={isLocked || rollup.totalCashOffer <= 0}
                          onClick={() => {
                            const nextCash = roundMoney(rollup.totalCashOffer * preset.share);
                            const nextRollup = computeBuylistSessionRollup(
                              activeItems,
                              'split',
                              nextCash,
                            );
                            void onUpdateSession({
                              ...activeSession,
                              payout_type: 'split',
                              split_cash_amount: nextCash,
                              final_payout_amount: nextRollup.finalPayoutAmount,
                              updated_at: new Date().toISOString(),
                            });
                          }}
                          className="rounded-md border border-blue-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <span>Cash Portion</span>
                      <div className="relative flex items-center">
                        <span className="pointer-events-none absolute left-2.5 text-xs font-medium text-slate-500">
                          {getCurrencySymbol(currency)}
                        </span>
                        <input
                          type="number"
                          step="0.50"
                          min={0}
                          max={rollup.totalCashOffer}
                          disabled={isLocked}
                          value={splitCashValue}
                          onChange={(e) => {
                            const parsed = Math.max(
                              0,
                              Math.min(rollup.totalCashOffer, Number.parseFloat(e.target.value) || 0),
                            );
                            const nextRollup = computeBuylistSessionRollup(
                              activeItems,
                              'split',
                              parsed,
                            );
                            void onUpdateSession({
                              ...activeSession,
                              split_cash_amount: roundMoney(parsed),
                              final_payout_amount: nextRollup.finalPayoutAmount,
                              updated_at: new Date().toISOString(),
                            });
                          }}
                          className="w-28 rounded-md border border-slate-300 bg-white pl-9 pr-2.5 py-1 text-right tabular-nums text-xs font-semibold text-slate-900"
                        />
                      </div>
                    </label>
                    <div className="text-xs text-slate-700 tabular-nums">
                      Store Credit Remainder:{' '}
                      <strong className="text-emerald-700">
                        {formatMoney(splitCreditValue, currency)}
                      </strong>
                    </div>
                  </div>
                </div>
              )}

              {/* Collapsible Manual Quick Add Form */}
              {showManualForm && !isLocked && (
                <form
                  onSubmit={handleManualAdd}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <input
                      type="text"
                      required
                      value={manualName}
                      onChange={(e) => setManualName(e.target.value)}
                      placeholder="Card name (e.g. Charizard ex)"
                      className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                    />
                    <select
                      value={manualGame}
                      onChange={(e) => setManualGame(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={manualSet}
                      onChange={(e) => setManualSet(e.target.value)}
                      placeholder="Set name"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                    <input
                      type="text"
                      value={manualNumber}
                      onChange={(e) => setManualNumber(e.target.value)}
                      placeholder="Card #"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs tabular-nums"
                    />
                    <select
                      value={manualCondition}
                      onChange={(e) => setManualCondition(e.target.value as BuylistCondition)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold"
                    >
                      {BUYLIST_CONDITIONS.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <select
                      value={manualFinish}
                      onChange={(e) => setManualFinish(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      {FINISH_OPTIONS.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={manualQty}
                      onChange={(e) => setManualQty(e.target.value)}
                      placeholder="Qty"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 tabular-nums text-xs"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={manualMarketPrice}
                      onChange={(e) => setManualMarketPrice(e.target.value)}
                      placeholder={`Market (${currency})`}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 tabular-nums text-xs"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Card</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-900">No trade-in quotes yet</div>
              <p className="text-xs text-slate-500">
                Start a new trade-in quote to scan cards and build a cash or store credit offer.
              </p>
              <button
                type="button"
                onClick={() => void handleStartNewQuote()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Start First Trade-In</span>
              </button>
            </div>
          )}

          {/* Intake Line Items DataTable */}
          {activeSession && (
            <div className="print:hidden pb-4">
              <DataTable
                rows={activeItems}
                rowKey={(i) => i.id}
                columns={itemColumns}
                filters={itemFilters}
                collapsibleTopFilters={false}
                searchPlaceholder="Search cards by name, set, or game..."
                searchAccessor={(i) =>
                  `${i.card_name} ${i.game} ${i.set_name} ${i.collector_number} ${i.condition} ${i.finish}`
                }
                emptyTitle="No cards in this quote yet"
                emptyDescription="Scan a walk-in card, pair a phone camera, or add one manually to start building this offer."
                emptyAction={
                  !isLocked ? (
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={scanningCard}
                        onClick={() => scanFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        <span>{scanningCard ? 'Scanning Card...' : 'Scan Card'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowPhoneQrModal(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <QrCode className="h-3.5 w-3.5" />
                        <span>Scan via Phone QR</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowManualForm(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add Manually</span>
                      </button>
                    </div>
                  ) : undefined
                }
                activeRowId={activeRowId}
                flashedRowId={flashedRowId}
                onRowClick={(row) => setActiveRowId(row.id)}
                searchInputRef={searchInputRef}
                onVisibleRowIdsChange={setVisibleRowIds}
              />
            </div>
          )}

          {/* Sticky Summary Footer */}
          {activeSession && (
            <div className="sm:sticky sm:bottom-[var(--mobile-nav-h)] md:bottom-3 z-20 mt-4 rounded-xl border border-slate-200 bg-white/95 backdrop-blur-xs shadow-sm px-4 py-3 sm:px-5 sm:py-4 print:hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
                <div className="flex flex-wrap items-center gap-3 sm:gap-6">
                  <div>
                    <div className="text-xs text-slate-500">Market Value</div>
                    <div className="tabular-nums text-sm font-semibold text-slate-900">
                      {formatMoney(rollup.totalMarketValue, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Cash Offer</div>
                    <div className="tabular-nums text-sm font-semibold text-slate-900">
                      {formatMoney(rollup.totalCashOffer, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Store Credit Offer</div>
                    <div className="tabular-nums text-sm font-semibold text-emerald-700">
                      {formatMoney(rollup.totalCreditOffer, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">
                      Final Payout ({PAYOUT_LABELS[activeSession.payout_type]})
                    </div>
                    <div className="tabular-nums text-base font-bold text-emerald-700">
                      {formatMoney(rollup.finalPayoutAmount, currency)}
                    </div>
                  </div>
                  <div className="text-xs text-slate-500">
                    <span className="font-semibold text-emerald-700">{rollup.acceptedCount} accepted</span>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span>{rollup.declinedCount} declined</span>
                    {rollup.missingPriceCount > 0 && (
                      <>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className="font-semibold text-amber-700">
                          {rollup.missingPriceCount} need price
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {!isLocked && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-slate-500">Destination:</span>
                      <select
                        value={locationMode}
                        onChange={(e) =>
                          setLocationMode(e.target.value as BuylistLocationAssignmentMode)
                        }
                        aria-label="Storage assignment mode"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700"
                      >
                        <option value="chosen_location">Send to Binder / Box</option>
                        <option value="auto_slot">Auto-Assign Cabinet Slot</option>
                        <option value="unassigned">Leave Unassigned</option>
                      </select>

                      {locationMode !== 'unassigned' && workspace.storageLocations.length > 0 && (
                        <select
                          value={targetLocationId}
                          onChange={(e) => setTargetLocationId(e.target.value)}
                          aria-label="Destination binder or box"
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-800"
                        >
                          {workspace.storageLocations.map((loc) => (
                            <option key={loc.id} value={loc.id}>
                              {loc.name} ({loc.prefix})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowReceiptModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>Customer Receipt</span>
                  </button>

                  {!isLocked ? (
                    <button
                      type="button"
                      disabled={committing || rollup.acceptedCount === 0}
                      onClick={() => setShowConfirmIntakeModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>
                        {committing ? 'Adding to Stock...' : 'Approve & Add to Stock'}
                      </span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 whitespace-nowrap">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Added to Inventory</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Phone QR Pairing Modal */}
      {showPhoneQrModal && activeSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 print:hidden">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Scan Cards via Phone ({activeSession.reference_code})
              </h3>
              <button
                type="button"
                onClick={() => setShowPhoneQrModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close phone QR modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Point your phone camera at this QR code to photograph trade-in stacks straight into quote{' '}
              <span className="tabular-nums font-semibold text-slate-900">
                {activeSession.reference_code}
              </span>
              .
            </p>
            <div className="flex justify-center py-2">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <QrCodeSvg value={phoneQrUrl} size={184} />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowPhoneQrModal(false)}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printable Customer Receipt Modal */}
      {showReceiptModal && activeSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] print:static print:bg-white print:p-0">
          <div
            ref={receiptDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Customer receipt"
            className="w-full max-w-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-xl space-y-5 animate-modal-in sm:p-6 print:max-h-none print:border-0 print:p-0 print:shadow-none"
          >
            <div className="sticky top-0 z-10 -mx-4 flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-4 pb-4 pt-1 sm:-mx-6 sm:px-6 print:static print:mx-0 print:px-0">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {workspace.organization.name}
                </h3>
                <div className="text-xs text-slate-500 mt-0.5">
                  Trade-In & Buylist Receipt · Ref{' '}
                  <span className="tabular-nums font-semibold text-slate-800">
                    {activeSession.reference_code}
                  </span>
                </div>
              </div>
              <div className="text-right text-xs text-slate-600">
                <div className="font-semibold text-slate-900">
                  {activeSession.customer_name || 'Walk-In Customer'}
                </div>
                {activeSession.customer_email && <div>{activeSession.customer_email}</div>}
                <div className="tabular-nums text-slate-500 mt-0.5">
                  {new Date(activeSession.accepted_at ?? activeSession.updated_at).toLocaleString()}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">Accepted Card</th>
                    <th className="py-2 px-2 font-semibold">Cond.</th>
                    <th className="py-2 px-2 text-right font-semibold">Qty</th>
                    <th className="py-2 px-2 text-right font-semibold">Unit Payout</th>
                    <th className="py-2 pl-2 text-right font-semibold">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeItems
                    .filter((i) => i.status === 'accepted')
                    .map((item) => {
                      const unitCost = resolvePerUnitPurchaseCost(
                        item,
                        activeSession.payout_type,
                        rollup.splitCashShare,
                      );
                      return (
                        <tr key={item.id}>
                          <td className="py-2 pr-3">
                            <div className="font-medium text-slate-900">{item.card_name}</div>
                            <div className="text-[11px] text-slate-500">
                              {item.game}
                              {item.set_name ? ` · ${item.set_name}` : ''}
                              {item.finish ? ` · ${item.finish}` : ''}
                            </div>
                          </td>
                          <td className="py-2 px-2 tabular-nums text-slate-700">
                            {item.condition}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums text-slate-900">
                            {item.quantity}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums text-slate-700">
                            {formatMoney(unitCost, currency)}
                          </td>
                          <td className="py-2 pl-2 text-right tabular-nums font-semibold text-slate-900">
                            {formatMoney(roundMoney(unitCost * item.quantity), currency)}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Accepted Cards</span>
                <span className="tabular-nums font-semibold text-slate-900">
                  {rollup.acceptedCount} line(s) · {rollup.acceptedUnitCount} copy(s)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Declined / Returned to Customer</span>
                <span className="tabular-nums text-slate-700">
                  {rollup.declinedCount} line(s)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Payout Method</span>
                <span className="font-semibold text-slate-900">
                  {PAYOUT_LABELS[activeSession.payout_type]}
                </span>
              </div>
              {activeSession.payout_type === 'split' && (
                <div className="flex justify-between tabular-nums text-slate-700">
                  <span>Split Breakdown</span>
                  <span>
                    {formatMoney(splitCashValue, currency)} Cash +{' '}
                    {formatMoney(splitCreditValue, currency)} Store Credit
                  </span>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-slate-900">
                <span>Final Payout Total</span>
                <span className="tabular-nums text-emerald-700">
                  {formatMoney(rollup.finalPayoutAmount, currency)}
                </span>
              </div>
            </div>

            <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:-mx-6 sm:px-6 print:static print:mx-0 print:border-0 print:px-0 print:pb-0">
              <button
                type="button"
                onClick={handleExportReceiptCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Print Receipt</span>
              </button>
              <button
                type="button"
                onClick={() => setShowReceiptModal(false)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Complete Intake Confirmation Modal (Shift + Enter or Footer Button) */}
      {showConfirmIntakeModal && activeSession && !isLocked && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-intake-title"
          data-text-entry-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 animate-modal-in">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="confirm-intake-title" className="text-base font-semibold text-slate-900">
                  Complete Intake &amp; Add to Inventory
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Review this trade-in summary before locking the quote and adding accepted cards to stock.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowConfirmIntakeModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close intake confirmation modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">Quote Reference</span>
                <span className="tabular-nums font-semibold text-slate-900">
                  {activeSession.reference_code}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">Customer</span>
                <span className="font-medium text-slate-900">
                  {activeSession.customer_name || 'Walk-In Customer'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">Accepted Cards</span>
                <span className="tabular-nums font-semibold text-emerald-700">
                  {rollup.acceptedCount} line(s) · {rollup.acceptedUnitCount} copy(s)
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">Storage Destination</span>
                <span className="font-medium text-slate-900">
                  {locationMode === 'unassigned'
                    ? 'Leave Unassigned'
                    : locationMode === 'auto_slot'
                      ? 'Auto-Assign Cabinet Slot'
                      : workspace.storageLocations.find((l) => l.id === targetLocationId)?.name ??
                        'Chosen Binder / Box'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-2">
                <span className="font-semibold text-slate-900">
                  Final Payout ({PAYOUT_LABELS[activeSession.payout_type]})
                </span>
                <span className="tabular-nums text-base font-bold text-emerald-700">
                  {formatMoney(rollup.finalPayoutAmount, currency)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowConfirmIntakeModal(false)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Cancel (Esc)
              </button>
              <button
                type="button"
                disabled={committing || rollup.acceptedCount === 0}
                onClick={() => {
                  setShowConfirmIntakeModal(false);
                  void handleCommitClick();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{committing ? 'Adding to Inventory...' : 'Confirm & Add to Inventory'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDiscardOpen && activeSession && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="discard-buylist-draft-title"
          onClick={() => !discardingDraft && setConfirmDiscardOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="discard-buylist-draft-title"
                  className="text-sm font-semibold text-slate-900"
                >
                  Discard Draft Quote {activeSession.reference_code}?
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {activeItems.length > 0
                    ? `This will permanently remove ${activeSession.reference_code} and its ${activeItems.length} line item(s).`
                    : `This will remove the empty draft quote ${activeSession.reference_code}.`}
                </p>
              </div>
              <button
                type="button"
                disabled={discardingDraft}
                onClick={() => setConfirmDiscardOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={discardingDraft}
                onClick={() => setConfirmDiscardOpen(false)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Keep Draft
              </button>
              <button
                type="button"
                disabled={discardingDraft}
                onClick={() => void handleDiscardDraft()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{discardingDraft ? 'Discarding...' : 'Discard Draft'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <ShortcutSheetModal
        open={shortcutSheetOpen}
        screen="buylist"
        onClose={() => setShortcutSheetOpen(false)}
      />
    </div>
  );
}
