import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  History,
  ImageOff,
  Keyboard,
  LayoutGrid,
  Loader2,
  Lock,
  MonitorUp,
  Pencil,
  Plus,
  QrCode,
  RotateCcw,
  ScanLine,
  Smartphone,
  Table2,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import {
  formatChaosCode,
  getStreamBoxLabel,
  resolveChaosStreamForCard,
} from '@/src/lib/locations/chaosAllocator';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {createPortal} from 'react-dom';
import {handleToastAwareTab} from '@/src/components/ui/toastFocus';
import {ScanQuotaBanner} from '@/src/components/billing/ScanQuotaBanner';
import {DesktopPairingModal} from '@/src/components/scanning/DesktopPairingModal';
import {ShortcutSheetModal} from '@/src/components/ShortcutSheetModal';
import {
  CardImageLightboxModal,
  CardThumbnailCell,
  MarketPriceCell,
  type LightboxImageTarget,
} from '@/src/components/ui/CardTableCells';
import {CommitNumberInput} from '@/src/components/ui/CommitNumberInput';
import {
  BULK_FIELD_LABELS,
  BulkEditBar,
  formatBulkValuePreview,
  InlineBulkApplyFooter,
  type BulkEditApplyPayload,
} from '@/src/components/ui/BulkEditControls';
import {
  DataTable,
  type DataTableColumn,
  type DataTableFilterDef,
  type TableDensity,
} from '@/src/components/ui/DataTable';
import {PortalSelect, type PortalSelectOption} from '@/src/components/ui/PortalSelect';
import {InlineSavedCheck, useToast} from '@/src/components/ui/ToastProvider';
import {SingleCardReviewView} from '@/src/components/views/SingleCardReviewView';
import {SorterBridgePanel} from '@/src/components/views/SorterBridgePanel';
import {DesktopUsbCameraPanel} from '@/src/components/scanning/DesktopUsbCameraPanel';
import {FEATURES} from '@/src/config/features';
import {
  isTypingTarget,
  stepRowIndex,
  useHotkeysEnabled,
  useRowFlash,
} from '@/src/hooks/useHotkeys';
import {assignNextChaosSlot} from '@/src/lib/locations/chaosInventory';
import {formatFinishLabel, formatImageQualityLabel} from '@/src/lib/merchantLabels';
import {CompactCardThumb} from '@/src/components/ui/CompactInventoryCard';
import {
  getBillingUsageSummary,
  resolveWorkspaceBillingRecord,
} from '@/src/lib/billing/plans';
import {type MobilePairingSessionRecord} from '@/src/lib/scanning/pairing';
import {convertAmount, formatMoney, getOrgCurrencyContext} from '@/src/lib/currency';
import type {
  CandidatePrinting,
  GeminiCardScanResult,
  ScanApiResponse,
  ScanEscalationReason,
  ScanMeta,
} from '@/src/lib/scanning/classification';
import {
  prepareClientCardImage,
  safePrepareScanImages,
  type CroppedImagePayload,
  type CropRegionKey,
} from '@/src/lib/scanning/cropRegions';
import {
  FINISH_LABELS,
  NORMALIZED_FINISH_OPTIONS,
  type NormalizedFinish,
} from '@/src/lib/scanning/foil-detection';
import {
  CARD_LANGUAGE_OPTIONS,
  isLanguageUncertain,
  normalizeLanguage,
} from '@/src/lib/scanning/language';
import {
  recordScanCorrection,
  type ScanPredictionSnapshot,
} from '@/src/lib/scanning/scanCorrections';
import {
  deriveRowPhaseFromScanItem,
  isRowPhasePending,
  runConcurrentQueue,
  type ScanRowPhase,
} from '@/src/lib/scanning/progressiveQueue';
import {
  formatRarityDisplayLabel,
  sanitizeRarityValue,
} from '@/src/lib/scanning/decode-card-identifiers';
import {getCardSetIcon} from '@/src/lib/scanning/setIcons';
import {
  autoResolveUniqueCandidateByCollectorNumber,
  buildConfirmPrintingDiagnostic,
  formatConfirmPrintingOption,
  resolveReadableSetInfo,
} from '@/src/lib/scanning/printingDisplay';
import {
  findYugiohSetByCode,
  formatYugiohRarityEditionPill,
  isYugiohGame,
} from '@/src/lib/scanning/yugiohReferences';
import {
  findDbsSetByCode,
  formatDbsRarityPill,
  isDbsGame,
} from '@/src/lib/scanning/dbsReferences';
import {findLorcanaSet} from '@/src/lib/scanning/lorcanaReferences';
import {
  findOnePieceSetByCode,
  formatOnePieceRarityPill,
  isOnePieceGame,
} from '@/src/lib/scanning/onepieceReferences';
import {
  findDigimonSetByCode,
  formatDigimonRarityAltArtPill,
  isDigimonGame,
} from '@/src/lib/scanning/digimonReferences';
import {
  findFabSetByCode,
  formatFabTraitPill,
  isFabGame,
} from '@/src/lib/scanning/fabReferences';
import {
  findNarutoSetByCode,
  formatNarutoRarityFoilPill,
  isNarutoGame,
} from '@/src/lib/scanning/narutoReferences';
import {
  MANUAL_REVIEW_CHUTE_CODE,
  resolveBinChuteCode,
  type SorterScanHardwareResponse,
} from '@/src/lib/sorter/bridge';
import {
  getRuntimeMode,
  getSupabaseAuthHeaders,
  getSupabaseClient,
  uploadCardPhotoToStorage,
} from '@/src/lib/supabaseClient';
import {
  formatDefaultSessionName,
  formatSessionDisplayName,
  getClosedSessions,
  partitionOpenSessions,
  type PartitionedSessionEntry,
} from '@/src/lib/scanning/sessions';
import type {
  InventoryItem,
  ScanItem,
  ScanSession,
  ScanSessionCloseReason,
  SorterDevice,
  TenantWorkspace,
} from '@/src/types/domain';

export interface ScanQueueItem {
  id: string;
  scanItemId?: string;
  sessionId?: string;
  fileName: string;
  selected: boolean;
  cropsSent: CropRegionKey[];
  cropPreviews: CroppedImagePayload[];
  result: GeminiCardScanResult;
  scanMeta?: ScanMeta;
  destinationLocationId?: string | null;
  costBasis?: number | null;
  listPrice?: number | null;
  aiPrediction?: ScanPredictionSnapshot;
  sorterBinCode?: string;
  sorterBinName?: string;
  rowPhase?: ScanRowPhase;
  rowError?: string | null;
  qualityWarning?: string | null;
  sourceFile?: File;
  idempotencyKey?: string;
  imageContentHash?: string;
  duplicateImageWarning?: boolean;
}

const ESCALATION_REASON_LABELS: Record<ScanEscalationReason, string> = {
  low_confidence: 'Low confidence',
  poor_image_quality: 'Glare or blur',
  crossover_or_unknown_game: 'Special frame / game check',
  catalog_mismatch: 'Catalog check',
  set_number_name_mismatch: 'Set/number/name mismatch',
  ambiguous_reprint: 'Ambiguous reprint',
  missing_set_or_number: 'Missing set or number',
  finish_ambiguous: 'Foil / finish check',
  language_uncertain: 'Language check',
};

const EDITABLE_COLS = [
  'name',
  'game',
  'set',
  'card_number',
  'rarity',
  'finish',
  'language',
  'year',
] as const;
type EditableColId = (typeof EDITABLE_COLS)[number];

const KNOWN_RAW_SET_NAMES: Record<string, string> = {
  BASE5: 'Team Rocket',
  GYM2: 'Gym Challenge',
};

function normalizeSetDisplayName(
  setName: string | null | undefined,
  setCode: string | null | undefined,
): string {
  const cleanCode = (setCode ?? '').trim().toUpperCase();
  const cleanName = (setName ?? '').trim();
  if (cleanCode && KNOWN_RAW_SET_NAMES[cleanCode]) {
    if (!cleanName || cleanName.toUpperCase() === cleanCode || /^unknown set$/i.test(cleanName)) {
      return KNOWN_RAW_SET_NAMES[cleanCode];
    }
  }
  if (cleanName && !/^unknown set$/i.test(cleanName)) {
    return KNOWN_RAW_SET_NAMES[cleanName.toUpperCase()] ?? cleanName;
  }
  return cleanCode || 'Set Pending';
}

const DEFAULT_RARITIES = [
  'Common',
  'Uncommon',
  'Rare',
  'Holo Rare',
  'Ultra Rare',
  'Secret Rare',
  'SIR',
  'Mythic',
  'Alt Art',
  'Enchanted',
  'Promo',
];

interface FinishPickerProps {
  value: NormalizedFinish;
  allowedFinishes: NormalizedFinish[];
  autoLocked: boolean;
  needsFinishReview: boolean;
  onSelect: (finish: NormalizedFinish) => void;
  usePortal?: boolean;
  borderless?: boolean;
  openSignal?: number;
}

export function FinishPicker({
  value,
  allowedFinishes,
  autoLocked,
  needsFinishReview,
  onSelect,
  usePortal = false,
  borderless = false,
  openSignal,
}: FinishPickerProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({top: 0, left: 0, width: 192, placeAbove: false});
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (openSignal && openSignal > 0) {
      setOpen(true);
    }
  }, [openSignal]);

  useEffect(() => {
    if (!open || !usePortal || !triggerRef.current) {
      return;
    }
    const update = () => {
      if (!triggerRef.current) {
        return;
      }
      const rect = triggerRef.current.getBoundingClientRect();
      const placeAbove = window.innerHeight - rect.bottom < 220 && rect.top > 220;
      setCoords({
        top: placeAbove ? rect.top - 6 : rect.bottom + 6,
        left: Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - 208)),
        width: Math.max(rect.width, 192),
        placeAbove,
      });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [open, usePortal]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleDocClick);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleDocClick);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const menuContent = (
    <div
      ref={menuRef}
      role="listbox"
      aria-label="Select card finish"
      style={
        usePortal
          ? {
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              minWidth: coords.width,
              transform: coords.placeAbove ? 'translateY(-100%)' : undefined,
            }
          : undefined
      }
      className={`${
        usePortal ? 'z-50' : 'absolute left-0 z-30 mt-1 w-48'
      } animate-modal-in max-h-64 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl`}
    >
      {NORMALIZED_FINISH_OPTIONS.map((option) => {
        const isAllowed = allowedFinishes.includes(option);
        const isCurrent = value === option;
        return (
          <button
            key={option}
            type="button"
            role="option"
            aria-selected={isCurrent}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(option);
              setOpen(false);
            }}
            className={`w-full flex min-h-[34px] items-center justify-between rounded-xl px-2.5 py-1.5 text-xs text-left hover:bg-slate-50 ${
              isCurrent
                ? 'font-semibold text-emerald-800 bg-emerald-50/70'
                : 'text-slate-700'
            } ${!isAllowed && option !== 'unknown' ? 'opacity-60' : ''}`}
          >
            <span className="flex items-center gap-2">
              {option === 'unknown' && (
                <span className="h-2 w-2 rounded-full bg-amber-500 shrink-0" />
              )}
              <span>{FINISH_LABELS[option]}</span>
            </span>
            {isCurrent && <Check className="h-3.5 w-3.5 text-emerald-600" />}
          </button>
        );
      })}
    </div>
  );

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={`group/finish w-full flex items-center justify-between gap-2 rounded-xl px-2 py-1 text-xs font-medium text-left motion-safe:transition-colors ${
          needsFinishReview || value === 'unknown'
            ? 'border border-amber-300 bg-amber-50 text-amber-900'
            : borderless
              ? 'border border-transparent bg-transparent text-slate-800 hover:border-slate-200 hover:bg-slate-100/70 focus:border-emerald-600 focus:bg-white'
              : 'border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900 hover:border-slate-300'
        }`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          {(needsFinishReview || value === 'unknown') && (
            <span className="h-2 w-2 rounded-full bg-amber-500 shrink-0" />
          )}
          <span>{FINISH_LABELS[value]}</span>
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {autoLocked && <Lock className="h-3 w-3 text-slate-400" />}
          <ChevronDown
            className={`h-3.5 w-3.5 motion-safe:transition-all motion-safe:duration-150 ${
              borderless && !needsFinishReview && value !== 'unknown'
                ? 'text-slate-300 opacity-0 group-hover/finish:opacity-100'
                : 'text-slate-400'
            } ${open ? 'rotate-180 !opacity-100' : ''}`}
          />
        </span>
      </button>

      {needsFinishReview && !usePortal && (
        <div className="mt-1 text-[11px] font-semibold text-amber-700">Needs review</div>
      )}

      {open &&
        (usePortal && typeof document !== 'undefined'
          ? createPortal(menuContent, document.body)
          : menuContent)}
    </div>
  );
}

function scanItemToQueueItem(item: ScanItem): ScanQueueItem {
  const raw = (item.raw_ai_payload ?? {}) as Record<string, unknown>;
  const finishRaw =
    typeof raw.finish === 'string' &&
    NORMALIZED_FINISH_OPTIONS.includes(raw.finish as NormalizedFinish)
      ? (raw.finish as NormalizedFinish)
      : 'normal';
  const allowedRaw = Array.isArray(raw.allowedFinishes)
    ? (raw.allowedFinishes.filter((f): f is NormalizedFinish =>
        NORMALIZED_FINISH_OPTIONS.includes(f as NormalizedFinish),
      ) as NormalizedFinish[])
    : (['normal', 'holo', 'reverse_holo'] as NormalizedFinish[]);
  const confVal = Number(item.confidence ?? 0);
  const confUnit = confVal > 1 ? confVal / 100 : confVal;
  const rawImageUrl = typeof item.image_url === 'string' ? item.image_url.trim() : '';
  const imageUrl = rawImageUrl && !/^data:/i.test(rawImageUrl) ? rawImageUrl : null;
  const needsFinishRev = item.status === 'manual_review' || finishRaw === 'unknown';
  const langNorm = normalizeLanguage(typeof raw.language === 'string' ? raw.language : 'EN');
  const langConf = typeof raw.languageConfidence === 'number' ? raw.languageConfidence : undefined;
  const needsRev =
    needsFinishRev ||
    isLanguageUncertain(langNorm, langConf) ||
    raw.sorter_bin_code === MANUAL_REVIEW_CHUTE_CODE ||
    confUnit < 0.75;
  const rowPhase = deriveRowPhaseFromScanItem(item, needsRev);

  return {
    id: item.id,
    scanItemId: item.id,
    sessionId: item.session_id,
    fileName: `${item.title}.jpg`,
    selected: false,
    cropsSent: ['full'],
    cropPreviews: imageUrl
      ? [
          {
            region: 'full',
            label: 'Card Photo',
            mimeType: 'image/jpeg',
            base64Data: '',
            dataUrl: imageUrl,
            width: 300,
            height: 420,
            byteLength: 0,
          },
        ]
      : [],
    destinationLocationId:
      typeof raw.destinationLocationId === 'string' ? raw.destinationLocationId : null,
    costBasis: typeof raw.costBasis === 'number' ? raw.costBasis : null,
    listPrice: typeof raw.listPrice === 'number' ? raw.listPrice : null,
    aiPrediction:
      raw.ai_prediction && typeof raw.ai_prediction === 'object'
        ? (raw.ai_prediction as ScanPredictionSnapshot)
        : {
            name: item.title,
            set_name: item.set_name || null,
            set_code: typeof raw.setCode === 'string' ? raw.setCode : null,
            collector_number: item.card_number || null,
            rarity: sanitizeRarityValue(typeof raw.rarity === 'string' ? raw.rarity : null),
            finish: finishRaw,
            language: normalizeLanguage(typeof raw.language === 'string' ? raw.language : 'EN'),
            release_year: typeof raw.year === 'number' ? raw.year : null,
          },
    sorterBinCode: typeof raw.sorter_bin_code === 'string' ? raw.sorter_bin_code : undefined,
    sorterBinName: typeof raw.sorter_bin_name === 'string' ? raw.sorter_bin_name : undefined,
    rowPhase,
    rowError: item.status === 'failed' ? item.diagnostic_reason || 'Scan failed' : null,
    result: (() => {
      const rawSetCode =
        typeof raw.setCode === 'string'
          ? raw.setCode.trim().toUpperCase().replace(/^([A-Z0-9]{2,5})EN$/, '$1')
          : null;
      const rawCands = Array.isArray(raw.suggested_matches)
        ? (raw.suggested_matches as CandidatePrinting[])
        : Array.isArray(raw.candidatePrintings)
          ? (raw.candidatePrintings as CandidatePrinting[])
          : undefined;
      const autoReeval =
        rawCands && rawCands.length > 0
          ? autoResolveUniqueCandidateByCollectorNumber({
              game: item.category,
              candidates: rawCands,
              collectorNumber: item.card_number || null,
              setCode: rawSetCode,
              setName: item.set_name || null,
              cardName: item.title,
              year: typeof raw.year === 'number' ? raw.year : null,
            })
          : null;
      const reevalSet = resolveReadableSetInfo({
        game: item.category,
        setCode: autoReeval?.resolved?.setCode ?? rawSetCode,
        setName: autoReeval?.resolved?.setName ?? (item.set_name || null),
        collectorNumber: autoReeval?.resolved?.collectorNumber ?? (item.card_number || null),
        year: autoReeval?.resolved?.year ?? (typeof raw.year === 'number' ? raw.year : null),
      });
      return {
        game: item.category,
        cardName: autoReeval?.resolved?.cardName || item.title,
        setName: reevalSet.isResolved ? reevalSet.setName : item.set_name || null,
        setCode: reevalSet.setCode ?? rawSetCode,
        collectorNumber: autoReeval?.resolved?.collectorNumber || item.card_number || null,
        cardNumberNumerator:
          typeof raw.card_number_numerator === 'string'
            ? raw.card_number_numerator
            : item.card_number?.split('/')[0] || null,
        cardNumberDenominator:
          typeof raw.card_number_denominator === 'string'
            ? raw.card_number_denominator
            : item.card_number?.includes('/')
              ? item.card_number.split('/')[1] || null
              : null,
        catalogVerified: Boolean(raw.catalog_verified) || Boolean(autoReeval?.resolved),
        verificationMethod: autoReeval?.resolved
          ? ('exact_match' as const)
          : raw.verification_method === 'exact_match' ||
              raw.verification_method === 'visual_choice' ||
              raw.verification_method === 'needs_review'
            ? raw.verification_method
            : undefined,
        officialImageUrl:
          typeof raw.official_image_url === 'string' ? raw.official_image_url : null,
        rarity:
          autoReeval?.resolved?.rarity ??
          sanitizeRarityValue(typeof raw.rarity === 'string' ? raw.rarity : null),
        year: autoReeval?.resolved?.year ?? (typeof raw.year === 'number' ? raw.year : null),
        language: normalizeLanguage(typeof raw.language === 'string' ? raw.language : 'EN'),
        languageConfidence:
          typeof raw.languageConfidence === 'number' ? raw.languageConfidence : undefined,
        finish: finishRaw,
        allowedFinishes: allowedRaw,
        autoLocked: false,
        needsFinishReview: item.status === 'manual_review' || finishRaw === 'unknown',
        conditionEstimate: item.condition || 'NM',
        marketPrice:
          item.estimated_price > 0
            ? item.estimated_price
            : autoReeval?.resolved?.marketPrice ?? null,
        isEnRefPrice: Boolean(
          (raw.marketQuote as {is_en_ref?: boolean} | undefined)?.is_en_ref,
        ),
        confidence: confUnit,
        imageQuality: 'good' as const,
        identifiersRead: {
          setSymbolDescription: null,
          setCodeLocation: null,
          rarityIndicatorDescription: null,
          copyrightLine: null,
          foilCueDescription: null,
        },
        candidatePrintings: autoReeval?.resolved ? [] : autoReeval?.filteredCandidates ?? rawCands,
        diagnosticReason: autoReeval?.resolved
          ? ''
          : typeof item.diagnostic_reason === 'string' && item.diagnostic_reason
            ? item.diagnostic_reason
            : typeof raw.diagnosticReason === 'string'
              ? raw.diagnosticReason
              : typeof raw.sorter_reason === 'string'
                ? raw.sorter_reason
                : 'Saved in scan session.',
      };
    })(),
  };
}

interface ScanningViewProps {
  workspace: TenantWorkspace;
  categories: string[];
  initialSessionId?: string | null;
  initialNeedsReviewFilter?: boolean;
  onSessionIdChange?: (sessionId: string | null) => void;
  onCreateSession?: (payload: {
    name: string;
    method: 'computer' | 'mobile';
  }) => Promise<ScanSession>;
  onUpdateSession?: (session: ScanSession) => Promise<void>;
  onDeleteSession?: (sessionId: string) => Promise<void>;
  onCloseSession?: (sessionId: string, reason: ScanSessionCloseReason) => Promise<void>;
  onReopenSession?: (sessionId: string) => Promise<void>;
  onViewHistory?: () => void;
  onViewInventory?: () => void;
  onCreateLocation?: (payload: {
    name: string;
    prefix: string;
    zone: string;
    maxCapacity: number;
    nextPrefix: string | null;
    pickSequence?: number;
    slotCapacity?: number | null;
  }) => Promise<string | undefined>;
  onSaveScanItems?: (items: ScanItem[]) => Promise<void>;
  onDeleteScanItem?: (scanItemId: string) => Promise<void>;
  onCommitScanQueue: (items: ScanQueueItem[]) => Promise<void>;
  onCreateSorterDevice: (device: SorterDevice) => Promise<void>;
  onToggleSorterDevice: (device: SorterDevice) => Promise<void>;
  onDeleteSorterDevice: (deviceId: string) => Promise<void>;
  onStageHardwareScan: (
    item: ScanQueueItem,
    hardware: SorterScanHardwareResponse,
  ) => Promise<void>;
  onOpenPricing?: () => void;
  onBuyScanPack?: () => Promise<void>;
  onOpenBulkListing?: (items: InventoryItem[]) => void;
}

const CLIENT_SCAN_CONCURRENCY = 4;
const SCAN_UPLOAD_TIMEOUT_MS = 35_000;

function useDialogA11y(open: boolean, onClose: () => void) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const dialog = dialogRef.current;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusables = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    const timer = window.setTimeout(() => {
      (focusables()[0] ?? dialog)?.focus({preventScroll: true});
    }, 0);
    const onKeyDown = (e: KeyboardEvent) => {
      const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'));
      if (dialogs[dialogs.length - 1] !== dialog) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
        return;
      }
      handleToastAwareTab(e, dialog, focusables);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      if (!document.querySelector('[role="dialog"][aria-modal="true"]')) {
        document.body.style.overflow = prevOverflow;
      }
      if (trigger?.isConnected) trigger.focus({preventScroll: true});
    };
  }, [open]);
  return dialogRef;
}

export function ScanningView({
  workspace,
  categories,
  initialSessionId = null,
  initialNeedsReviewFilter = false,
  onSessionIdChange,
  onCreateSession,
  onUpdateSession,
  onDeleteSession,
  onCloseSession,
  onReopenSession,
  onViewHistory,
  onViewInventory,
  onCreateLocation,
  onSaveScanItems,
  onDeleteScanItem,
  onCommitScanQueue,
  onCreateSorterDevice,
  onToggleSorterDevice,
  onDeleteSorterDevice,
  onStageHardwareScan,
  onOpenPricing,
  onBuyScanPack,
  onOpenBulkListing,
}: ScanningViewProps) {
  const {pushToast} = useToast();
  const runtimeMode = getRuntimeMode();
  const [hotkeysEnabled] = useHotkeysEnabled();
  const [shortcutSheetOpen, setShortcutSheetOpen] = useState(false);
  const [batchSetupOpen, setBatchSetupOpen] = useState(false);

  // Session Hub vs Active Session state
  const [activeSessionId, setActiveSessionId] = useState<string | null>(initialSessionId);
  const [startingSessionMethod, setStartingSessionMethod] = useState<'computer' | 'mobile' | null>(
    null,
  );
  const [resumeExpanded, setResumeExpanded] = useState(true);
  const [showEmptyDrafts, setShowEmptyDrafts] = useState(false);
  const [confirmClearEmptyDrafts, setConfirmClearEmptyDrafts] = useState(false);
  const [clearingEmptyDrafts, setClearingEmptyDrafts] = useState(false);
  const [failedSessionThumbIds, setFailedSessionThumbIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [renamingHubSessionId, setRenamingHubSessionId] = useState<string | null>(null);
  const [renamingHubSessionValue, setRenamingHubSessionValue] = useState('');
  const [showSorterPanel, setShowSorterPanel] = useState(false);
  const [usbCameraOpen, setUsbCameraOpen] = useState(false);
  const [sessionMethodById, setSessionMethodById] = useState<
    Record<string, 'computer' | 'mobile'>
  >({});
  const [pairingModalOpen, setPairingModalOpen] = useState(false);
  const [pairingSession, setPairingSession] = useState<MobilePairingSessionRecord | null>(null);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [realtimeStatus, setRealtimeStatus] = useState<'live' | 'reconnecting'>('reconnecting');
  const [editingSessionName, setEditingSessionName] = useState('');
  const [closeModalSession, setCloseModalSession] = useState<{
    session: ScanSession;
    unaddedItems: ScanQueueItem[];
    readyItems: ScanQueueItem[];
  } | null>(null);
  const closeDialogRef = useDialogA11y(Boolean(closeModalSession), () => {
    if (!closingBusy) setCloseModalSession(null);
  });
  const [closingBusy, setClosingBusy] = useState(false);

  // Active Session Workspace state
  const [viewMode, setViewMode] = useState<'table' | 'card'>('table');
  const [cardReviewIndex, setCardReviewIndex] = useState(0);
  const [tableDensity, setTableDensity] = useState<TableDensity>('comfortable');
  const [defaultDestinationId, setDefaultDestinationId] = useState<string>(
    workspace.storageLocations[0]?.id ?? '',
  );
  const [quickFilter, setQuickFilter] = useState<
    'all' | 'needs_review' | 'confirm_printing' | 'needs_finish' | 'missing_price' | 'ready'
  >(() => (initialNeedsReviewFilter ? 'needs_review' : 'all'));
  const [lightboxTarget, setLightboxTarget] = useState<LightboxImageTarget | null>(null);
  const [dragOver, setDragOver] = useState(false);

  // Queue + Keyboard cell state
  const [queue, setQueue] = useState<ScanQueueItem[]>([]);
  const [visibleRowIds, setVisibleRowIds] = useState<string[]>([]);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [activeCol, setActiveCol] = useState<EditableColId>('name');
  const [editingCell, setEditingCell] = useState<{rowId: string; col: EditableColId} | null>(
    null,
  );
  const [dropdownOpenSignal, setDropdownOpenSignal] = useState<Record<string, number>>({});
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [savedRowIds, setSavedRowIds] = useState<Record<string, boolean>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitModalOpen, setCommitModalOpen] = useState(false);
  const commitDialogRef = useDialogA11y(commitModalOpen, () => {
    if (!committing) setCommitModalOpen(false);
  });
  const [commitLocationId, setCommitLocationId] = useState('');
  const [hintGame, setHintGame] = useState('');
  const [hintSet, setHintSet] = useState('');
  const [hintLanguage, setHintLanguage] = useState('');
  const [creatingLocationOpen, setCreatingLocationOpen] = useState(false);
  const [newLocName, setNewLocName] = useState('');
  const [newLocPrefix, setNewLocPrefix] = useState('');
  const [newLocZone, setNewLocZone] = useState('Counter');
  const [creatingLocationBusy, setCreatingLocationBusy] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [lastCommittedItemsCount, setLastCommittedItemsCount] = useState(0);
  const latestFilteredQueueRef = useRef<ScanQueueItem[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const {flashedRowId, triggerRowFlash} = useRowFlash(650);
  const currencyCtx = getOrgCurrencyContext(workspace.organization);
  const currency = currencyCtx.baseCurrency;

  useEffect(() => {
    setActiveSessionId(initialSessionId ?? null);
  }, [initialSessionId]);

  const activeSession = useMemo(() => {
    return workspace.scanSessions.find((s) => s.id === activeSessionId) ?? null;
  }, [workspace.scanSessions, activeSessionId]);

  const activeMethod: 'computer' | 'mobile' = useMemo(() => {
    if (!activeSession) {
      return 'computer';
    }
    return (
      sessionMethodById[activeSession.id] ??
      (activeSession.mobile_token_hash ? 'mobile' : 'computer')
    );
  }, [activeSession, sessionMethodById]);

  const openPairingModal = useCallback(
    async (batchId: string) => {
      setPairingModalOpen(true);
      setPairingLoading(true);
      try {
        const authHeaders = await getSupabaseAuthHeaders();
        const resp = await fetch('/api/scans/pair', {
          method: 'POST',
          headers: {'Content-Type': 'application/json', ...authHeaders},
          body: JSON.stringify({
            orgId: workspace.organization.id,
            batchId,
          }),
        });
        const data = (await resp.json()) as {
          session?: MobilePairingSessionRecord;
          error?: string;
        };
        if (!resp.ok || !data.session) {
          throw new Error(data.error || 'Could not create pairing code');
        }
        setPairingSession(data.session);
      } catch (err) {
        pushToast({
          tone: 'error',
          title: 'Pairing unavailable',
          description: err instanceof Error ? err.message : 'Could not create pairing code',
        });
      } finally {
        setPairingLoading(false);
      }
    },
    [workspace.organization.id, pushToast],
  );

  const lastHydratedSessionIdRef = useRef<string | null>(null);

  // Hydrate queue from persisted scanItems whenever activeSession changes
  useEffect(() => {
    if (!activeSession) {
      lastHydratedSessionIdRef.current = null;
      setQueue([]);
      return;
    }
    const isNewSessionOpen = lastHydratedSessionIdRef.current !== activeSession.id;
    lastHydratedSessionIdRef.current = activeSession.id;
    setEditingSessionName(activeSession.name);
    if (isNewSessionOpen && activeMethod === 'mobile') {
      void openPairingModal(activeSession.id);
    }
    const sessionItems = workspace.scanItems
      .filter(
        (s) =>
          (s.session_id === activeSession.id || s.batch_id === activeSession.id) &&
          s.status !== 'committed' &&
          s.status !== 'dismissed',
      )
      .map(scanItemToQueueItem);
    setQueue((prev) => {
      if (isNewSessionOpen || prev.length === 0) {
        return sessionItems;
      }
      const byId = new Map(prev.map((q) => [q.scanItemId ?? q.id, q]));
      let changed = false;
      for (const item of sessionItems) {
        const key = item.scanItemId ?? item.id;
        if (!byId.has(key)) {
          byId.set(key, item);
          changed = true;
        }
      }
      return changed ? Array.from(byId.values()) : prev;
    });
    if (isNewSessionOpen) {
      setCardReviewIndex(0);
    }
  }, [activeSession?.id, workspace.scanItems]); // eslint-disable-line react-hooks/exhaustive-deps

  const openSession = useCallback(
    (sessionId: string, method?: 'computer' | 'mobile') => {
      if (method) {
        setSessionMethodById((prev) => ({...prev, [sessionId]: method}));
      }
      setQuickFilter('all');
      setEditingCell(null);
      setActiveRowId(null);
      setExpandedIds({});
      setActiveSessionId(sessionId);
      setShowSorterPanel(false);
      onSessionIdChange?.(sessionId);
    },
    [onSessionIdChange],
  );

  const exitToHub = useCallback(() => {
    setActiveSessionId(null);
    setEditingCell(null);
    onSessionIdChange?.(null);
  }, [onSessionIdChange]);

  const persistRowToScanItems = useCallback(
    (row: ScanQueueItem) => {
      if (!activeSession || !onSaveScanItems) {
        return;
      }
      const now = new Date().toISOString();
      const resolvedPersistSet = resolveReadableSetInfo({
        game: row.result.game,
        setCode: row.result.setCode,
        setName: row.result.setName,
        collectorNumber: row.result.collectorNumber,
        year: row.result.year,
      });
      const persistSetName = resolvedPersistSet.isResolved
        ? resolvedPersistSet.setName
        : row.result.setName ?? '';
      const persistDiag = buildConfirmPrintingDiagnostic({
        setName: persistSetName,
        setCode: resolvedPersistSet.setCode ?? row.result.setCode,
        collectorNumber: row.result.collectorNumber,
        candidateCount: row.result.candidatePrintings?.length ?? 0,
        verificationMethod: row.result.verificationMethod,
        needsFinishReview: row.result.needsFinishReview,
        finish: row.result.finish,
        existingDiagnosticReason: row.result.diagnosticReason,
        confidence: row.result.confidence,
      });
      const scanItem: ScanItem = {
        id: row.scanItemId ?? row.id,
        org_id: workspace.organization.id,
        session_id: activeSession.id,
        inventory_item_id: null,
        assigned_bin_id: null,
        category: row.result.game,
        title: row.result.cardName,
        set_name: persistSetName,
        card_number: row.result.collectorNumber ?? row.result.printedCardNumber ?? '',
        condition: row.result.conditionEstimate || 'NM',
        confidence: persistDiag.safeConfidence,
        estimated_price: row.result.marketPrice ?? 0,
        status: persistDiag.status,
        diagnostic_reason: persistDiag.diagnosticReason,
        raw_ai_payload: {
          finish: row.result.finish,
          allowedFinishes: row.result.allowedFinishes,
          rarity: row.result.rarity,
          year: row.result.year,
          setCode: row.result.setCode,
          language: row.result.language,
          languageConfidence: row.result.languageConfidence,
          destinationLocationId: row.destinationLocationId ?? null,
          sorter_bin_code: row.sorterBinCode,
          sorter_bin_name: row.sorterBinName,
          sorter_reason: row.result.diagnosticReason,
        },
        image_url:
          (
            row.cropPreviews.find((c) => c.region === 'full') ??
            row.cropPreviews.find((c) => c.region !== 'composite') ??
            row.cropPreviews[0]
          )?.dataUrl ?? null,
        created_at: now,
        updated_at: now,
      };
      void onSaveScanItems([scanItem]);
    },
    [activeSession, onSaveScanItems, workspace.organization.id],
  );

  const flashRowSaved = useCallback(
    (rowId: string, label: string) => {
      triggerRowFlash(rowId);
      setSavedRowIds((prev) => ({...prev, [rowId]: true}));
      pushToast({tone: 'success', title: label});
      window.setTimeout(() => {
        setSavedRowIds((prev) => {
          const next = {...prev};
          delete next[rowId];
          return next;
        });
      }, 1500);
    },
    [pushToast, triggerRowFlash],
  );

  const handleVisibleRowIdsChange = useCallback((ids: string[]) => {
    setVisibleRowIds((prev) => {
      if (prev.length === ids.length && prev.every((id, idx) => id === ids[idx])) {
        return prev;
      }
      return ids;
    });
  }, []);

  useEffect(() => {
    if (visibleRowIds.length === 0) {
      if (activeRowId !== null) {
        setActiveRowId(null);
      }
      return;
    }
    if (!activeRowId || !visibleRowIds.includes(activeRowId)) {
      setActiveRowId(visibleRowIds[0]);
    }
  }, [visibleRowIds, activeRowId]);

  // Subscribe to live scan_items INSERT and UPDATE filtered strictly to activeSessionId (batch_id)
  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!activeSessionId) {
      setRealtimeStatus('reconnecting');
      return;
    }
    if (!supabase) {
      setRealtimeStatus('live');
      return;
    }

    const upsertStaged = (row: Partial<ScanItem> | null) => {
      if (!row?.id) return;
      const rowBatchId = row.batch_id ?? row.session_id;
      if (rowBatchId !== activeSessionId) return;
      const stagedItem = scanItemToQueueItem(row as ScanItem);
      setQueue((prev) => {
        const idx = prev.findIndex(
          (q) =>
            q.id === stagedItem.id ||
            (stagedItem.scanItemId && q.scanItemId === stagedItem.scanItemId),
        );
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = {
            ...next[idx],
            ...stagedItem,
            selected: prev[idx].selected,
          };
          return next;
        }
        return [stagedItem, ...prev];
      });
    };

    const channel = supabase
      .channel(`batch-scan-items-${activeSessionId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'scan_items',
          filter: `batch_id=eq.${activeSessionId}`,
        },
        (payload) => upsertStaged(payload.new as Partial<ScanItem> | null),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'scan_items',
          filter: `batch_id=eq.${activeSessionId}`,
        },
        (payload) => upsertStaged(payload.new as Partial<ScanItem> | null),
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('live');
        } else {
          setRealtimeStatus('reconnecting');
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [activeSessionId]);

  // 2.5-second polling fallback on desktop while a live scan session is active
  useEffect(() => {
    if (!activeSessionId) return;
    let cancelled = false;

    const mergeQueueItems = (incoming: ScanItem[]) => {
      const activeIncoming = incoming.filter(
        (r) => r.status !== 'committed' && r.status !== 'dismissed',
      );
      if (activeIncoming.length === 0 || cancelled) return;
      const mapped = activeIncoming.map((r) => scanItemToQueueItem(r));
      setQueue((prev) => {
        let changed = false;
        const next = [...prev];
        for (const item of mapped) {
          if (!item?.id) continue;
          const idx = next.findIndex((q) => q.id === item.id);
          if (idx >= 0) {
            if (
              next[idx].rowPhase !== item.rowPhase ||
              next[idx].result.cardName !== item.result.cardName ||
              next[idx].result.setName !== item.result.setName ||
              next[idx].result.finish !== item.result.finish ||
              next[idx].result.marketPrice !== item.result.marketPrice ||
              next[idx].result.confidence !== item.result.confidence ||
              next[idx].result.diagnosticReason !== item.result.diagnosticReason ||
              next[idx].cropPreviews[0]?.dataUrl !== item.cropPreviews[0]?.dataUrl
            ) {
              next[idx] = {
                ...next[idx],
                ...item,
                selected: next[idx].selected,
              };
              changed = true;
            }
          } else {
            next.unshift(item);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    };

    const pollDesktop = async () => {
      try {
        const authHeaders = await getSupabaseAuthHeaders();
        const res = await fetch(
          `/api/scans/batch?batchId=${encodeURIComponent(activeSessionId)}`,
          {headers: authHeaders},
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {items?: ScanItem[]};
        if (Array.isArray(data.items)) {
          mergeQueueItems(data.items);
        }
      } catch {
        // Ignore transient polling errors
      }
    };

    void pollDesktop();
    const intervalId = window.setInterval(() => void pollDesktop(), 2500);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [activeSessionId]);

  const handleStartNewSession = async (method: 'computer' | 'mobile') => {
    if (startingSessionMethod) return;
    const defaultName = formatDefaultSessionName(method);

    if (onCreateSession) {
      setStartingSessionMethod(method);
      try {
        const created = await onCreateSession({name: defaultName, method});
        openSession(created.id, method);
        if (method === 'computer') {
          pushToast({
            tone: 'success',
            title: 'Scan session started',
            description: 'Drop card photos or click Upload Photos to begin.',
          });
        }
      } catch (err) {
        console.error('[DeckLedger:ScanningView] Failed to start scan session:', err);
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to create scan session. Please check your connection and try again.';
        pushToast({
          tone: 'error',
          title: 'Could not start scan session',
          description: message,
        });
      } finally {
        setStartingSessionMethod(null);
      }
      return;
    }

    const fallbackId = crypto.randomUUID();
    openSession(fallbackId, method);
  };

  const handleStageFromBridge = async (
    item: ScanQueueItem,
    hardware: SorterScanHardwareResponse,
  ) => {
    setQueue((prev) => {
      if (
        prev.some((q) => q.id === item.id || (item.scanItemId && q.scanItemId === item.scanItemId))
      ) {
        return prev;
      }
      return [item, ...prev];
    });
    await onStageHardwareScan(item, hardware);
    pushToast({
      tone: hardware.needsReview ? 'warning' : 'success',
      title: `Sorted to ${hardware.binCode} (${hardware.binName})`,
      description: `${item.result.cardName} staged in the review queue.`,
    });
  };

  const processSingleFile = async (
    file: File,
    opts?: {
      rowId?: string;
      idempotencyKey?: string;
      onPhaseChange?: (phase: ScanRowPhase) => void;
    },
  ): Promise<ScanQueueItem> => {
    opts?.onPhaseChange?.('scanning');
    if (!opts?.onPhaseChange) {
      setStatusMessage(`Preparing card scan… (${file.name})`);
    }
    const prepStartMs = performance.now();
    const clientPrepped = await prepareClientCardImage(file);
    const prepared = await safePrepareScanImages(clientPrepped.blob);
    const imagePrepMs = Math.round(performance.now() - prepStartMs);
    const {fullFrontPreview, compositePreview, bottomStripPreview, includedRegions} = prepared;

    const id = opts?.rowId ?? crypto.randomUUID();
    const idempotencyKey = opts?.idempotencyKey ?? id;
    const activeBatchHints =
      hintGame || hintSet.trim() || hintLanguage
        ? {
            ...(hintGame ? {game: hintGame} : {}),
            ...(hintSet.trim() ? {set: hintSet.trim()} : {}),
            ...(hintLanguage ? {language: hintLanguage} : {}),
          }
        : undefined;

    const fullImageCrop = fullFrontPreview ?? compositePreview;
    const sendDualWithBottomStrip = Boolean(bottomStripPreview?.base64Data);
    const requestBody = JSON.stringify({
      orgId: workspace.organization.id,
      sessionId: activeSession?.id ?? null,
      clientScanId: id,
      planTier: workspace.organization.plan_tier,
      cropMs: imagePrepMs,
      ...(activeBatchHints ? {batchHints: activeBatchHints} : {}),
      mode: sendDualWithBottomStrip
        ? 'full_corners'
        : compositePreview.region === 'composite'
          ? 'composite'
          : 'full_only',
      ...(sendDualWithBottomStrip && bottomStripPreview
        ? {
            crops: [fullImageCrop, bottomStripPreview],
          }
        : compositePreview.region === 'composite'
          ? {
              composite: {
                mimeType: compositePreview.mimeType,
                base64Data: compositePreview.base64Data,
                includedRegions,
              },
            }
          : {
              crops: [fullImageCrop],
            }),
    });

    const authHeaders = await getSupabaseAuthHeaders();
    const apiStartMs = performance.now();

    const executeFetch = async (): Promise<
      ScanApiResponse & {
        error?: string;
        duplicate?: boolean;
        timings?: Record<string, number>;
      }
    > => {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(
        () => controller.abort(new Error('Card scan timed out after 35 seconds. Please try again.')),
        SCAN_UPLOAD_TIMEOUT_MS,
      );
      try {
        const res = await fetch('/api/scan', {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': `${activeSession?.id ?? 'default'}:${idempotencyKey}`,
            ...authHeaders,
          },
          body: requestBody,
        });
        const parsed = (await res.json()) as ScanApiResponse & {
          error?: string;
          duplicate?: boolean;
          timings?: Record<string, number>;
        };
        if (!res.ok) {
          const err = new Error(parsed.error || `Scan failed with status ${res.status}`) as Error & {
            status?: number;
          };
          err.status = res.status;
          throw err;
        }
        return parsed;
      } catch (fetchErr) {
        if (fetchErr instanceof Error && fetchErr.name === 'AbortError') {
          const err = new Error('Card scan timed out after 35 seconds. Please try again.') as Error & {
            status?: number;
          };
          err.status = 504;
          throw err;
        }
        throw fetchErr;
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    if (!opts?.onPhaseChange) {
      setStatusMessage(`Identifying card details… (${file.name})`);
    }
    let data: ScanApiResponse & {
      error?: string;
      duplicate?: boolean;
      timings?: Record<string, number>;
    };
    try {
      data = await executeFetch();
    } catch (firstErr) {
      const status = (firstErr as Error & {status?: number})?.status;
      const isTransient = status === 429 || status === 504;
      if (!isTransient) throw firstErr;
      opts?.onPhaseChange?.('retrying');
      if (!opts?.onPhaseChange) {
        setStatusMessage(`Retrying… (${file.name})`);
      }
      await new Promise((r) => window.setTimeout(r, 800));
      opts?.onPhaseChange?.('scanning');
      data = await executeFetch();
    }

    const apiRoundTripMs = Math.round(performance.now() - apiStartMs);
    console.info('[DeckLedger:ClientScanTiming]', {
      fileName: file.name,
      imagePrepMs,
      apiRoundTripMs,
      serverTimings: data.timings ?? null,
    });

    if (data.duplicate) {
      pushToast({
        tone: 'info',
        title: 'Duplicate photo skipped — already in this session.',
      });
    }

    const scanMeta = data.scanMeta ?? data.result.scanMeta;
    const cropPreviews =
      fullFrontPreview && fullFrontPreview !== compositePreview
        ? [fullFrontPreview, compositePreview]
        : [compositePreview];

    const aiPrediction: ScanPredictionSnapshot = {
      name: data.result.cardName,
      set_name: data.result.setName ?? null,
      set_code: data.result.setCode ?? null,
      collector_number: data.result.collectorNumber ?? null,
      rarity: data.result.rarity ?? null,
      finish: data.result.finish,
      language: data.result.language,
      release_year: data.result.year ?? null,
    };
    return {
      id,
      scanItemId: id,
      sessionId: activeSession?.id,
      fileName: file.name,
      selected: false,
      cropsSent: data.cropsSent,
      cropPreviews,
      result: data.result,
      scanMeta,
      aiPrediction,
      qualityWarning: clientPrepped.qualityWarning,
      destinationLocationId: defaultDestinationId || null,
      idempotencyKey,
    };
  };

  const computeFileSha256 = async (file: File): Promise<string | undefined> => {
    if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
    try {
      const buf = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      return undefined;
    }
  };

  const buildPlaceholderRow = (
    file: File,
    opts?: {imageContentHash?: string; duplicateImageWarning?: boolean},
  ): {row: ScanQueueItem; objectUrl: string} => {
    const id = crypto.randomUUID();
    const idempotencyKey = crypto.randomUUID();
    const objectUrl = URL.createObjectURL(file);
    const baseTitle = file.name.replace(/\.[^.]+$/, '') || 'Card photo';
    const row: ScanQueueItem = {
      id,
      scanItemId: id,
      idempotencyKey,
      imageContentHash: opts?.imageContentHash,
      duplicateImageWarning: opts?.duplicateImageWarning,
      sessionId: activeSession?.id,
      fileName: file.name,
      selected: false,
      cropsSent: ['full'],
      cropPreviews: [
        {
          region: 'full',
          label: 'Card Photo',
          mimeType:
            file.type === 'image/png' || file.type === 'image/webp'
              ? file.type
              : 'image/jpeg',
          base64Data: '',
          dataUrl: objectUrl,
          width: 300,
          height: 420,
          byteLength: file.size,
        },
      ],
      rowPhase: 'queued',
      rowError: null,
      sourceFile: file,
      destinationLocationId: defaultDestinationId || null,
      result: {
        game: 'Pokémon',
        cardName: baseTitle,
        setName: null,
        setCode: null,
        collectorNumber: null,
        rarity: null,
        finish: 'normal',
        allowedFinishes: ['normal', 'holo', 'reverse_holo'],
        autoLocked: false,
        needsFinishReview: false,
        language: 'EN',
        year: null,
        conditionEstimate: 'Near Mint',
        imageQuality: 'good',
        confidence: 0,
        marketPrice: null,
        identifiersRead: {
          setSymbolDescription: null,
          setCodeLocation: null,
          rarityIndicatorDescription: null,
          copyrightLine: null,
          foilCueDescription: null,
        },
        diagnosticReason: '',
      },
    };
    return {row, objectUrl};
  };

  const persistSingleScannedRow = async (row: ScanQueueItem) => {
    if (!activeSession || !onSaveScanItems) return;
    const now = new Date().toISOString();
    const resolvedPersistSet = resolveReadableSetInfo({
      game: row.result.game,
      setCode: row.result.setCode,
      setName: row.result.setName,
      collectorNumber: row.result.collectorNumber,
      year: row.result.year,
    });
    const persistSetName = resolvedPersistSet.isResolved
      ? resolvedPersistSet.setName
      : row.result.setName ?? '';
    const persistDiag = buildConfirmPrintingDiagnostic({
      setName: persistSetName,
      setCode: resolvedPersistSet.setCode ?? row.result.setCode,
      collectorNumber: row.result.collectorNumber,
      candidateCount: row.result.candidatePrintings?.length ?? 0,
      verificationMethod: row.result.verificationMethod,
      needsFinishReview: row.result.needsFinishReview,
      finish: row.result.finish,
      existingDiagnosticReason: row.result.diagnosticReason,
      confidence: row.result.confidence,
    });
    const scanItemId = row.scanItemId ?? row.id;
    const localPreviewDataUrl =
      (
        row.cropPreviews.find((c) => c.region === 'full') ??
        row.cropPreviews.find((c) => c.region !== 'composite') ??
        row.cropPreviews[0]
      )?.dataUrl ?? null;

    let persistedImageUrl: string | null = localPreviewDataUrl;
    if (getRuntimeMode() === 'supabase') {
      persistedImageUrl = null;
      if (localPreviewDataUrl && localPreviewDataUrl.startsWith('data:')) {
        try {
          const commaIdx = localPreviewDataUrl.indexOf(',');
          const header = commaIdx > -1 ? localPreviewDataUrl.slice(5, commaIdx) : 'image/webp;base64';
          const mimeType = header.split(';')[0] || 'image/webp';
          const base64 = commaIdx > -1 ? localPreviewDataUrl.slice(commaIdx + 1) : '';
          if (base64) {
            const binaryStr = atob(base64);
            const bytes = new Uint8Array(binaryStr.length);
            for (let i = 0; i < binaryStr.length; i += 1) {
              bytes[i] = binaryStr.charCodeAt(i);
            }
            const blob = new Blob([bytes], {type: mimeType});
            const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : 'webp';
            const uploaded = await uploadCardPhotoToStorage({
              orgId: workspace.organization.id,
              itemId: scanItemId,
              file: blob,
              extension: ext,
              contentType: mimeType,
            });
            persistedImageUrl = uploaded?.signedUrl ?? uploaded?.path ?? null;
          }
        } catch (uploadErr) {
          console.warn(
            '[DeckLedger:ScanStorage] Failed to upload card photo to Storage; saving with image_url: null',
            uploadErr,
          );
          persistedImageUrl = null;
        }
      } else if (localPreviewDataUrl && !localPreviewDataUrl.startsWith('data:')) {
        persistedImageUrl = localPreviewDataUrl;
      }
    }

    const scanItem: ScanItem = {
      id: scanItemId,
      org_id: workspace.organization.id,
      session_id: activeSession.id,
      batch_id: activeSession.id,
      event_fingerprint: `${activeSession.id}:${row.idempotencyKey ?? scanItemId}`,
      inventory_item_id: null,
      assigned_bin_id: null,
      category: row.result.game,
      title: row.result.cardName,
      set_name: persistSetName,
      card_number: row.result.collectorNumber ?? row.result.printedCardNumber ?? '',
      condition: row.result.conditionEstimate || 'NM',
      confidence: persistDiag.safeConfidence,
      estimated_price: row.result.marketPrice ?? 0,
      status: persistDiag.status,
      diagnostic_reason: persistDiag.diagnosticReason,
      raw_ai_payload: {
        finish: row.result.finish,
        allowedFinishes: row.result.allowedFinishes,
        rarity: row.result.rarity,
        year: row.result.year,
        setCode: row.result.setCode,
        card_number_numerator:
          row.result.cardNumberNumerator ??
          row.result.collectorNumber?.split('/')[0] ??
          null,
        card_number_denominator:
          row.result.cardNumberDenominator ??
          (row.result.collectorNumber?.includes('/')
            ? row.result.collectorNumber.split('/')[1] || null
            : null),
        catalog_verified: Boolean(row.result.catalogVerified),
        verification_method: row.result.verificationMethod ?? 'needs_review',
        official_image_url: row.result.officialImageUrl ?? null,
        suggested_matches: row.result.suggestedMatches ?? row.result.candidatePrintings ?? [],
        marketQuote: row.result.marketQuote ?? null,
        language: row.result.language,
        languageConfidence: row.result.languageConfidence,
        destinationLocationId: row.destinationLocationId ?? null,
        costBasis: row.costBasis ?? null,
        listPrice: row.listPrice ?? null,
      },
      image_url: persistedImageUrl,
      created_at: now,
      updated_at: now,
    };
    try {
      await onSaveScanItems([scanItem]);
    } catch (saveErr) {
      pushToast({
        tone: 'error',
        title: 'Scanned card could not be saved to database',
        description:
          saveErr instanceof Error ? saveErr.message : 'Failed to save scan_items row.',
      });
    }
  };

  const runSingleFileIntoRow = async (
    rowId: string,
    file: File,
    objectUrlToRevoke?: string,
    opts?: {
      idempotencyKey?: string;
      imageContentHash?: string;
      duplicateImageWarning?: boolean;
    },
  ): Promise<boolean> => {
    try {
      const scanned = await processSingleFile(file, {
        rowId,
        idempotencyKey: opts?.idempotencyKey,
        onPhaseChange: (phase) => {
          setQueue((prev) =>
            prev.map((q) => (q.id === rowId ? {...q, rowPhase: phase, rowError: null} : q)),
          );
        },
      });
      const resolvedPhase: ScanRowPhase =
        scanned.result.needsFinishReview ||
        scanned.result.finish === 'unknown' ||
        isLanguageUncertain(scanned.result.language, scanned.result.languageConfidence) ||
        scanned.result.confidence < 0.75 ||
        scanned.result.verificationMethod === 'needs_review' ||
        scanned.result.diagnosticReason?.startsWith('Needs Review')
          ? 'needs_review'
          : 'ready';
      const finalRow: ScanQueueItem = {
        ...scanned,
        idempotencyKey: opts?.idempotencyKey ?? scanned.idempotencyKey,
        imageContentHash: opts?.imageContentHash ?? scanned.imageContentHash,
        duplicateImageWarning: opts?.duplicateImageWarning ?? scanned.duplicateImageWarning,
        rowPhase: resolvedPhase,
        rowError: null,
        sourceFile: file,
      };
      setQueue((prev) =>
        prev.map((q) =>
          q.id === rowId
            ? {
                ...finalRow,
                selected: q.selected,
                imageContentHash: q.imageContentHash ?? finalRow.imageContentHash,
                duplicateImageWarning: q.duplicateImageWarning ?? finalRow.duplicateImageWarning,
              }
            : q,
        ),
      );
      if (objectUrlToRevoke) {
        URL.revokeObjectURL(objectUrlToRevoke);
      }
      await persistSingleScannedRow(finalRow);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Card recognition failed';
      setQueue((prev) =>
        prev.map((q) =>
          q.id === rowId
            ? {
                ...q,
                rowPhase: 'failed',
                rowError: msg,
                result: {
                  ...q.result,
                  diagnosticReason: msg,
                },
              }
            : q,
        ),
      );
      return false;
    }
  };

  const handleRetryRow = async (rowId: string) => {
    const target = queue.find((r) => r.id === rowId);
    if (!target?.sourceFile) {
      pushToast({
        tone: 'warning',
        title: 'Original photo unavailable',
        description: 'Re-upload the photo to scan this card again.',
      });
      return;
    }
    setQueue((prev) =>
      prev.map((q) => (q.id === rowId ? {...q, rowPhase: 'retrying', rowError: null} : q)),
    );
    const ok = await runSingleFileIntoRow(rowId, target.sourceFile, undefined, {
      idempotencyKey: target.idempotencyKey,
      imageContentHash: target.imageContentHash,
      duplicateImageWarning: target.duplicateImageWarning,
    });
    if (ok) {
      pushToast({
        tone: 'success',
        title: 'Card scan succeeded',
      });
    }
  };

  const handleFilesArray = async (files: File[]) => {
    if (files.length === 0) {
      return;
    }
    setBusy(true);
    setScanError(null);
    const hashes = await Promise.all(files.map((file) => computeFileSha256(file)));
    const seenHashes = new Set(
      queue.map((q) => q.imageContentHash).filter((h): h is string => Boolean(h)),
    );
    const placeholders = files.map((file, idx) => {
      const hash = hashes[idx];
      const duplicateImageWarning = Boolean(hash && seenHashes.has(hash));
      if (hash) {
        seenHashes.add(hash);
      }
      return buildPlaceholderRow(file, {
        imageContentHash: hash,
        duplicateImageWarning,
      });
    });
    setQueue((prev) => [...placeholders.map((p) => p.row), ...prev]);

    let completed = 0;
    let succeeded = 0;
    let failed = 0;
    setStatusMessage(`Scanning 0 of ${files.length} ${files.length === 1 ? 'card' : 'cards'}…`);

    try {
      await runConcurrentQueue(placeholders, CLIENT_SCAN_CONCURRENCY, async ({row, objectUrl}) => {
        const ok = await runSingleFileIntoRow(row.id, row.sourceFile!, objectUrl, {
          idempotencyKey: row.idempotencyKey,
          imageContentHash: row.imageContentHash,
          duplicateImageWarning: row.duplicateImageWarning,
        });
        completed += 1;
        if (ok) {
          succeeded += 1;
        } else {
          failed += 1;
        }
        setStatusMessage(
          `Scanning ${completed} of ${files.length} ${files.length === 1 ? 'card' : 'cards'}…`,
        );
      });

      setStatusMessage(null);
      if (failed > 0 && succeeded > 0) {
        pushToast({
          tone: 'warning',
          title: `Scanned ${succeeded} of ${files.length} cards`,
          description: `${failed} ${failed === 1 ? 'card needs' : 'cards need'} a quick retry — click Retry on that row.`,
        });
      } else if (failed > 0) {
        pushToast({
          tone: 'error',
          title: 'Card scan failed',
          description: 'Click Retry on any failed row to try again.',
        });
      } else {
        pushToast({
          tone: 'success',
          title: `Scanned ${succeeded} ${succeeded === 1 ? 'card' : 'cards'}`,
          description: 'Verify card finishes and click Add directly to Inventory when ready. Use Scan & Sift bins if you want to route cards to storage first.',
        });
      }
    } finally {
      setStatusMessage(null);
      setBusy(false);
    }
  };

  const handleFilesSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    await handleFilesArray(files);
  };

  const handleDropFiles = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
    await handleFilesArray(files);
  };

  const updateRow = useCallback(
    (id: string, updater: (row: ScanQueueItem) => ScanQueueItem, toastLabel?: string) => {
      let updatedRow: ScanQueueItem | null = null;
      setQueue((prev) =>
        prev.map((row) => {
          if (row.id !== id) {
            return row;
          }
          updatedRow = updater(row);
          return updatedRow;
        }),
      );
      if (updatedRow) {
        persistRowToScanItems(updatedRow);
        const r = updatedRow as ScanQueueItem;
        if (r.aiPrediction) {
          recordScanCorrection({
            scanItemId: r.scanItemId ?? r.id,
            workspaceId: workspace.organization.id,
            game: r.result.game,
            imageUrl:
              (r.cropPreviews.find((c) => c.region === 'full') ?? r.cropPreviews[0])
                ?.dataUrl ?? null,
            aiPrediction: r.aiPrediction,
            correctedValues: {
              name: r.result.cardName,
              set_name: r.result.setName,
              set_code: r.result.setCode,
              collector_number: r.result.collectorNumber,
              rarity: r.result.rarity,
              finish: r.result.finish,
              language: r.result.language,
              release_year: r.result.year,
            },
          });
        }
        if (toastLabel) {
          flashRowSaved(id, toastLabel);
        } else {
          triggerRowFlash(id);
        }
      }
    },
    [persistRowToScanItems, flashRowSaved, triggerRowFlash],
  );

  const handleSelectFinish = useCallback(
    (id: string, finish: NormalizedFinish) => {
      updateRow(
        id,
        (row) => {
          const cleared = finish !== 'unknown';
          return {
            ...row,
            ...(cleared ? {rowPhase: 'ready' as const} : {}),
            result: {
              ...row.result,
              finish,
              needsFinishReview: !cleared,
              ...(cleared && row.result.confidence < 0.75 ? {confidence: 0.85} : {}),
              diagnosticReason:
                cleared && !row.result.candidatePrintings?.length
                  ? ''
                  : row.result.diagnosticReason,
            },
          };
        },
        `Finish → ${FINISH_LABELS[finish]}`,
      );
    },
    [updateRow],
  );

  const isRowNeedsReview = useCallback(
    (row: ScanQueueItem) => {
      if (isRowPhasePending(row.rowPhase)) return false;
      if (row.rowPhase === 'failed') return true;
      return (
        row.result.needsFinishReview ||
        row.result.finish === 'unknown' ||
        isLanguageUncertain(row.result.language, row.result.languageConfidence) ||
        row.sorterBinCode === MANUAL_REVIEW_CHUTE_CODE ||
        row.result.confidence < 0.75
      );
    },
    [],
  );

  const handleConfirmRowAndAdvance = useCallback(
    (id: string) => {
      const target = queue.find((r) => r.id === id);
      if (!target) {
        return;
      }
      updateRow(
        id,
        (row) => ({
          ...row,
          selected: true,
          rowPhase: 'ready',
          result: {
            ...row.result,
            needsFinishReview: false,
            catalogVerified: true,
            verificationMethod: 'exact_match',
            diagnosticReason: '',
            confidence: Math.max(row.result.confidence, 0.85),
            finish: row.result.finish === 'unknown' ? 'normal' : row.result.finish,
          },
        }),
        `Confirmed · ${target.result.cardName}`,
      );

      if (viewMode === 'card') {
        const nextUnreviewedIdx = queue.findIndex(
          (r, idx) => idx > cardReviewIndex && r.id !== id && isRowNeedsReview(r),
        );
        if (nextUnreviewedIdx >= 0) {
          setCardReviewIndex(nextUnreviewedIdx);
        } else if (cardReviewIndex + 1 < queue.length) {
          setCardReviewIndex(cardReviewIndex + 1);
        }
        return;
      }

      const currentVisibleIdx = visibleRowIds.indexOf(id);
      const nextUnreviewed =
        visibleRowIds
          .slice(currentVisibleIdx + 1)
          .find((vid) => {
            const r = queue.find((q) => q.id === vid);
            return r ? isRowNeedsReview(r) : false;
          }) ??
        visibleRowIds[stepRowIndex(currentVisibleIdx, 1, visibleRowIds.length)];
      if (nextUnreviewed) {
        setActiveRowId(nextUnreviewed);
      }
    },
    [queue, updateRow, viewMode, cardReviewIndex, visibleRowIds, isRowNeedsReview],
  );

  const removedBatchRef = useRef<{
    items: Array<{item: ScanQueueItem; index: number}>;
    resetTimer: number | null;
  }>({items: [], resetTimer: null});

  const handleRemoveRowWithUndo = useCallback(
    (id: string) => {
      const removedIndex = queue.findIndex((item) => item.id === id);
      if (removedIndex < 0) {
        return;
      }
      const removedItem = queue[removedIndex];
      setQueue((prev) => prev.filter((item) => item.id !== id));
      if (removedItem.scanItemId && onDeleteScanItem) {
        void onDeleteScanItem(removedItem.scanItemId);
      }

      if (viewMode === 'card') {
        setCardReviewIndex((idx) => Math.max(0, Math.min(idx, queue.length - 2)));
      } else {
        const currentVisibleIdx = visibleRowIds.indexOf(id);
        const remainingVisible = visibleRowIds.filter((vid) => vid !== id);
        const nextIdx = Math.min(
          Math.max(0, currentVisibleIdx),
          Math.max(0, remainingVisible.length - 1),
        );
        setActiveRowId(remainingVisible[nextIdx] ?? null);
      }

      if (removedBatchRef.current.resetTimer !== null) {
        window.clearTimeout(removedBatchRef.current.resetTimer);
      }
      removedBatchRef.current.items.push({item: removedItem, index: removedIndex});
      const batchSnapshot = [...removedBatchRef.current.items];
      removedBatchRef.current.resetTimer = window.setTimeout(() => {
        removedBatchRef.current.items = [];
        removedBatchRef.current.resetTimer = null;
      }, 5500);

      const count = batchSnapshot.length;
      const title =
        count === 1
          ? `Removed "${removedItem.result.cardName}"`
          : `Removed ${count} cards`;

      pushToast({
        tone: 'info',
        groupKey: 'scan-remove-undo',
        title,
        action: {
          label: 'Undo',
          onClick: () => {
            if (removedBatchRef.current.resetTimer !== null) {
              window.clearTimeout(removedBatchRef.current.resetTimer);
            }
            removedBatchRef.current.items = [];
            removedBatchRef.current.resetTimer = null;
            setQueue((prev) => {
              const copy = [...prev];
              for (const entry of batchSnapshot) {
                if (!copy.some((i) => i.id === entry.item.id)) {
                  copy.splice(Math.min(entry.index, copy.length), 0, entry.item);
                }
              }
              return copy;
            });
            for (const entry of batchSnapshot) {
              persistRowToScanItems(entry.item);
            }
            setActiveRowId(batchSnapshot[batchSnapshot.length - 1].item.id);
            triggerRowFlash(batchSnapshot[batchSnapshot.length - 1].item.id);
          },
        },
      });
    },
    [
      queue,
      onDeleteScanItem,
      viewMode,
      visibleRowIds,
      pushToast,
      persistRowToScanItems,
      triggerRowFlash,
    ],
  );

  // Two-state keyboard navigation for Table View + Card View shortcuts
  useEffect(() => {
    if (!hotkeysEnabled || !activeSessionId || shortcutSheetOpen || lightboxTarget) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (e.key === 'Escape') {
        if (editingCell) {
          e.preventDefault();
          setEditingCell(null);
        }
        return;
      }

      if (isTypingTarget(e.target)) {
        if (e.key === 'Enter' && editingCell) {
          e.preventDefault();
          const colIdx = EDITABLE_COLS.indexOf(editingCell.col);
          setEditingCell(null);
          if (colIdx < EDITABLE_COLS.length - 1) {
            setActiveCol(EDITABLE_COLS[colIdx + 1]);
          }
        }
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setShortcutSheetOpen((v) => !v);
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.key.toLowerCase() === 'v') {
        e.preventDefault();
        setViewMode((prev) => (prev === 'table' ? 'card' : 'table'));
        return;
      }

      if (viewMode === 'card') {
        const currentCard = queue[cardReviewIndex];
        if (!currentCard) {
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          setCardReviewIndex((i) => Math.max(0, i - 1));
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'Enter') {
          e.preventDefault();
          setCardReviewIndex((i) => Math.min(queue.length - 1, i + 1));
        } else if (e.key.toLowerCase() === 'c') {
          e.preventDefault();
          handleConfirmRowAndAdvance(currentCard.id);
        }
        return;
      }

      // Table View two-state navigation
      if (!activeRowId || visibleRowIds.length === 0) {
        return;
      }

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx = stepRowIndex(visibleRowIds.indexOf(activeRowId), 1, visibleRowIds.length);
        if (nextIdx >= 0) {
          setActiveRowId(visibleRowIds[nextIdx]);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const nextIdx = stepRowIndex(visibleRowIds.indexOf(activeRowId), -1, visibleRowIds.length);
        if (nextIdx >= 0) {
          setActiveRowId(visibleRowIds[nextIdx]);
        }
      } else if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) {
        e.preventDefault();
        const colIdx = EDITABLE_COLS.indexOf(activeCol);
        setActiveCol(EDITABLE_COLS[(colIdx + 1) % EDITABLE_COLS.length]);
      } else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) {
        e.preventDefault();
        const colIdx = EDITABLE_COLS.indexOf(activeCol);
        setActiveCol(EDITABLE_COLS[(colIdx - 1 + EDITABLE_COLS.length) % EDITABLE_COLS.length]);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (activeCol === 'game' || activeCol === 'rarity' || activeCol === 'finish') {
          const key = `${activeRowId}:${activeCol}`;
          setDropdownOpenSignal((prev) => ({...prev, [key]: (prev[key] ?? 0) + 1}));
        } else {
          setEditingCell({rowId: activeRowId, col: activeCol});
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        setQueue((prev) =>
          prev.map((item) =>
            item.id === activeRowId ? {...item, selected: !item.selected} : item,
          ),
        );
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        if (activeCol === 'rarity') {
          updateRow(activeRowId, (r) => ({...r, result: {...r.result, rarity: null}}));
        } else if (activeCol === 'finish') {
          handleSelectFinish(activeRowId, 'normal');
        } else {
          handleRemoveRowWithUndo(activeRowId);
        }
      } else if (e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleConfirmRowAndAdvance(activeRowId);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    hotkeysEnabled,
    activeSessionId,
    shortcutSheetOpen,
    lightboxTarget,
    editingCell,
    viewMode,
    queue,
    cardReviewIndex,
    activeRowId,
    visibleRowIds,
    activeCol,
    handleConfirmRowAndAdvance,
    handleRemoveRowWithUndo,
    handleSelectFinish,
    updateRow,
  ]);

  const getCommitTargetRows = () => {
    const checked = queue.filter((q) => q.selected);
    if (checked.length > 0) {
      return checked;
    }
    return queue.filter((q) => !isRowNeedsReview(q));
  };

  const openCommitModal = () => {
    const targetRows = getCommitTargetRows();
    if (targetRows.length === 0) {
      pushToast({
        tone: 'info',
        title: 'No cards ready to add',
        description: 'Confirm or check at least one card before adding to stock.',
      });
      return;
    }
    const activeStreams = (workspace.chaosStreams ?? []).filter((s) => s.is_active);
    setCommitLocationId(
      defaultDestinationId ||
        (activeStreams.length > 0 ? 'chaos:auto' : workspace.storageLocations[0]?.id || ''),
    );
    setCreatingLocationOpen(false);
    setCommitModalOpen(true);
  };

  const handleConfirmCommit = async () => {
    const targetRows = getCommitTargetRows();
    const targetIds = new Set(targetRows.map((r) => r.id));
    const chosenLocId = commitLocationId || defaultDestinationId || null;
    const selectedItems = targetRows.map((q) => ({
      ...q,
      destinationLocationId: chosenLocId || q.destinationLocationId || null,
    }));
    if (selectedItems.length === 0) {
      return;
    }
    const remainingAfter = queue.filter((q) => !targetIds.has(q.id));
    const chosenLoc = workspace.storageLocations.find((l) => l.id === chosenLocId);
    const chosenStream =
      chosenLocId?.startsWith('chaos:') && chosenLocId !== 'chaos:auto'
        ? (workspace.chaosStreams ?? []).find((s) => `chaos:${s.id}` === chosenLocId)
        : null;
    const locLabel =
      chosenLocId === 'chaos:auto'
        ? 'Chaos Auto-Assign'
        : chosenStream
          ? `${chosenStream.prefix} (${chosenStream.name})`
          : chosenLoc
            ? `${chosenLoc.name} (${chosenLoc.prefix})`
            : 'Unassigned Inventory';

    setCommitting(true);
    setScanError(null);
    try {
      await onCommitScanQueue(selectedItems);
      setLastCommittedItemsCount(selectedItems.length);
      setQueue(remainingAfter);
      setCommitModalOpen(false);
      if (chosenLocId) {
        setDefaultDestinationId(chosenLocId);
      }

      if (activeSession && remainingAfter.length === 0) {
        if (onCloseSession) {
          await onCloseSession(activeSession.id, 'completed');
        }
        exitToHub();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to add scanned cards to inventory.';
      setScanError(msg);
      pushToast({
        tone: 'error',
        title: 'Could not add cards to stock',
        description: msg,
      });
    } finally {
      setCommitting(false);
    }
  };

  const executeCloseSession = async (
    session: ScanSession,
    reason: ScanSessionCloseReason,
    showUndoToast: boolean,
  ) => {
    setClosingBusy(true);
    try {
      if (onCloseSession) {
        await onCloseSession(session.id, reason);
      } else if (onDeleteSession) {
        await onDeleteSession(session.id);
      }
      if (activeSessionId === session.id) {
        exitToHub();
      }
      setCloseModalSession(null);

      if (reason === 'completed') {
        pushToast({
          tone: 'success',
          title: 'All cards added — session completed and moved to Scan History.',
          action: onViewHistory ? {label: 'View History', onClick: onViewHistory} : undefined,
        });
      } else {
        pushToast({
          tone: 'info',
          title: `Ended "${session.name}"`,
          description: 'Moved to Scan History.',
          action:
            showUndoToast && onReopenSession
              ? {
                  label: 'Undo',
                  onClick: () => {
                    void onReopenSession(session.id);
                  },
                }
              : undefined,
        });
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Could not close scan session',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setClosingBusy(false);
    }
  };

  const requestCloseSession = (session: ScanSession) => {
    const unadded =
      activeSessionId === session.id
        ? queue
        : workspace.scanItems
            .filter(
              (i) =>
                i.session_id === session.id &&
                i.status !== 'committed' &&
                i.status !== 'dismissed',
            )
            .map(scanItemToQueueItem);

    if (unadded.length === 0) {
      void executeCloseSession(session, 'manual_end', true);
      return;
    }

    const readyItems = unadded.filter((r) => !isRowNeedsReview(r));
    setCloseModalSession({
      session,
      unaddedItems: unadded,
      readyItems,
    });
  };

  const buildScanItemsFromQueue = (rows: ScanQueueItem[]): ScanItem[] => {
    const now = new Date().toISOString();
    return rows.map((row) => ({
      id: row.scanItemId ?? row.id,
      org_id: workspace.organization.id,
      session_id: activeSession?.id ?? row.sessionId ?? '',
      batch_id: activeSession?.id ?? row.sessionId ?? '',
      inventory_item_id: null,
      assigned_bin_id: null,
      category: row.result.game,
      title: row.result.cardName,
      set_name: row.result.setName ?? '',
      card_number: row.result.collectorNumber ?? '',
      condition: row.result.conditionEstimate || 'NM',
      confidence: row.result.confidence,
      estimated_price: row.result.marketPrice ?? 0,
      status:
        row.result.needsFinishReview || row.result.finish === 'unknown'
          ? 'manual_review'
          : 'confirmed',
      raw_ai_payload: {
        finish: row.result.finish,
        allowedFinishes: row.result.allowedFinishes,
        rarity: row.result.rarity,
        year: row.result.year,
        setCode: row.result.setCode,
        card_number_numerator:
          row.result.cardNumberNumerator ?? row.result.collectorNumber?.split('/')[0] ?? null,
        card_number_denominator:
          row.result.cardNumberDenominator ??
          (row.result.collectorNumber?.includes('/')
            ? row.result.collectorNumber.split('/')[1] || null
            : null),
        catalog_verified: Boolean(row.result.catalogVerified),
        verification_method: row.result.verificationMethod ?? 'needs_review',
        official_image_url: row.result.officialImageUrl ?? null,
        suggested_matches: row.result.suggestedMatches ?? row.result.candidatePrintings ?? [],
        marketQuote: row.result.marketQuote ?? null,
        language: row.result.language,
        languageConfidence: row.result.languageConfidence,
        destinationLocationId: row.destinationLocationId ?? null,
        costBasis: row.costBasis ?? null,
        listPrice: row.listPrice ?? null,
        ai_prediction: row.aiPrediction ?? null,
      },
      image_url: (() => {
        const preview =
          (
            row.cropPreviews.find((c) => c.region === 'full') ??
            row.cropPreviews.find((c) => c.region !== 'composite') ??
            row.cropPreviews[0]
          )?.dataUrl ?? null;
        if (getRuntimeMode() === 'supabase' && preview?.startsWith('data:')) {
          return null;
        }
        return preview;
      })(),
      created_at: now,
      updated_at: now,
    }));
  };

  const handleBulkApplyScanning = async (
    payload: BulkEditApplyPayload,
    filteredRows: ScanQueueItem[],
  ) => {
    const targetRows =
      payload.targetScope === 'selected'
        ? filteredRows.filter((q) => q.selected)
        : filteredRows;
    if (targetRows.length === 0) return;

    const targetIdSet = new Set(targetRows.map((r) => r.id));
    const previousSnapshot = new Map<string, ScanQueueItem>();
    for (const r of targetRows) previousSnapshot.set(r.id, r);

    let skippedMissingMarket = 0;
    const updatedRows: ScanQueueItem[] = [];
    const nextQueue = queue.map((row) => {
      if (!targetIdSet.has(row.id)) return row;
      if (payload.field === 'cost_basis' || payload.field === 'list_price') {
        const parsedVal = Number(payload.value);
        if (!Number.isFinite(parsedVal) || parsedVal < 0) return row;
        let resolvedAmount = parsedVal;
        if (payload.pricingMode === 'pct_market') {
          const rawUsd =
            typeof row.result.marketPrice === 'number' && row.result.marketPrice > 0
              ? row.result.marketPrice
              : null;
          const marketDisp =
            rawUsd !== null
              ? (convertAmount(rawUsd, 'USD', currency, currencyCtx.fxRates, currencyCtx.fxBufferPct) ?? rawUsd)
              : null;
          if (marketDisp === null || marketDisp <= 0) {
            skippedMissingMarket += 1;
            return row;
          }
          resolvedAmount = Math.round(marketDisp * (parsedVal / 100) * 100) / 100;
        }
        const nextRow =
          payload.field === 'cost_basis'
            ? {...row, costBasis: resolvedAmount}
            : {...row, listPrice: resolvedAmount};
        updatedRows.push(nextRow);
        return nextRow;
      }
      if (payload.field === 'condition') {
        const nextRow = {
          ...row,
          result: {...row.result, conditionEstimate: payload.value || 'NM'},
        };
        updatedRows.push(nextRow);
        return nextRow;
      }
      if (payload.field === 'finish') {
        const finishVal = (payload.value || 'normal') as NormalizedFinish;
        const nextRow = {
          ...row,
          result: {
            ...row.result,
            finish: finishVal,
            needsFinishReview: false,
          },
        };
        updatedRows.push(nextRow);
        return nextRow;
      }
      if (payload.field === 'language') {
        const nextRow = {
          ...row,
          result: {
            ...row.result,
            language: normalizeLanguage(payload.value || 'EN'),
            languageConfidence: 100,
          },
        };
        updatedRows.push(nextRow);
        return nextRow;
      }
      if (payload.field === 'location_id') {
        const nextRow = {
          ...row,
          destinationLocationId: payload.value || null,
        };
        updatedRows.push(nextRow);
        return nextRow;
      }
      return row;
    });

    if (updatedRows.length === 0) {
      pushToast({
        tone: 'info',
        title: 'No cards updated',
        description:
          skippedMissingMarket > 0
            ? 'All target cards were missing a market price for % of market calculation.'
            : 'No matching cards found.',
      });
      return;
    }

    setBulkBusy(true);
    try {
      setQueue(nextQueue);
      if (activeSession && onSaveScanItems) {
        await onSaveScanItems(buildScanItemsFromQueue(updatedRows));
      }
      for (const r of updatedRows) {
        if (r.aiPrediction) {
          recordScanCorrection({
            scanItemId: r.scanItemId ?? r.id,
            workspaceId: workspace.organization.id,
            game: r.result.game,
            imageUrl:
              (r.cropPreviews.find((c) => c.region === 'full') ?? r.cropPreviews[0])
                ?.dataUrl ?? null,
            aiPrediction: r.aiPrediction,
            correctedValues: {
              name: r.result.cardName,
              set_name: r.result.setName,
              set_code: r.result.setCode,
              collector_number: r.result.collectorNumber,
              rarity: r.result.rarity,
              finish: r.result.finish,
              language: r.result.language,
              release_year: r.result.year,
            },
          });
        }
      }
      const currencySymbol = currency === 'CAD' ? 'CA$' : currency === 'EUR' ? '€' : '$';
      const valuePreview = formatBulkValuePreview(
        payload.field,
        payload.value,
        payload.pricingMode,
        currencySymbol,
        workspace.storageLocations,
      );
      const scopeLabel =
        payload.targetScope === 'selected'
          ? `${updatedRows.length} selected ${updatedRows.length === 1 ? 'card' : 'cards'}`
          : `${updatedRows.length} ${updatedRows.length === 1 ? 'card' : 'cards'}`;
      pushToast({
        tone: 'success',
        title: `Updated ${BULK_FIELD_LABELS[payload.field]} to ${valuePreview} for ${scopeLabel}`,
        description:
          skippedMissingMarket > 0
            ? `Skipped ${skippedMissingMarket} ${skippedMissingMarket === 1 ? 'card' : 'cards'} without a market price.`
            : undefined,
        action: {
          label: 'Undo',
          onClick: () => {
            const revertedRows = Array.from(previousSnapshot.values());
            setQueue((curr) =>
              curr.map((r) => previousSnapshot.get(r.id) ?? r),
            );
            if (activeSession && onSaveScanItems) {
              void onSaveScanItems(buildScanItemsFromQueue(revertedRows));
            }
            pushToast({
              tone: 'info',
              title: `Reverted ${BULK_FIELD_LABELS[payload.field]} for ${revertedRows.length} cards`,
            });
          },
        },
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Bulk update failed',
        description: err instanceof Error ? err.message : 'Could not save bulk changes.',
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const selectedCount = queue.filter((q) => q.selected).length;
  const selectedQueueIds = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const q of queue) {
      if (q.selected) map[q.id] = true;
    }
    return map;
  }, [queue]);
  const readyToCommitCount = queue.filter(
    (q) =>
      !isRowPhasePending(q.rowPhase) &&
      q.rowPhase !== 'failed' &&
      !isRowNeedsReview(q) &&
      typeof q.result.marketPrice === 'number' &&
      q.result.marketPrice > 0,
  ).length;
  const commitTargetCount = selectedCount > 0 ? selectedCount : readyToCommitCount;

  const scanKpis = useMemo(() => {
    const inQueue = queue.length;
    const needsReview = queue.filter(isRowNeedsReview).length;
    const readyCount = queue.filter(
      (q) =>
        !isRowPhasePending(q.rowPhase) &&
        q.rowPhase !== 'failed' &&
        !isRowNeedsReview(q) &&
        typeof q.result.marketPrice === 'number' &&
        q.result.marketPrice > 0,
    ).length;
    const estMarketValue = queue.reduce((sum, row) => {
      const rawUsd =
        typeof row.result.marketPrice === 'number' && row.result.marketPrice > 0
          ? row.result.marketPrice
          : 0;
      if (rawUsd <= 0) return sum;
      const converted =
        convertAmount(rawUsd, 'USD', currency, currencyCtx.fxRates, currencyCtx.fxBufferPct) ?? rawUsd;
      return sum + (Number.isFinite(converted) && converted > 0 ? converted : 0);
    }, 0);
    return {inQueue, needsReview, readyCount, estMarketValue};
  }, [queue, isRowNeedsReview]);

  const filteredQueue = useMemo(() => {
    if (quickFilter === 'all') {
      return queue;
    }
    if (quickFilter === 'needs_review') {
      return queue.filter(isRowNeedsReview);
    }
    if (quickFilter === 'confirm_printing') {
      return queue.filter(
        (r) =>
          r.result.verificationMethod !== 'exact_match' &&
          (r.result.candidatePrintings?.length ?? 0) > 0 &&
          ((r.result.candidatePrintings?.length ?? 0) > 1 ||
            !r.result.setCode ||
            !r.result.setName),
      );
    }
    if (quickFilter === 'needs_finish') {
      return queue.filter((r) => r.result.needsFinishReview || r.result.finish === 'unknown');
    }
    if (quickFilter === 'missing_price') {
      return queue.filter(
        (r) => !r.result.marketPrice || r.result.marketPrice <= 0,
      );
    }
    return queue.filter((r) => !isRowNeedsReview(r));
  }, [queue, quickFilter, isRowNeedsReview]);

  const setOptions = useMemo(() => {
    const sets = Array.from(
      new Set(queue.map((r) => r.result.setName).filter((s): s is string => Boolean(s))),
    ).sort();
    return sets.map((s) => ({value: s, label: s}));
  }, [queue]);

  const rarityList = useMemo(() => {
    return Array.from(
      new Set([
        ...DEFAULT_RARITIES,
        ...queue
          .map((r) => formatRarityDisplayLabel(r.result.rarity))
          .filter((s): s is string => Boolean(s)),
      ]),
    );
  }, [queue]);

  const queueFilters: DataTableFilterDef<ScanQueueItem>[] = useMemo(
    () => [
      {
        id: 'game',
        label: 'Games',
        options: categories.map((c) => ({value: c, label: c})),
        predicate: (row, val) => row.result.game === val,
      },
      {
        id: 'set',
        label: 'Sets',
        options: setOptions,
        predicate: (row, val) => row.result.setName === val,
      },
      {
        id: 'rarity',
        label: 'Rarities',
        options: rarityList.map((r) => ({value: r, label: r})),
        predicate: (row, val) => formatRarityDisplayLabel(row.result.rarity) === val,
      },
      {
        id: 'finish',
        label: 'Finishes',
        options: NORMALIZED_FINISH_OPTIONS.map((f) => ({value: f, label: FINISH_LABELS[f]})),
        predicate: (row, val) => row.result.finish === val,
      },
      {
        id: 'language',
        label: 'Languages',
        options: CARD_LANGUAGE_OPTIONS,
        predicate: (row, val) => normalizeLanguage(row.result.language) === val,
      },
    ],
    [categories, setOptions, rarityList],
  );

  const gameSelectOptions: PortalSelectOption[] = useMemo(
    () => categories.map((c) => ({value: c, label: c})),
    [categories],
  );
  const raritySelectOptions: PortalSelectOption[] = useMemo(
    () => rarityList.map((r) => ({value: r, label: r})),
    [rarityList],
  );
  const locationSelectOptions: PortalSelectOption[] = useMemo(() => {
    const activeStreams = (workspace.chaosStreams ?? []).filter((s) => s.is_active);
    const streamOpts: PortalSelectOption[] =
      activeStreams.length > 0
        ? [
            {value: 'chaos:auto', label: 'Auto-Assign by Chaos Rules'},
            ...activeStreams.map((stream) => ({
              value: `chaos:${stream.id}`,
              label: `${stream.prefix} — ${stream.name} (Active: ${formatChaosCode(
                stream.prefix,
                getStreamBoxLabel(stream),
                stream.current_bin_number,
                stream.bin_padding,
              )})`,
            })),
          ]
        : [];
    return [
      ...streamOpts,
      ...workspace.storageLocations.map((loc) => ({
        value: loc.id,
        label: `${loc.name} (${loc.prefix})`,
      })),
    ];
  }, [workspace.chaosStreams, workspace.storageLocations]);

  const cellFocusRing = (rowId: string, col: EditableColId) =>
    activeRowId === rowId && activeCol === col
      ? 'ring-2 ring-emerald-500 ring-inset rounded-xl'
      : '';

  const renderMobileQueueCard = (row: ScanQueueItem) => {
    const thumbSrc =
      (
        row.cropPreviews.find((c) => c.region === 'full') ??
        row.cropPreviews.find((c) => c.region !== 'composite') ??
        row.cropPreviews[0]
      )?.dataUrl ?? null;
    const pendingPhase = isRowPhasePending(row.rowPhase);
    const failed = row.rowPhase === 'failed';
    const needsReview = isRowNeedsReview(row);
    const rawUsd =
      typeof row.result.marketPrice === 'number' && row.result.marketPrice > 0
        ? row.result.marketPrice
        : null;
    const displayAmount =
      rawUsd !== null
        ? convertAmount(rawUsd, 'USD', currency, currencyCtx.fxRates, currencyCtx.fxBufferPct) ?? rawUsd
        : null;
    const phaseLabel =
      row.rowPhase === 'queued'
        ? 'Queued'
        : row.rowPhase === 'verifying'
          ? 'Verifying…'
          : row.rowPhase === 'retrying'
            ? 'Retrying…'
            : 'Scanning…';
    const statusLabel = pendingPhase
      ? phaseLabel
      : failed
        ? 'Failed'
        : needsReview
          ? 'Needs review'
          : 'Ready';
    const statusClass = failed
      ? 'border-red-200 bg-red-50 text-red-700'
      : pendingPhase
        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
        : needsReview
          ? 'border-amber-200 bg-amber-50 text-amber-800'
          : 'border-emerald-200 bg-emerald-50 text-emerald-700';
    const confPct = Math.round((row.result.confidence ?? 0) * 100);
    const meta = [
      normalizeSetDisplayName(row.result.setName, row.result.setCode),
      row.result.collectorNumber ? `#${row.result.collectorNumber}` : null,
      formatFinishLabel(row.result.finish),
      row.result.conditionEstimate || null,
    ]
      .filter(Boolean)
      .join(' · ');
    const pillClass =
      'inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-none whitespace-nowrap';
    return (
      <div className="flex items-start gap-3 p-3.5">
        <CompactCardThumb src={thumbSrc} title={row.result.cardName} category={row.result.game || 'Card'} />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 truncate text-sm font-semibold leading-snug text-slate-900">
              {row.result.cardName || 'Untitled card'}
            </div>
            <div className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">
              {pendingPhase ? '—' : displayAmount !== null ? formatMoney(displayAmount, currency) : '—'}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1 text-slate-500">
            {meta && <span className="min-w-0 truncate text-xs tabular-nums">{meta}</span>}
            <span className={`${pillClass} ${statusClass}`}>{statusLabel}</span>
            {!pendingPhase && !failed && (
              <span
                className={`${pillClass} tabular-nums ${
                  needsReview
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                }`}
              >
                {confPct}%
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-[11px] text-slate-500">
              {row.rowError || row.qualityWarning || row.result.diagnosticReason || 'Tap card for details'}
            </span>
            {failed ? (
              row.sourceFile ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleRetryRow(row.id);
                  }}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry
                </button>
              ) : null
            ) : !pendingPhase ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleConfirmRowAndAdvance(row.id);
                }}
                aria-label={`Confirm ${row.result.cardName}`}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-700"
              >
                <Check className="h-3.5 w-3.5" />
                Confirm
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  };

  const queueColumns: DataTableColumn<ScanQueueItem>[] = [
    {
      id: 'image',
      header: 'Image',
      sortable: false,
      render: (row) => (
        <CardThumbnailCell
          src={
            (
              row.cropPreviews.find((c) => c.region === 'full') ??
              row.cropPreviews.find((c) => c.region !== 'composite') ??
              row.cropPreviews[0]
            )?.dataUrl ?? null
          }
          title={row.result.cardName}
          subtitle={`${normalizeSetDisplayName(row.result.setName, row.result.setCode)} · #${row.result.collectorNumber || '—'}`}
          density={tableDensity}
          onOpenLightbox={setLightboxTarget}
        />
      ),
    },
    {
      id: 'game',
      header: 'Game',
      accessor: (r) => r.result.game,
      sortValue: (r) => r.result.game,
      render: (row) => (
        <div
          onClick={(e) => {
            e.stopPropagation();
            setActiveRowId(row.id);
            setActiveCol('game');
          }}
          className={`min-w-[130px] p-0.5 ${cellFocusRing(row.id, 'game')}`}
        >
          <PortalSelect
            borderless
            value={row.result.game}
            options={gameSelectOptions}
            ariaLabel={`Game for ${row.result.cardName}`}
            openSignal={dropdownOpenSignal[`${row.id}:game`]}
            onChange={(val) =>
              updateRow(
                row.id,
                (cur) => ({...cur, result: {...cur.result, game: val}}),
                `Game → ${val}`,
              )
            }
            className="w-full"
          />
        </div>
      ),
    },
    {
      id: 'name',
      header: 'Card',
      accessor: (r) => `${r.result.cardName} ${r.result.collectorNumber ?? ''}`,
      sortValue: (r) => r.result.cardName,
      hideable: false,
      render: (row) => {
        const isEditing = editingCell?.rowId === row.id && editingCell.col === 'name';
        return (
          <div className="min-w-[180px] space-y-1 p-0.5">
            <div
              onClick={(e) => {
                e.stopPropagation();
                setActiveRowId(row.id);
                setActiveCol('name');
                setEditingCell({rowId: row.id, col: 'name'});
              }}
              className={`cursor-text rounded-lg px-1 py-0.5 ${cellFocusRing(row.id, 'name')}`}
            >
              {isEditing ? (
                <input
                  type="text"
                  autoFocus
                  value={row.result.cardName}
                  onChange={(e) =>
                    updateRow(row.id, (cur) => ({
                      ...cur,
                      result: {...cur.result, cardName: e.target.value},
                    }))
                  }
                  onBlur={() => setEditingCell(null)}
                  className="w-full rounded-lg border border-emerald-500 bg-white px-2 py-0.5 text-sm font-semibold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                />
              ) : isRowPhasePending(row.rowPhase) &&
                (row.rowPhase === 'queued' || row.rowPhase === 'scanning') ? (
                <div className="space-y-1">
                  <div className="h-4 w-36 rounded bg-slate-200/80 motion-safe:animate-pulse" />
                  <div className="text-xs text-slate-500 truncate max-w-[180px]">
                    {row.fileName}
                  </div>
                </div>
              ) : (
                <div className="text-sm font-semibold text-slate-900 leading-snug">
                  {row.result.cardName}
                </div>
              )}
            </div>

            {isRowPhasePending(row.rowPhase) && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 px-1">
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                  {row.rowPhase === 'queued'
                    ? 'Queued'
                    : row.rowPhase === 'verifying'
                      ? 'Verifying…'
                      : row.rowPhase === 'retrying'
                        ? 'Retrying…'
                        : 'Scanning…'}
                </span>
              </div>
            )}
            {row.qualityWarning && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 px-1">
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                  {row.qualityWarning}
                </span>
              </div>
            )}
            {row.duplicateImageWarning && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 px-1">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                  Possible duplicate image
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveRowWithUndo(row.id);
                    }}
                    className="underline hover:text-amber-950 font-semibold"
                  >
                    Remove
                  </button>
                </span>
              </div>
            )}
            {row.rowPhase === 'failed' && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 px-1">
                <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                  {row.rowError || 'Scan failed'}
                </span>
              </div>
            )}
            {(() => {
              const activeStreams = (workspace.chaosStreams ?? []).filter((s) => s.is_active);
              if (activeStreams.length === 0) return null;
              const matchedStream = resolveChaosStreamForCard(activeStreams, {
                game: row.result.game,
                marketPrice: row.result.marketPrice ?? null,
                finish: row.result.finish,
                isGraded: false,
              });
              if (!matchedStream) return null;
              const chaosCode = formatChaosCode(
                matchedStream.prefix,
                getStreamBoxLabel(matchedStream),
                matchedStream.current_bin_number,
                matchedStream.bin_padding,
              );
              return (
                <div className="flex flex-wrap items-center gap-1.5 px-1">
                  <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono-tabular text-[11px] font-semibold text-emerald-800">
                    {chaosCode}
                  </span>
                </div>
              );
            })()}
            {row.sorterBinCode && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 tabular-nums px-1">
                <span
                  className={`font-semibold ${
                    row.sorterBinCode === MANUAL_REVIEW_CHUTE_CODE
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  Chute {row.sorterBinCode}
                </span>
              </div>
            )}
            {(row.result.needsFinishReview ||
              (row.result.verificationMethod !== 'exact_match' &&
                row.result.candidatePrintings &&
                row.result.candidatePrintings.length > 0 &&
                (row.result.candidatePrintings.length > 1 ||
                  !row.result.setCode ||
                  !row.result.setName))) && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 px-1">
                {row.result.needsFinishReview && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                    Needs finish check
                  </span>
                )}
                {row.result.verificationMethod !== 'exact_match' &&
                  row.result.candidatePrintings &&
                  row.result.candidatePrintings.length > 0 &&
                  (row.result.candidatePrintings.length > 1 ||
                    !row.result.setCode ||
                    !row.result.setName) && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                      {row.result.diagnosticReason === 'set_number_name_mismatch'
                        ? 'Set/Name mismatch'
                        : row.result.diagnosticReason === 'ambiguous_reprint'
                          ? 'Select reprint'
                          : 'Confirm printing'}
                    </span>
                  )}
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: 'set',
      header: 'Set',
      accessor: (r) => `${r.result.setName ?? ''} ${r.result.setCode ?? ''}`,
      sortValue: (r) => r.result.setName ?? '',
      render: (row) => {
        const isEditingSet = editingCell?.rowId === row.id && editingCell.col === 'set';
        const candidates = row.result.candidatePrintings ?? [];
        const {filteredCandidates} =
          candidates.length > 0
            ? autoResolveUniqueCandidateByCollectorNumber({
                game: row.result.game,
                candidates,
                collectorNumber: row.result.collectorNumber,
                setCode: row.result.setCode,
                setName: row.result.setName,
                cardName: row.result.cardName,
                year: row.result.year,
              })
            : {filteredCandidates: []};
        const resolvedSet = resolveReadableSetInfo({
          game: row.result.game,
          setCode: row.result.setCode,
          setName: row.result.setName,
          collectorNumber: row.result.collectorNumber,
          year: row.result.year,
        });
        const sym =
          resolvedSet.iconUrl
            ? {iconUrl: resolvedSet.iconUrl}
            : getCardSetIcon(
                row.result.game,
                resolvedSet.setName || row.result.setCode,
                row.result.year,
              );

        if (candidates.length > 0) {
          return (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`min-w-[180px] space-y-1 p-0.5 ${cellFocusRing(row.id, 'set')}`}
            >
              <div className="flex items-center gap-1.5 px-1 text-xs font-medium text-slate-700">
                {sym && (
                  <img
                    src={sym.iconUrl}
                    alt=""
                    className="h-[18px] w-[18px] shrink-0 object-contain"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                )}
                <span className="truncate">{resolvedSet.setName}</span>
              </div>
              <PortalSelect
                borderless
                value=""
                options={filteredCandidates.map((c, idx) =>
                  formatConfirmPrintingOption({
                    candidate: c,
                    index: idx,
                    allCandidates: filteredCandidates,
                    game: row.result.game,
                    ocrCollectorNumber: row.result.collectorNumber,
                    ocrFinish: row.result.finish,
                  }),
                )}
                menuMinWidth={300}
                ariaLabel={`Select printing for ${row.result.cardName}`}
                placeholder="Confirm printing..."
                onChange={(idxStr) => {
                  const chosen = filteredCandidates[Number(idxStr)];
                  if (!chosen) return;
                  const resolvedChosen = resolveReadableSetInfo({
                    game: row.result.game,
                    setCode: chosen.setCode,
                    setName: chosen.setName,
                    collectorNumber: chosen.collectorNumber,
                    year: chosen.year,
                  });
                  const mappedFinish = NORMALIZED_FINISH_OPTIONS.includes(
                    chosen.finish as NormalizedFinish,
                  )
                    ? (chosen.finish as NormalizedFinish)
                    : row.result.finish;
                  updateRow(
                    row.id,
                    (cur) => ({
                      ...cur,
                      rowPhase: 'ready',
                      result: {
                        ...cur.result,
                        cardName: chosen.cardName || cur.result.cardName,
                        setCode: resolvedChosen.setCode || chosen.setCode || null,
                        setName: resolvedChosen.setName || chosen.setName || cur.result.setName,
                        collectorNumber: chosen.collectorNumber || cur.result.collectorNumber,
                        rarity: chosen.rarity ?? cur.result.rarity,
                        finish: mappedFinish,
                        marketPrice: chosen.marketPrice ?? cur.result.marketPrice,
                        needsFinishReview: false,
                        catalogVerified: true,
                        verificationMethod: 'exact_match',
                        confidence: Math.max(cur.result.confidence, 0.9),
                        candidatePrintings: [],
                        diagnosticReason: '',
                      },
                    }),
                    `Printing → ${resolvedChosen.setName} #${chosen.collectorNumber}`,
                  );
                }}
                className="w-full"
              />
            </div>
          );
        }

        return (
          <div
            onClick={(e) => {
              e.stopPropagation();
              setActiveRowId(row.id);
              setActiveCol('set');
              setEditingCell({rowId: row.id, col: 'set'});
            }}
            className={`min-w-[160px] cursor-text rounded-lg px-1.5 py-1 hover:bg-slate-100/70 ${cellFocusRing(row.id, 'set')}`}
          >
            {isEditingSet ? (
              <input
                type="text"
                autoFocus
                value={row.result.setName ?? ''}
                onChange={(e) =>
                  updateRow(row.id, (cur) => ({
                    ...cur,
                    result: {...cur.result, setName: e.target.value || null},
                  }))
                }
                onBlur={() => setEditingCell(null)}
                placeholder="Set name"
                className="w-full rounded-lg border border-emerald-500 bg-white px-2 py-0.5 text-xs font-medium text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              />
            ) : (
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-800">
                {sym && (
                  <img
                    src={sym.iconUrl}
                    alt=""
                    className="h-[18px] w-[18px] shrink-0 object-contain"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                )}
                <span className="truncate">
                  {resolvedSet.setName}
                  {resolvedSet.setCode &&
                  resolvedSet.isResolved &&
                  resolvedSet.setName.toUpperCase() !== resolvedSet.setCode.toUpperCase() ? (
                    <span className="ml-1 text-[11px] font-normal text-slate-500">
                      ({resolvedSet.setCode})
                    </span>
                  ) : null}
                </span>
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: 'card_number',
      header: 'Card #',
      accessor: (r) => r.result.collectorNumber ?? '',
      sortValue: (r) => r.result.collectorNumber ?? '',
      render: (row) => {
        const isEditing = editingCell?.rowId === row.id && editingCell.col === 'card_number';
        return (
          <div
            onClick={() => {
              setActiveRowId(row.id);
              setActiveCol('card_number');
              setEditingCell({rowId: row.id, col: 'card_number'});
            }}
            className={`min-w-[84px] p-1 cursor-text ${cellFocusRing(row.id, 'card_number')}`}
          >
            {isEditing ? (
              <input
                type="text"
                autoFocus
                aria-label={`Card number for ${row.result.cardName}`}
                value={row.result.collectorNumber ?? ''}
                onChange={(e) =>
                  updateRow(row.id, (cur) => ({
                    ...cur,
                    result: {...cur.result, collectorNumber: e.target.value || null},
                  }))
                }
                onBlur={() => setEditingCell(null)}
                className="w-24 rounded-lg border border-emerald-500 bg-white px-2 py-1 text-xs tabular-nums font-medium text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              />
            ) : (
              <span className="text-xs font-medium tabular-nums text-slate-700 whitespace-nowrap">
                {row.result.collectorNumber ? `#${row.result.collectorNumber}` : '—'}
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: 'rarity',
      header: 'Rarity',
      accessor: (r) => r.result.rarity ?? '',
      sortValue: (r) => r.result.rarity ?? '',
      render: (row) =>
        isRowPhasePending(row.rowPhase) && !row.result.rarity ? (
          <div className="min-w-[120px] p-1.5">
            <div className="h-4 w-20 rounded bg-slate-200/80 motion-safe:animate-pulse" />
          </div>
        ) : (
          <div
            onClick={() => {
              setActiveRowId(row.id);
              setActiveCol('rarity');
            }}
            className={`min-w-[120px] p-0.5 ${cellFocusRing(row.id, 'rarity')}`}
          >
            <PortalSelect
              borderless
              value={formatRarityDisplayLabel(row.result.rarity) ?? ''}
              options={raritySelectOptions}
              ariaLabel={`Rarity for ${row.result.cardName}`}
              placeholder="Rarity"
              openSignal={dropdownOpenSignal[`${row.id}:rarity`]}
              onChange={(val) =>
                updateRow(
                  row.id,
                  (cur) => ({...cur, result: {...cur.result, rarity: val || null}}),
                  `Rarity → ${val}`,
                )
              }
              className="w-full"
            />
            {isYugiohGame(row.result.game) &&
              (() => {
                const pill = formatYugiohRarityEditionPill({
                  rarity: row.result.rarity,
                  hintText: row.result.diagnosticReason ?? '',
                });
                return pill ? (
                  <div className="mt-1 px-0.5">
                    <span className="inline-flex items-center rounded-md border border-orange-200/80 bg-orange-50/70 px-1.5 py-0.5 text-[10px] font-semibold text-orange-800 whitespace-nowrap">
                      {pill}
                    </span>
                  </div>
                ) : null;
              })()}
            {isDigimonGame(row.result.game) &&
              (() => {
                const pill = formatDigimonRarityAltArtPill({
                  rarity: row.result.rarity,
                  finish: row.result.finish,
                  hintText: row.result.diagnosticReason ?? '',
                });
                return pill ? (
                  <div className="mt-1 px-0.5">
                    <span className="inline-flex items-center rounded-md border border-cyan-200/80 bg-cyan-50/70 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-800 whitespace-nowrap">
                      {pill}
                    </span>
                  </div>
                ) : null;
              })()}
            {isOnePieceGame(row.result.game) &&
              (() => {
                const pill = formatOnePieceRarityPill(
                  row.result.rarity,
                  row.result.diagnosticReason ?? '',
                );
                return pill ? (
                  <div className="mt-1 px-0.5">
                    <span className="inline-flex items-center rounded-md border border-rose-200/80 bg-rose-50/70 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 whitespace-nowrap">
                      {pill}
                    </span>
                  </div>
                ) : null;
              })()}
            {isDbsGame(row.result.game) &&
              (() => {
                const pill = formatDbsRarityPill({
                  rarity: row.result.rarity,
                  finish: row.result.finish,
                  hintText: row.result.diagnosticReason ?? '',
                });
                return pill ? (
                  <div className="mt-1 px-0.5">
                    <span className="inline-flex items-center rounded-md border border-sky-200/80 bg-sky-50/70 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800 whitespace-nowrap">
                      {pill}
                    </span>
                  </div>
                ) : null;
              })()}
            {isFabGame(row.result.game) &&
              (() => {
                const pill = formatFabTraitPill({
                  cardName: row.result.cardName,
                  finish: row.result.finish,
                  notes: row.result.diagnosticReason,
                  foilCueDescription: row.result.identifiersRead?.foilCueDescription,
                  rarityIndicatorDescription: row.result.identifiersRead?.rarityIndicatorDescription,
                  setSymbolDescription: row.result.identifiersRead?.setSymbolDescription,
                });
                return pill ? (
                  <div className="mt-1 px-0.5">
                    <span className="inline-flex items-center rounded-md border border-amber-200/80 bg-amber-50/70 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 whitespace-nowrap">
                      {pill}
                    </span>
                  </div>
                ) : null;
              })()}
            {isNarutoGame(row.result.game) &&
              (() => {
                const pill = formatNarutoRarityFoilPill({
                  rarity: row.result.rarity,
                  finish: row.result.finish,
                  hintText: `${row.result.diagnosticReason ?? ''} ${row.result.identifiersRead?.foilCueDescription ?? ''} ${row.result.identifiersRead?.rarityIndicatorDescription ?? ''}`,
                });
                return pill ? (
                  <div className="mt-1 px-0.5">
                    <span className="inline-flex items-center rounded-md border border-amber-300/80 bg-amber-50/80 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 whitespace-nowrap">
                      {pill}
                    </span>
                  </div>
                ) : null;
              })()}
          </div>
        ),
    },
    {
      id: 'finish',
      header: 'Finish',
      accessor: (r) => FINISH_LABELS[r.result.finish],
      render: (row) =>
        isRowPhasePending(row.rowPhase) &&
        (row.rowPhase === 'queued' || row.rowPhase === 'scanning') ? (
          <div className="min-w-[170px] p-1.5">
            <div className="h-4 w-24 rounded bg-slate-200/80 motion-safe:animate-pulse" />
          </div>
        ) : (
          <div
            onClick={() => {
              setActiveRowId(row.id);
              setActiveCol('finish');
            }}
            className={`min-w-[130px] space-y-1 p-0.5 ${cellFocusRing(row.id, 'finish')}`}
          >
          <FinishPicker
            usePortal
            borderless
            value={row.result.finish}
            allowedFinishes={row.result.allowedFinishes}
            autoLocked={row.result.autoLocked}
            needsFinishReview={row.result.needsFinishReview}
            openSignal={dropdownOpenSignal[`${row.id}:finish`]}
            onSelect={(finish) => handleSelectFinish(row.id, finish)}
          />
          {activeRowId === row.id && activeCol === 'finish' && (
            <InlineBulkApplyFooter
              selectedCount={selectedCount}
              filteredCount={latestFilteredQueueRef.current.length}
              onApplySelected={() =>
                void handleBulkApplyScanning(
                  {
                    field: 'finish',
                    value: row.result.finish,
                    pricingMode: 'flat',
                    targetScope: 'selected',
                  },
                  latestFilteredQueueRef.current,
                )
              }
              onApplyAllFiltered={() =>
                void handleBulkApplyScanning(
                  {
                    field: 'finish',
                    value: row.result.finish,
                    pricingMode: 'flat',
                    targetScope: 'all_filtered',
                  },
                  latestFilteredQueueRef.current,
                )
              }
            />
          )}
          <InlineSavedCheck visible={Boolean(savedRowIds[row.id])} label="Saved" />
        </div>
        ),
    },
    {
      id: 'year',
      header: 'Year',
      defaultVisible: false,
      sortValue: (r) => r.result.year ?? 0,
      sortType: 'number',
      align: 'right',
      render: (row) => {
        const isEditing = editingCell?.rowId === row.id && editingCell.col === 'year';
        return (
          <div
            onClick={(e) => {
              e.stopPropagation();
              setActiveRowId(row.id);
              setActiveCol('year');
              setEditingCell({rowId: row.id, col: 'year'});
            }}
            className={`min-w-[70px] p-1 text-right cursor-text ${cellFocusRing(row.id, 'year')}`}
          >
            {isEditing ? (
              <CommitNumberInput
                integer
                min={1990}
                autoFocus
                value={row.result.year ?? new Date().getFullYear()}
                onCommit={(nextYear) => {
                  updateRow(row.id, (cur) => ({
                    ...cur,
                    result: {...cur.result, year: nextYear},
                  }));
                  setEditingCell(null);
                }}
                onBlur={() => setEditingCell(null)}
                className="w-16 rounded-lg border border-emerald-500 bg-white px-2 py-1 text-right text-xs tabular-nums font-medium text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              />
            ) : (
              <span className="text-xs font-medium tabular-nums text-slate-700 whitespace-nowrap">
                {row.result.year ?? '—'}
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: 'language',
      header: 'Language',
      defaultVisible: false,
      accessor: (r) => normalizeLanguage(r.result.language),
      sortValue: (r) => normalizeLanguage(r.result.language),
      render: (row) => {
        const lang = normalizeLanguage(row.result.language);
        const uncertain = isLanguageUncertain(lang, row.result.languageConfidence);
        return (
          <div
            onClick={(e) => {
              e.stopPropagation();
              setActiveRowId(row.id);
              setActiveCol('language');
            }}
            className={`min-w-[96px] p-0.5 flex items-center gap-1.5 ${cellFocusRing(row.id, 'language')}`}
          >
            <PortalSelect
              borderless
              value={lang}
              options={CARD_LANGUAGE_OPTIONS}
              ariaLabel={`Language for ${row.result.cardName}`}
              onChange={(val) =>
                updateRow(
                  row.id,
                  (cur) => ({
                    ...cur,
                    result: {
                      ...cur.result,
                      language: val,
                      languageConfidence: 100,
                    },
                  }),
                  'Language saved',
                )
              }
              className="w-full"
            />
            {uncertain && (
              <span
                title="Language uncertain — double-check card text"
                className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
              />
            )}
          </div>
        );
      },
    },
    {
      id: 'bin_slot',
      header: 'Bin / Slot',
      accessor: (r) => {
        const loc = workspace.storageLocations.find((l) => l.id === r.destinationLocationId);
        return loc ? `${loc.prefix} ${loc.name}` : 'Unassigned';
      },
      sortValue: (r) => {
        const loc = workspace.storageLocations.find((l) => l.id === r.destinationLocationId);
        return loc?.prefix ?? 'ZZZ';
      },
      render: (row) => {
        const targetLoc =
          workspace.storageLocations.find((l) => l.id === row.destinationLocationId) ??
          workspace.storageLocations.find((l) => l.id === defaultDestinationId);
        const nextPos = targetLoc
          ? (targetLoc.current_slot_count ?? targetLoc.last_sequence_num ?? 0) + 1
          : null;
        return (
          <div
            onClick={(e) => {
              e.stopPropagation();
              setActiveRowId(row.id);
            }}
            className="min-w-[140px] space-y-0.5 p-0.5"
          >
            <PortalSelect
              borderless
              value={row.destinationLocationId ?? ''}
              options={[
                {value: '', label: targetLoc ? `${targetLoc.prefix} (Default)` : 'Unassigned'},
                ...locationSelectOptions,
              ]}
              ariaLabel={`Bin / Slot for ${row.result.cardName}`}
              onChange={(val) =>
                updateRow(
                  row.id,
                  (cur) => ({...cur, destinationLocationId: val || null}),
                  val ? 'Bin reassigned' : 'Using default batch',
                )
              }
              className="w-full"
            />
            {targetLoc && nextPos !== null && (
              <div className="px-1 text-[10px] font-semibold tabular-nums text-slate-500">
                {targetLoc.prefix} · #{String(nextPos).padStart(3, '0')}
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: 'est_market_price',
      header: 'Est. Market Price',
      sortValue: (r) => r.result.marketPrice ?? -1,
      sortType: 'number',
      align: 'right',
      render: (row) => {
        const rawUsd =
          typeof row.result.marketPrice === 'number' && row.result.marketPrice > 0
            ? row.result.marketPrice
            : null;
        const displayAmount =
          rawUsd !== null
            ? (convertAmount(rawUsd, 'USD', currency, currencyCtx.fxRates, currencyCtx.fxBufferPct) ?? rawUsd)
            : null;
        const isEnRef = Boolean(
          row.result.isEnRefPrice ||
            row.result.marketQuote?.is_en_ref ||
            row.scanMeta?.isEnRefPrice,
        );
        if (isRowPhasePending(row.rowPhase) && rawUsd === null) {
          return (
            <div className="min-w-[115px] flex flex-col items-end justify-center gap-1 py-1">
              <div className="h-4 w-16 rounded bg-slate-200/80 motion-safe:animate-pulse" />
              {row.rowPhase === 'verifying' && (
                <span className="text-[10px] font-medium text-slate-500">Fetching price…</span>
              )}
            </div>
          );
        }
        return (
          <div className="min-w-[115px]">
            <MarketPriceCell
              amount={displayAmount}
              currency={currency}
              usdFormatted={rawUsd !== null && currency !== 'USD' ? formatMoney(rawUsd, 'USD') : null}
              showUsdSubLabel={currency !== 'USD'}
              sourceTooltip={
                isEnRef
                  ? 'English counterpart market price reference (EN ref)'
                  : row.scanMeta?.catalogMatched
                    ? 'Catalog verified market price'
                    : 'Free catalog market price'
              }
            />
            {isEnRef && rawUsd !== null && (
              <div className="mt-0.5 flex justify-end">
                <span className="inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                  EN ref
                </span>
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: 'actions',
      header: 'Confirm',
      sortable: false,
      hideable: false,
      align: 'right',
      render: (row) => {
        if (isRowPhasePending(row.rowPhase)) {
          const phaseLabel =
            row.rowPhase === 'queued'
              ? 'Queued'
              : row.rowPhase === 'verifying'
                ? 'Verifying…'
                : row.rowPhase === 'retrying'
                  ? 'Retrying…'
                  : 'Scanning…';
          return (
            <div className="inline-flex items-center justify-end gap-2 whitespace-nowrap">
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                {phaseLabel}
              </span>
            </div>
          );
        }
        if (row.rowPhase === 'failed') {
          return (
            <div className="inline-flex items-center justify-end gap-2 whitespace-nowrap">
              {row.sourceFile && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleRetryRow(row.id);
                  }}
                  className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100 motion-safe:transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Retry</span>
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRemoveRowWithUndo(row.id);
                }}
                title="Remove card"
                aria-label={`Remove ${row.result.cardName}`}
                className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600 motion-safe:transition-colors"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          );
        }
        const confPct = Math.round(row.result.confidence * 100);
        const needsReview = isRowNeedsReview(row);
        return (
          <div className="inline-flex items-center justify-end gap-2 whitespace-nowrap">
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                needsReview
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-700'
              }`}
            >
              {confPct}%
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleConfirmRowAndAdvance(row.id);
              }}
              title="Confirm & mark reviewed (C)"
              aria-label={`Confirm ${row.result.cardName}`}
              className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 motion-safe:transition-colors"
            >
              <Check className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleRemoveRowWithUndo(row.id);
              }}
              title="Remove card"
              aria-label={`Remove ${row.result.cardName}`}
              className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] items-center justify-center rounded-xl text-slate-400 hover:bg-red-50 hover:text-red-600 motion-safe:transition-colors"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        );
      },
    },
  ];

  const closeSessionModal = closeModalSession ? (
    <div
      ref={closeDialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[1px] p-4 outline-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="close-session-title"
      onClick={() => !closingBusy && setCloseModalSession(null)}
    >
      <div
        className="animate-modal-in flex max-h-[100dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 bg-white px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
              <AlertTriangle className="h-4 w-4" />
            </span>
            <div>
              <h3 id="close-session-title" className="text-base font-bold text-slate-900">
                End &ldquo;{closeModalSession.session.name}&rdquo;?
              </h3>
              <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                You still have {closeModalSession.unaddedItems.length}{' '}
                {closeModalSession.unaddedItems.length === 1 ? 'scanned card' : 'scanned cards'}{' '}
                not added to inventory.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={closingBusy}
            onClick={() => setCloseModalSession(null)}
            aria-label="Close modal"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 sm:min-h-[36px] sm:min-w-[36px]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4 space-y-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-600 leading-relaxed">
          Ending the session moves it to <strong>Scan History</strong> and expires any active mobile QR link. Unadded cards are kept safely in history if you ever want to reopen this stack.
        </div>

        {closeModalSession.readyItems.length > 0 && (
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Inventory Location
            </label>
            <PortalSelect
              value={defaultDestinationId}
              options={locationSelectOptions}
              ariaLabel="Inventory location for added cards"
              placeholder={
                locationSelectOptions.length > 0
                  ? 'Select Inventory Location'
                  : 'No locations created yet'
              }
              onChange={setDefaultDestinationId}
              className="w-full"
            />
            {locationSelectOptions.length === 0 && (
              <p className="text-[11px] text-slate-500">
                No storage locations found. Cards will be added unassigned — you can create boxes in <strong>Locations</strong>.
              </p>
            )}
          </div>
        )}

        </div>

        <div className="flex shrink-0 flex-col gap-2 border-t border-slate-200 bg-white px-6 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            disabled={closingBusy}
            onClick={() =>
              void executeCloseSession(closeModalSession.session, 'manual_end', true)
            }
            className="min-h-[44px] rounded-xl border border-red-200 bg-white px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 motion-safe:transition-colors"
          >
            End Session Anyway
          </button>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <button
              type="button"
              disabled={closingBusy}
              onClick={() => setCloseModalSession(null)}
              className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors"
            >
              Keep Scanning
            </button>
            <button
              type="button"
              disabled={closingBusy || closeModalSession.readyItems.length === 0}
              onClick={async () => {
                const ready = closeModalSession.readyItems.map((q) => ({
                  ...q,
                  destinationLocationId: defaultDestinationId || q.destinationLocationId || null,
                }));
                if (ready.length === 0) {
                  return;
                }
                setClosingBusy(true);
                try {
                  await onCommitScanQueue(ready);
                  if (closeModalSession.readyItems.length === closeModalSession.unaddedItems.length) {
                    await executeCloseSession(closeModalSession.session, 'completed', false);
                  } else {
                    await executeCloseSession(closeModalSession.session, 'manual_end', true);
                  }
                } catch (err) {
                  pushToast({
                    tone: 'error',
                    title: 'Could not add cards and close session',
                    description: err instanceof Error ? err.message : 'Please try again.',
                  });
                } finally {
                  setClosingBusy(false);
                }
              }}
              className="min-h-[44px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 motion-safe:transition-colors"
            >
              Add Ready Cards &amp; Close ({closeModalSession.readyItems.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  ) : null;

  // --- 1. Session Landing Hub (when no active session selected) ---
  if (!activeSession) {
    if (showSorterPanel) {
      return (
        <div className="space-y-4 animate-page-enter">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
            <button
              type="button"
              onClick={() => setShowSorterPanel(false)}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back to Scan Sessions</span>
            </button>
            <span className="text-xs font-semibold text-slate-500">
              Hardware Sorter &amp; USB Camera Setup
            </span>
          </div>
          <SorterBridgePanel
            workspace={workspace}
            onCreateSorterDevice={onCreateSorterDevice}
            onToggleSorterDevice={onToggleSorterDevice}
            onDeleteSorterDevice={onDeleteSorterDevice}
            onStageHardwareScan={handleStageFromBridge}
          />
        </div>
      );
    }

    const {activeSessions, emptyDraftSessions} = partitionOpenSessions(
      workspace.scanSessions,
      workspace.scanItems,
    );
    const activeSorterCount = workspace.sorterDevices.filter((d) => d.is_active).length;
    const billingRecord = resolveWorkspaceBillingRecord(workspace);

    const commitHubRename = (sess: ScanSession) => {
      const trimmed = renamingHubSessionValue.trim();
      setRenamingHubSessionId(null);
      if (trimmed && trimmed !== sess.name && onUpdateSession) {
        void onUpdateSession({
          ...sess,
          name: trimmed,
          updated_at: new Date().toISOString(),
        });
      }
    };

    const renderSessionRow = (entry: PartitionedSessionEntry, isPrimaryTop: boolean) => {
      const {session: sess, summary} = entry;
      const isMobile = Boolean(sess.mobile_token_hash);
      const displayName = formatSessionDisplayName(sess);
      const isRenaming = renamingHubSessionId === sess.id;
      const updatedDate = new Date(sess.updated_at);
      const updatedTimeLabel = Number.isNaN(updatedDate.getTime())
        ? ''
        : `${updatedDate.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
          })} · ${updatedDate.toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
          })}`;
      const formattedBatchValue =
        summary.totalEstimatedUsd > 0
          ? formatMoney(
              convertAmount(
                summary.totalEstimatedUsd,
                'USD',
                currency,
                currencyCtx.fxRates,
                currencyCtx.fxBufferPct,
              ),
              currency,
            )
          : null;

      return (
        <div
          key={sess.id}
          className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 hover:bg-slate-50/70 motion-safe:transition-colors"
        >
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            {summary.thumbnails.length > 0 && (
              <div
                className="hidden sm:flex shrink-0 items-center -space-x-2 pt-0.5"
                aria-label="Batch card previews"
              >
                {summary.thumbnails.map((thumb) => {
                  const isBroken =
                    !thumb.imageUrl ||
                    /^data:/i.test(thumb.imageUrl) ||
                    failedSessionThumbIds.has(thumb.id);
                  return (
                    <div
                      key={thumb.id}
                      title={thumb.title}
                      className="h-10 w-7 overflow-hidden rounded-md border border-slate-200 bg-slate-100 shadow-2xs ring-2 ring-white flex items-center justify-center shrink-0"
                    >
                      {isBroken ? (
                        <ImageOff className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      ) : (
                        <img
                          src={thumb.imageUrl}
                          alt={thumb.title}
                          onError={() =>
                            setFailedSessionThumbIds((prev) => {
                              const next = new Set(prev);
                              next.add(thumb.id);
                              return next;
                            })
                          }
                          className="h-full w-full object-cover"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {isRenaming ? (
                  <input
                    type="text"
                    autoFocus
                    value={renamingHubSessionValue}
                    onChange={(e) => setRenamingHubSessionValue(e.target.value)}
                    onBlur={() => commitHubRename(sess)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitHubRename(sess);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setRenamingHubSessionId(null);
                      }
                    }}
                    aria-label="Rename scan session"
                    className="min-w-[200px] rounded-lg border border-emerald-500 bg-white px-2.5 py-1 text-sm font-bold text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  />
                ) : (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate text-sm font-bold text-slate-900">
                      {displayName}
                    </span>
                    {onUpdateSession && (
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingHubSessionId(sess.id);
                          setRenamingHubSessionValue(displayName);
                        }}
                        title="Rename session"
                        aria-label={`Rename ${displayName}`}
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 motion-safe:transition-colors"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}

                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    isMobile
                      ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 bg-slate-100 text-slate-700'
                  }`}
                >
                  {isMobile ? (
                    <Smartphone className="h-3 w-3" />
                  ) : (
                    <MonitorUp className="h-3 w-3" />
                  )}
                  <span>{isMobile ? 'Mobile QR' : 'Computer Upload'}</span>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 tabular-nums">
                <span>{summary.scannedTotal} scanned</span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    summary.needReviewCount > 0 ? 'font-semibold text-amber-700' : undefined
                  }
                >
                  {summary.needReviewCount} need review
                </span>
                {summary.gameBreakdown.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-600">
                      {summary.gameBreakdown
                        .map((g) => `${g.game} (${g.count})`)
                        .join(', ')}
                    </span>
                  </>
                )}
                {formattedBatchValue && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-emerald-700">
                      ~{formattedBatchValue} est.
                    </span>
                  </>
                )}
                {updatedTimeLabel && !displayName.includes(updatedTimeLabel) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Updated {updatedTimeLabel}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openSession(sess.id, isMobile ? 'mobile' : 'computer')}
              className={
                isPrimaryTop
                  ? 'inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap motion-safe:transition-colors'
                  : 'inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:border-emerald-400 hover:bg-emerald-50/40 hover:text-emerald-700 whitespace-nowrap motion-safe:transition-colors'
              }
            >
              <span>Resume Session</span>
            </button>
            <button
              type="button"
              onClick={() => requestCloseSession(sess)}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap motion-safe:transition-colors"
            >
              <span>End</span>
            </button>
          </div>
        </div>
      );
    };

    const recentClosedSessions = getClosedSessions(workspace.scanSessions).slice(0, 3);

    const renderDraftsManager = () => {
      if (emptyDraftSessions.length === 0) return null;
      return (
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setShowEmptyDrafts((v) => !v)}
            aria-expanded={showEmptyDrafts}
            aria-haspopup="dialog"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 motion-safe:transition-colors"
          >
            Manage drafts ({emptyDraftSessions.length})
            <ChevronDown
              className={`h-3.5 w-3.5 motion-safe:transition-transform motion-safe:duration-150 ${
                showEmptyDrafts ? 'rotate-180' : ''
              }`}
            />
          </button>
          {showEmptyDrafts && (
            <div
              role="dialog"
              aria-label="Manage empty drafts"
              className="absolute right-0 top-full z-40 mt-1.5 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
            >
              <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
                <span className="text-xs font-semibold text-slate-900">
                  Empty drafts ({emptyDraftSessions.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowEmptyDrafts(false)}
                  aria-label="Close drafts menu"
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto">
                {emptyDraftSessions.map((entry) => (
                  <div
                    key={entry.session.id}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                  >
                    <span className="min-w-0 truncate text-xs text-slate-700">
                      {formatSessionDisplayName(entry.session)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowEmptyDrafts(false);
                        openSession(
                          entry.session.id,
                          entry.session.mobile_token_hash ? 'mobile' : 'computer',
                        );
                      }}
                      className="shrink-0 rounded-md px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50"
                    >
                      Open
                    </button>
                  </div>
                ))}
              </div>
              {onDeleteSession && (
                <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-3 py-2">
                  {confirmClearEmptyDrafts ? (
                    <>
                      <button
                        type="button"
                        disabled={clearingEmptyDrafts}
                        onClick={() => setConfirmClearEmptyDrafts(false)}
                        className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:text-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={clearingEmptyDrafts}
                        onClick={async () => {
                          setClearingEmptyDrafts(true);
                          try {
                            for (const entry of emptyDraftSessions) {
                              await onDeleteSession(entry.session.id);
                            }
                            setConfirmClearEmptyDrafts(false);
                            setShowEmptyDrafts(false);
                            pushToast({
                              tone: 'success',
                              title: `Cleared ${emptyDraftSessions.length} empty ${emptyDraftSessions.length === 1 ? 'draft' : 'drafts'}`,
                            });
                          } catch (err) {
                            pushToast({
                              tone: 'error',
                              title: 'Could not clear empty drafts',
                              description:
                                err instanceof Error ? err.message : 'Please try again.',
                            });
                          } finally {
                            setClearingEmptyDrafts(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
                      >
                        {clearingEmptyDrafts && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        Confirm clear ({emptyDraftSessions.length})
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearEmptyDrafts(true)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-rose-50 hover:text-rose-600 motion-safe:transition-colors"
                    >
                      <Trash2 className="h-3 w-3" />
                      Clear empty drafts
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      );
    };

    return (
      <div className="space-y-6 animate-page-enter">
        <ScanQuotaBanner
          billing={billingRecord}
          compact
          onBuyScanPack={onBuyScanPack ? () => void onBuyScanPack() : undefined}
          onUpgradePlan={onOpenPricing}
        />
        {/* Card 1: Start New Scan Session */}
        <div className="rounded-2xl border border-emerald-200/90 bg-gradient-to-br from-white via-emerald-50/25 to-white p-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-5">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
              <Plus className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-base font-bold text-slate-900">Start New Scan Session</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Create a fresh scanning batch using your computer files, phone camera, or connected sorter.
              </p>
            </div>
          </div>

          <div className="animate-page-enter">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
                <button
                  type="button"
                  disabled={startingSessionMethod !== null}
                  onClick={() => void handleStartNewSession('computer')}
                  className="group h-full flex min-h-[112px] items-start gap-4 rounded-2xl border border-slate-200 bg-white p-5 text-left hover:border-emerald-300 hover:bg-emerald-50/20 hover:shadow-md disabled:opacity-60 disabled:cursor-wait focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 group-hover:bg-emerald-600 group-hover:text-white motion-safe:transition-colors">
                    {startingSessionMethod === 'computer' ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <MonitorUp className="h-5 w-5" />
                    )}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col justify-between gap-3 self-stretch">
                    <div>
                      <div className="text-sm font-bold text-slate-900">
                        {startingSessionMethod === 'computer'
                          ? 'Starting Scan Session…'
                          : 'Upload Images via Computer'}
                      </div>
                      <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                        Drag and drop card photos or select a batch from your desktop or scanner folder.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 motion-safe:transition-all motion-safe:duration-150 group-hover:gap-2">
                      Select Files <span aria-hidden="true">→</span>
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={startingSessionMethod !== null}
                  onClick={() => void handleStartNewSession('mobile')}
                  className="group h-full flex min-h-[112px] items-start gap-4 rounded-2xl border border-slate-200 bg-white p-5 text-left hover:border-emerald-300 hover:bg-emerald-50/20 hover:shadow-md disabled:opacity-60 disabled:cursor-wait focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 group-hover:bg-emerald-600 group-hover:text-white motion-safe:transition-colors">
                    {startingSessionMethod === 'mobile' ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <Smartphone className="h-5 w-5" />
                    )}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col justify-between gap-3 self-stretch">
                    <div>
                      <div className="text-sm font-bold text-slate-900">
                        {startingSessionMethod === 'mobile'
                          ? 'Starting Mobile Session…'
                          : 'Scan and Upload with Mobile'}
                      </div>
                      <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                        Pair your phone via QR code and watch cards stream live into this session.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 motion-safe:transition-all motion-safe:duration-150 group-hover:gap-2">
                      Show QR Code <span aria-hidden="true">→</span>
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setShowSorterPanel(true)}
                  className="group h-full flex min-h-[112px] items-start gap-4 rounded-2xl border border-slate-200 bg-white p-5 text-left hover:border-emerald-300 hover:bg-emerald-50/20 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700 group-hover:bg-emerald-600 group-hover:text-white motion-safe:transition-colors">
                    <Camera className="h-5 w-5" />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col justify-between gap-3 self-stretch">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">
                          Physical Sorter &amp; USB Camera
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                            activeSorterCount > 0
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 text-slate-500 border border-slate-200/80'
                          }`}
                        >
                          {activeSorterCount > 0 ? `${activeSorterCount} active` : 'Not connected'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                        Stream live captures from a connected tabletop sorter or USB camera bridge.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 motion-safe:transition-all motion-safe:duration-150 group-hover:gap-2">
                      Connect Sorter <span aria-hidden="true">→</span>
                    </span>
                  </div>
                </button>
              </div>
            </div>
        </div>

        {/* Card 2: Continue Previous Scan Session */}
        {activeSessions.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
                  <History className="h-4 w-4" />
                </span>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                  <h3 className="text-sm font-bold text-slate-900">
                    Continue Previous Scan Session
                  </h3>
                  <span className="text-xs text-slate-500">No active sessions</span>
                </div>
              </div>
              {renderDraftsManager()}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setResumeExpanded((v) => !v)}
                className="flex min-w-0 flex-1 items-center justify-between gap-4 text-left"
              >
                <div className="flex items-center gap-3.5">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-slate-700">
                    <History className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Continue Previous Scan Session
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Pick up where you left off on open or unfinished batches ({activeSessions.length} active).
                    </p>
                  </div>
                </div>
                <ChevronDown
                  className={`h-5 w-5 shrink-0 text-slate-400 motion-safe:transition-transform motion-safe:duration-200 ${
                    resumeExpanded ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {renderDraftsManager()}
            </div>

            {resumeExpanded && (
              <div className="animate-page-enter space-y-3 pt-1">
                <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 overflow-hidden">
                  {activeSessions.map((entry, idx) => renderSessionRow(entry, idx === 0))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Recent Scan History (latest 3 completed batches) */}
        {recentClosedSessions.length > 0 && (
          <section className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Recent Scan History</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Your last {recentClosedSessions.length} completed scan batches.
                </p>
              </div>
              {onViewHistory && (
                <button
                  type="button"
                  onClick={onViewHistory}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 whitespace-nowrap motion-safe:transition-colors"
                >
                  View all <span aria-hidden="true">→</span>
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-100">
              {recentClosedSessions.map((sess) => {
                const when = new Date(sess.closed_at ?? sess.updated_at);
                const whenLabel = Number.isNaN(when.getTime())
                  ? ''
                  : `${when.toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                    })} · ${when.toLocaleTimeString('en-US', {
                      hour: 'numeric',
                      minute: '2-digit',
                    })}`;
                return (
                  <div
                    key={sess.id}
                    className="flex items-center justify-between gap-3 px-5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-900">
                        {formatSessionDisplayName(sess)}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {sess.total_scanned} {sess.total_scanned === 1 ? 'card' : 'cards'}
                        {whenLabel ? ` · ${whenLabel}` : ''}
                      </div>
                    </div>
                    {onViewHistory && (
                      <button
                        type="button"
                        onClick={onViewHistory}
                        className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap motion-safe:transition-colors"
                      >
                        View
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
        {closeSessionModal}
      </div>
    );
  }

  // --- 2. Active Session Workspace ---
  const confirmedCount = queue.filter((r) => !isRowNeedsReview(r)).length;
  const activeBillingRecord = resolveWorkspaceBillingRecord(workspace);

  const viewModeToggle = (
    <div
      role="tablist"
      aria-label="Review layout"
      className="relative grid grid-cols-2 rounded-full bg-slate-100 p-1 shrink-0"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/2)] rounded-full bg-white shadow-xs motion-safe:transition-transform motion-safe:duration-200"
        style={{transform: `translateX(${viewMode === 'table' ? 0 : 100}%)`}}
      />
      <button
        type="button"
        role="tab"
        aria-selected={viewMode === 'table'}
        onClick={() => setViewMode('table')}
        className={`relative z-10 inline-flex min-h-[32px] items-center justify-center gap-1.5 px-3 py-1 text-xs font-semibold whitespace-nowrap ${
          viewMode === 'table' ? 'text-slate-900' : 'text-slate-600'
        }`}
      >
        <Table2 className="h-3.5 w-3.5" />
        <span>Table</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={viewMode === 'card'}
        onClick={() => setViewMode('card')}
        className={`relative z-10 inline-flex min-h-[32px] items-center justify-center gap-1.5 px-3 py-1 text-xs font-semibold whitespace-nowrap ${
          viewMode === 'card' ? 'text-slate-900' : 'text-slate-600'
        }`}
      >
        <LayoutGrid className="h-3.5 w-3.5" />
        <span>Single Card</span>
      </button>
    </div>
  );

  return (
    <div className="space-y-5 animate-page-enter">
      <ScanQuotaBanner
        billing={activeBillingRecord}
        compact
        onBuyScanPack={onBuyScanPack ? () => void onBuyScanPack() : undefined}
        onUpgradePlan={onOpenPricing}
      />
      {/* Compact Single-Row Session Header */}
      <div className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={exitToHub}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>All Sessions</span>
            </button>

            <input
              type="text"
              value={editingSessionName}
              onChange={(e) => setEditingSessionName(e.target.value)}
              onBlur={() => {
                const trimmed = editingSessionName.trim();
                if (trimmed && trimmed !== activeSession.name && onUpdateSession) {
                  void onUpdateSession({
                    ...activeSession,
                    name: trimmed,
                    updated_at: new Date().toISOString(),
                  });
                }
              }}
              aria-label="Session title"
              className="min-w-0 w-full sm:w-auto sm:min-w-[240px] rounded-xl border border-transparent bg-slate-50/70 px-3 py-1.5 text-sm font-bold text-slate-900 hover:border-slate-200 focus:border-emerald-600 focus:bg-white focus:outline-none"
            />

            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                activeMethod === 'mobile'
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-slate-100 text-slate-700'
              }`}
            >
              {activeMethod === 'mobile' ? (
                <Smartphone className="h-3 w-3" />
              ) : (
                <MonitorUp className="h-3 w-3" />
              )}
              <span>{activeMethod === 'mobile' ? 'Mobile QR' : 'Computer'}</span>
            </span>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                realtimeStatus === 'live'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-amber-200 bg-amber-50 text-amber-700'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  realtimeStatus === 'live' ? 'bg-emerald-500' : 'bg-amber-500 motion-safe:animate-pulse'
                }`}
              />
              <span>{realtimeStatus === 'live' ? 'Live' : 'Reconnecting...'}</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => requestCloseSession(activeSession)}
              className="inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap motion-safe:transition-colors"
            >
              <span>End Session</span>
            </button>
            <button
              type="button"
              disabled={committing || commitTargetCount === 0}
              onClick={openCommitModal}
              title="Add directly to Inventory — skips Scan & Sift bins"
              className={`inline-flex min-h-[44px] sm:min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                commitTargetCount > 0 && !committing
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs'
                  : 'border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Check className="h-4 w-4" />
              <span>
                {committing
                  ? 'Adding...'
                  : selectedCount > 0
                    ? `Add directly to Inventory (${selectedCount})`
                    : `Add Ready directly to Inventory (${readyToCommitCount})`}
              </span>
            </button>
          </div>
        </div>

        {/* Compact Single-Row Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleFilesSelected}
              className="hidden"
            />
            {FEATURES.usbCameraEnabled && (
              <button
                type="button"
                onClick={() => setUsbCameraOpen((v) => !v)}
                aria-pressed={usbCameraOpen}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                  usbCameraOpen
                    ? 'border-emerald-500 bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Camera className="h-3.5 w-3.5" />
                <span>{usbCameraOpen ? 'USB Camera On' : 'USB Camera'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void openPairingModal(activeSession.id)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
            >
              <QrCode className="h-3.5 w-3.5" />
              <span>Pair Phone / QR Code</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{busy ? 'Scanning…' : 'Upload Photos'}</span>
            </button>
            {(busy || statusMessage) && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 tabular-nums"
              >
                {statusMessage || `Scanning ${queue.filter((q) => !isRowPhasePending(q.rowPhase)).length}/${queue.length}`}
              </span>
            )}
          </div>

          <div className="relative flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setBatchSetupOpen((v) => !v)}
              aria-expanded={batchSetupOpen}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                batchSetupOpen || defaultDestinationId || hintGame || hintSet || hintLanguage
                  ? 'border-emerald-300 bg-emerald-50/70 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>Batch Setup</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-slate-400 motion-safe:transition-transform ${
                  batchSetupOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            <button
              type="button"
              onClick={() => setShortcutSheetOpen(true)}
              title="Keyboard shortcuts & inline editing tips"
              aria-label="Keyboard shortcuts"
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              ?
            </button>
            {lastCommittedItemsCount > 0 && onOpenBulkListing && (
              <button
                type="button"
                onClick={() => {
                  const recent = workspace.inventoryItems.slice(0, lastCommittedItemsCount);
                  if (recent.length > 0) {
                    onOpenBulkListing(recent);
                    setLastCommittedItemsCount(0);
                  }
                }}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
              >
                <span>List {lastCommittedItemsCount} Ready Cards →</span>
              </button>
            )}

            {batchSetupOpen && (
              <div className="absolute right-0 top-full z-40 mt-2 w-[320px] sm:w-[360px] rounded-2xl border border-slate-200 bg-white p-4 shadow-xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">Batch Setup</span>
                  <button
                    type="button"
                    onClick={() => setBatchSetupOpen(false)}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-700"
                  >
                    Done
                  </button>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Target Batch / Location (Auto-Roll)
                  </label>
                  <PortalSelect
                    value={defaultDestinationId}
                    options={locationSelectOptions}
                    ariaLabel="Session default inventory location"
                    placeholder={locationSelectOptions.length > 0 ? 'Select Location' : 'No locations yet'}
                    onChange={setDefaultDestinationId}
                    className="w-full"
                  />
                  {(() => {
                    const activeLoc = workspace.storageLocations.find(
                      (l) => l.id === defaultDestinationId,
                    );
                    if (!activeLoc) return null;
                    const assign = assignNextChaosSlot({
                      targetLocation: activeLoc,
                      allLocations: workspace.storageLocations,
                    });
                    const cap = activeLoc.slot_capacity ?? activeLoc.max_capacity;
                    const used = activeLoc.current_slot_count ?? activeLoc.last_sequence_num ?? 0;
                    return (
                      <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] space-y-1.5">
                        <div className="flex items-center justify-between gap-2 tabular-nums">
                          <span className="font-semibold text-slate-700 truncate">
                            {assign.rolledOverFromId
                              ? `Auto-roll → ${assign.location.name}`
                              : activeLoc.name}
                          </span>
                          <span className="font-semibold text-emerald-700">
                            {used}/{cap || '∞'} · Next {assign.internalSku}
                          </span>
                        </div>
                        {assign.needsNewBatchPrompt && assign.suggestedNextBatch && onCreateLocation && (
                          <button
                            type="button"
                            onClick={async () => {
                              const next = assign.suggestedNextBatch!;
                              const createdId = await onCreateLocation({
                                name: next.nextName,
                                prefix: next.nextPrefix,
                                zone: activeLoc.zone || 'pick_face',
                                maxCapacity: cap > 0 ? cap : 120,
                                slotCapacity: cap > 0 ? cap : 120,
                                pickSequence: next.nextPickSequence,
                                nextPrefix: null,
                              });
                              if (createdId) {
                                setDefaultDestinationId(createdId);
                              }
                            }}
                            className="w-full min-h-[32px] rounded-lg bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                          >
                            Create {assign.suggestedNextBatch.nextName} (+10 seq)
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-500">
                    Batch Hints (optional)
                  </label>
                  <PortalSelect
                    value={hintGame}
                    options={[{value: '', label: 'Game: Auto-detect'}, ...gameSelectOptions]}
                    ariaLabel="Optional batch game hint"
                    onChange={setHintGame}
                    className="w-full"
                  />
                  <input
                    type="text"
                    value={hintSet}
                    onChange={(e) => setHintSet(e.target.value)}
                    placeholder="Set: Auto-detect"
                    aria-label="Optional batch set hint"
                    className="h-[34px] w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
                  />
                  <PortalSelect
                    value={hintLanguage}
                    options={[{value: '', label: 'Lang: Auto-detect'}, ...CARD_LANGUAGE_OPTIONS]}
                    ariaLabel="Optional batch language hint"
                    onChange={setHintLanguage}
                    className="w-full"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Slim Single-Line Summary Strip */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/80 bg-white px-4 py-2.5 text-xs shadow-[0_1px_6px_-2px_rgba(15,23,42,0.04)]">
        <button
          type="button"
          onClick={() => setQuickFilter('all')}
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold tabular-nums motion-safe:transition-colors ${
            quickFilter === 'all'
              ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span>{scanKpis.inQueue}</span>
          <span className="font-normal opacity-80">In Queue</span>
        </button>
        <span className="text-slate-300">·</span>
        <button
          type="button"
          onClick={() => setQuickFilter('needs_review')}
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold tabular-nums motion-safe:transition-colors ${
            quickFilter === 'needs_review'
              ? 'bg-amber-600 text-white'
              : 'text-amber-800 bg-amber-50 hover:bg-amber-100'
          }`}
        >
          <span>{scanKpis.needsReview}</span>
          <span>Needs Review</span>
        </button>
        <span className="text-slate-300">·</span>
        <span className="inline-flex items-center gap-1 px-2 py-1 font-semibold tabular-nums text-emerald-700">
          <span>{formatMoney(scanKpis.estMarketValue, currency)}</span>
          <span className="font-normal text-slate-500">Est. Value</span>
        </span>
        <span className="text-slate-300">·</span>
        <button
          type="button"
          onClick={() => setQuickFilter('ready')}
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold tabular-nums motion-safe:transition-colors ${
            quickFilter === 'ready'
              ? 'bg-indigo-600 text-white'
              : 'text-indigo-700 bg-indigo-50 hover:bg-indigo-100'
          }`}
        >
          <span>{scanKpis.readyCount}</span>
          <span>Ready to Confirm</span>
        </button>
      </div>

      {scanError && (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {scanError}
        </div>
      )}

      <DesktopPairingModal
        open={pairingModalOpen}
        session={pairingSession}
        creating={pairingLoading}
        onClose={() => setPairingModalOpen(false)}
        onRegenerate={() => void openPairingModal(activeSession.id)}
      />

      {FEATURES.usbCameraEnabled && (
        <DesktopUsbCameraPanel
          open={usbCameraOpen}
          isPaused={activeSession.status !== 'open'}
          isEndingSession={Boolean(closeModalSession) || closingBusy}
          busy={busy}
          onCaptureFile={(file) => handleFilesArray([file])}
          onClose={() => setUsbCameraOpen(false)}
        />
      )}

      {/* Interactive Empty Session Queue Dropzone */}
      {queue.length === 0 && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDropFiles}
          className={`rounded-2xl border-2 border-dashed p-8 sm:p-10 text-center motion-safe:transition-colors ${
            dragOver
              ? 'border-emerald-500 bg-emerald-50/50'
              : 'border-slate-200 bg-white hover:border-emerald-300'
          }`}
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
            <Upload className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-sm font-bold text-slate-900">
            {busy ? 'Scanning your cards...' : 'Drop card photos here to start scanning'}
          </h3>
          <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
            Upload JPG/PNG/WebP photos from your computer or pair your phone camera via QR code. DeckLedger reads card name, set, finish, and market price automatically.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Upload className="h-4 w-4" />
              <span>{busy ? 'Scanning…' : 'Upload Photos'}</span>
            </button>
            {FEATURES.usbCameraEnabled && (
              <button
                type="button"
                onClick={() => setUsbCameraOpen(true)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Camera className="h-4 w-4 text-emerald-600" />
                <span>Use USB Camera</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void openPairingModal(activeSession.id)}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
            >
              <QrCode className="h-4 w-4" />
              <span>Pair Phone / QR Code</span>
            </button>
          </div>
        </div>
      )}

      {/* Card View vs Table View */}
      {viewMode === 'card' && queue.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-2xs">
            <h2 className="text-sm font-semibold text-slate-900">
              Session Queue ({queue.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {viewModeToggle}
              <button
                type="button"
                disabled={readyToCommitCount === 0}
                onClick={openCommitModal}
                className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                  readyToCommitCount > 0
                    ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    : 'border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                }`}
              >
                <Check className="h-3.5 w-3.5" />
                <span>Confirm Ready ({readyToCommitCount})</span>
              </button>
            </div>
          </div>
          <SingleCardReviewView
          queue={queue}
          activeIndex={cardReviewIndex}
          confirmedCount={confirmedCount}
          categories={categories}
          rarityOptions={rarityList}
          storageLocations={workspace.storageLocations}
          defaultLocationId={defaultDestinationId}
          currency={currency}
          currencyCtx={currencyCtx}
          onSelectIndex={setCardReviewIndex}
          onUpdateRow={(id, updater) => updateRow(id, updater)}
          onSelectFinish={handleSelectFinish}
          onConfirmAndNext={handleConfirmRowAndAdvance}
          onSkipAndNext={() =>
            setCardReviewIndex((i) => (i + 1 < queue.length ? i + 1 : 0))
          }
          onDeleteRow={handleRemoveRowWithUndo}
          onOpenLightbox={setLightboxTarget}
        />
        </div>
      ) : (
        <DataTable
          title={`Session Queue (${queue.length})`}
          rows={filteredQueue}
          columns={
            typeof window !== 'undefined' &&
            new URLSearchParams(window.location.search).get('preview') === 'scanning'
              ? queueColumns.filter((c) => c.id !== 'finish' && c.id !== 'bin_slot')
              : queueColumns
          }
          storageKey="deckledger_scanning_table_v6"
          onDensityChange={setTableDensity}
          getRowId={(row) => row.id}
          renderMobileCard={(row) => renderMobileQueueCard(row)}
          activeRowId={activeRowId}
          flashedRowId={flashedRowId}
          onRowClick={(row) => {
            setActiveRowId(row.id);
            setExpandedIds((prev) => ({...prev, [row.id]: !prev[row.id]}));
          }}
          searchInputRef={searchInputRef}
          onVisibleRowIdsChange={handleVisibleRowIdsChange}
          searchPlaceholder="Search name, set, or #..."
          filters={queueFilters}
          filterLayout="sidebar"
          defaultSideFiltersCollapsed
          compactSidebarHeader
          toolbarRight={
            <div className="flex flex-wrap items-center gap-2">
              {viewModeToggle}
              <button
                type="button"
                disabled={readyToCommitCount === 0}
                onClick={openCommitModal}
                className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap motion-safe:transition-colors ${
                  readyToCommitCount > 0
                    ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    : 'border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                }`}
              >
                <Check className="h-3.5 w-3.5" />
                <span>Confirm Ready ({readyToCommitCount})</span>
              </button>
            </div>
          }
          selection={{
            selectedIds: selectedQueueIds,
            onChangeSelectedIds: (next) =>
              setQueue((prev) =>
                prev.map((item) => ({...item, selected: Boolean(next[item.id])})),
              ),
          }}
          externalActiveFilterCount={quickFilter !== 'all' ? 1 : 0}
          hasExternalFilter={quickFilter !== 'all'}
          onClearExternalFilters={() => setQuickFilter('all')}
          sidebarQuickFilters={
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Queue Status
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    {id: 'all', label: 'All'},
                    {id: 'needs_review', label: 'Needs Review'},
                    {id: 'confirm_printing', label: 'Confirm Printing'},
                    {id: 'needs_finish', label: 'Needs Finish'},
                    {id: 'missing_price', label: 'Missing Price'},
                    {id: 'ready', label: 'Ready to Confirm'},
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setQuickFilter(chip.id)}
                    className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap motion-safe:transition-colors ${
                      quickFilter === chip.id
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>
          }
          renderBulkBar={({filteredRows, totalFilteredCount}) => {
            latestFilteredQueueRef.current = filteredRows;
            return (
              <BulkEditBar
                hideWhenEmpty
                selectedCount={selectedCount}
                filteredCount={totalFilteredCount}
                locations={workspace.storageLocations}
                currencySymbol={currency === 'CAD' ? 'CA$' : currency === 'EUR' ? '€' : '$'}
                open={bulkEditOpen}
                onToggleOpen={() => setBulkEditOpen((prev) => !prev)}
                onClearSelection={() =>
                  setQueue((prev) => prev.map((item) => ({...item, selected: false})))
                }
                busy={bulkBusy}
                onApply={(payload) => handleBulkApplyScanning(payload, filteredRows)}
              />
            );
          }}
          defaultDensity={
            typeof window !== 'undefined' &&
            new URLSearchParams(window.location.search).get('preview') === 'scanning'
              ? 'compact'
              : 'comfortable'
          }
          defaultPageSize={25}
          emptyTitle="No cards in this session yet"
          emptyHint="Upload card photos above or capture from your paired mobile camera to start reviewing."
          emptySearchTitle="No scanned cards match your filters"
          emptySearchDescription="Try clearing your search or switching quick-filter chips above."
          expandedRowIds={expandedIds}
          renderExpandedRow={(row) => {
            const meta = row.scanMeta ?? row.result.scanMeta;
            return (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
                  <div className="tabular-nums">
                    Match confidence: {Math.round(row.result.confidence * 100)}% · Photo clarity:{' '}
                    {formatImageQualityLabel(row.result.imageQuality)}
                    {meta && (
                      <>
                        {' '}
                        ·{' '}
                        {meta.modelUsed === 'pass1'
                          ? 'Pass 1 only'
                          : `Escalated${
                              meta.escalationReason
                                ? ` (${ESCALATION_REASON_LABELS[meta.escalationReason]})`
                                : ''
                            }`}
                        {' · '}
                        {meta.catalogMatched ? 'Catalog matched' : 'Catalog miss'}
                        {meta.latencyMs > 0 ? ` · ${(meta.latencyMs / 1000).toFixed(2)}s` : ''}
                      </>
                    )}
                  </div>
                  <div className="text-slate-500">
                    {row.result.diagnosticReason || 'All card details read cleanly.'}
                  </div>
                </div>
                {row.cropPreviews.filter((crop) => crop.region !== 'full').length > 0 && (
                  <div className="flex flex-wrap gap-3">
                    {row.cropPreviews
                      .filter((crop) => crop.region !== 'full')
                      .map((crop) => (
                      <div
                        key={crop.region}
                        className="rounded-lg border border-slate-200 bg-white p-1.5 text-center"
                      >
                        <img
                          src={crop.dataUrl}
                          alt={`${row.result.cardName} ${crop.label}`}
                          referrerPolicy="no-referrer"
                          className={
                            crop.region === 'composite'
                              ? 'h-28 w-auto max-w-[280px] object-contain mx-auto'
                              : 'h-16 w-auto max-w-[140px] object-contain mx-auto'
                          }
                        />
                        <div className="mt-1 tabular-nums text-[10px] text-slate-500">
                          {crop.region === 'composite' ? 'Stitched Contact Sheet' : crop.region}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          }}
        />
      )}

      <CardImageLightboxModal
        target={lightboxTarget}
        onClose={() => setLightboxTarget(null)}
      />

      <ShortcutSheetModal
        open={shortcutSheetOpen}
        screen="scanning"
        onClose={() => setShortcutSheetOpen(false)}
      />

      {closeSessionModal}

      {/* Add to Stock Confirmation Modal */}
      {commitModalOpen && (
        <div
          ref={commitDialogRef}
          tabIndex={-1}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px] outline-none"
          role="dialog"
          aria-modal="true"
          aria-labelledby="commit-stock-title"
          onClick={() => !committing && setCommitModalOpen(false)}
        >
          <div
            className="flex max-h-[100dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 bg-white px-6 py-4">
              <div>
                <h3 id="commit-stock-title" className="text-base font-bold text-slate-900">
                  Add {commitTargetCount} {commitTargetCount === 1 ? 'Card' : 'Cards'} directly to Inventory
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  This skips Scan & Sift bins and places cards straight into inventory.
                  {selectedCount > 0
                    ? ' Committing your checked cards.'
                    : ' No rows checked — targeting all Ready to Confirm cards.'}
                </p>
              </div>
              <button
                type="button"
                disabled={committing}
                onClick={() => setCommitModalOpen(false)}
                aria-label="Close modal"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 sm:min-h-[36px] sm:min-w-[36px]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4 space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  Destination Inventory Location
                </label>
                {onCreateLocation && (
                  <button
                    type="button"
                    onClick={() => setCreatingLocationOpen((prev) => !prev)}
                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                  >
                    {creatingLocationOpen ? 'Cancel New Location' : '+ Create Location'}
                  </button>
                )}
              </div>
              <PortalSelect
                value={commitLocationId}
                options={locationSelectOptions}
                ariaLabel="Destination inventory location"
                placeholder={
                  locationSelectOptions.length > 0
                    ? 'Select Inventory Location'
                    : 'No locations created yet'
                }
                onChange={setCommitLocationId}
                className="w-full"
              />
            </div>

            {creatingLocationOpen && onCreateLocation && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-2.5">
                <div className="text-xs font-semibold text-slate-800">
                  New Inventory Location
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    aria-label="New location name"
                    placeholder="Name (e.g. Singles Cabinet A)"
                    value={newLocName}
                    onChange={(e) => setNewLocName(e.target.value)}
                    className="min-h-[44px] sm:col-span-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  />
                  <input
                    type="text"
                    aria-label="New location prefix"
                    placeholder="Prefix (e.g. A)"
                    value={newLocPrefix}
                    onChange={(e) => setNewLocPrefix(e.target.value.toUpperCase())}
                    className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    aria-label="New location zone"
                    placeholder="Zone (e.g. Counter)"
                    value={newLocZone}
                    onChange={(e) => setNewLocZone(e.target.value)}
                    className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  />
                  <button
                    type="button"
                    disabled={
                      creatingLocationBusy || !newLocName.trim() || !newLocPrefix.trim()
                    }
                    onClick={async () => {
                      setCreatingLocationBusy(true);
                      try {
                        const createdId = await onCreateLocation({
                          name: newLocName.trim(),
                          prefix: newLocPrefix.trim().toUpperCase(),
                          zone: newLocZone.trim() || 'Counter',
                          maxCapacity: 500,
                          nextPrefix: null,
                        });
                        if (createdId) {
                          setCommitLocationId(createdId);
                          setDefaultDestinationId(createdId);
                        }
                        setNewLocName('');
                        setNewLocPrefix('');
                        setCreatingLocationOpen(false);
                        pushToast({
                          tone: 'success',
                          title: `Created location ${newLocName.trim()}`,
                        });
                      } catch (locErr) {
                        pushToast({
                          tone: 'error',
                          title: 'Could not create location',
                          description:
                            locErr instanceof Error ? locErr.message : 'Unexpected error',
                        });
                      } finally {
                        setCreatingLocationBusy(false);
                      }
                    }}
                    className="min-h-[44px] sm:min-h-[36px] rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {creatingLocationBusy ? 'Saving...' : 'Save Box'}
                  </button>
                </div>
              </div>
            )}

            </div>

            <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-slate-200 bg-white px-6 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={committing}
                onClick={() => setCommitModalOpen(false)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={committing}
                onClick={() => void handleConfirmCommit()}
                className="min-h-[44px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {committing
                  ? 'Adding to Inventory...'
                  : `Confirm & Add directly (${commitTargetCount})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
