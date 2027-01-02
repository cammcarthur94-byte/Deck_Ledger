import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Camera,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  FileSpreadsheet,
  Loader2,
  MapPin,
  RotateCcw,
  Save,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Store,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent} from 'react';
import {createPortal} from 'react-dom';
import {handleToastAwareTab} from '@/src/components/ui/toastFocus';
import {useToast} from '@/src/components/ui/ToastProvider';
import {PersistentFailureBanner} from '@/src/components/ui/PersistentFailureBanner';
import {PageHeaderCard} from '@/src/components/ui/PageHeaderCard';
import {usePersistentFailures} from '@/src/lib/alerts/persistentFailures';
import {formatMerchantError} from '@/src/lib/errors/merchantError';
import {
  runCsvExport,
  type CsvExportDatasetId,
  type MarketplaceExportTarget,
} from '@/src/lib/csv/csvExporter';
import {parseCsvAsync} from '@/src/lib/csv/csvParserWorker';
import {
  buildSourceMapping,
  detectImportSource,
  getImportSourcePresetLabel,
  IMPORT_SOURCE_PRESETS,
  type ImportSourceDetection,
  type ImportSourcePresetId,
} from '@/src/lib/csv/importPresets';
import {
  applyImportPricingOptions,
  type ImportPricingOption,
} from '@/src/lib/csv/importEngine';
import {
  buildTemplateCsv,
  CSV_TEMPLATES,
  type CsvTemplateDefinition,
} from '@/src/lib/csv/csvTemplates';
import {
  deleteMappingProfile,
  loadSavedMappingProfiles,
  saveMappingProfile,
  type SavedCsvMappingProfile,
} from '@/src/lib/csv/mappingProfiles';
import {convertAmount, formatMoney, getOrgCurrencyContext} from '@/src/lib/currency';
import {
  buildGenericProblemRowsCsv,
  decodeCsvBytes,
  MAX_CSV_ROWS,
  buildInitialColumnMapping,
  buildLocationsColumnMapping,
  buildProblemRowsCsv,
  buildSalesColumnMapping,
  computeInventoryImportDiffSummary,
  CSV_PRESET_LABELS,
  DECKLEDGER_IMPORT_FIELDS,
  DECKLEDGER_LOCATION_IMPORT_FIELDS,
  DECKLEDGER_SALES_IMPORT_FIELDS,
  detectAmbiguousSalesDates,
  detectCsvImportPreset,
  getPresetDefaultDataset,
  mapAndValidateCsvRows,
  mapAndValidateLocationsCsvRows,
  mapAndValidateSalesCsvRows,
  MAX_CSV_FILE_BYTES,
  parseRawCsvTable,
  planInventoryImportBatch,
  type CsvColumnMapping,
  type CsvDelimiter,
  type CsvImportDataset,
  type CsvImportPresetId,
  type CsvProblemRowRecord,
  type DuplicateImportMode,
  type ImportDefaults,
  type InventoryQuantityMode,
  type InventoryRollbackSnapshot,
  type LocationCsvColumnMapping,
  type MappedCsvImportRow,
  type MappedLocationCsvRow,
  type MappedSalesCsvRow,
  type ParsedCsvTable,
  type SalesCsvColumnMapping,
  type SalesDateFormat,
} from '@/src/lib/inventory/csvImporter';
import {Modal} from '@/src/components/ui/Modal';
import {downloadCsvFile} from '@/src/lib/marketplaces/csvExport';
import {getSupabaseAuthHeaders} from '@/src/lib/supabaseClient';
import {persistWorkspaceDiff} from '@/src/lib/workspaceDb';
import type {
  ActivityLogEntry,
  Order,
  OrderItem,
  StorageLocation,
  SupportedCurrency,
  TenantWorkspace,
} from '@/src/types/domain';

export type CsvHubTab = 'export' | 'templates' | 'import';

interface CsvHubViewProps {
  workspace: TenantWorkspace;
  categories: string[];
  mode: 'demo' | 'supabase';
  actorLabel?: string;
  initialTab?: CsvHubTab;
  onTabConsumed?: () => void;
  onRefreshWorkspace: () => Promise<void>;
}

const IMPORT_CHUNK_SIZE = 150;
const CSV_ACTIVITY_ACTIONS = new Set([
  'csv.exported',
  'inventory.csv_imported',
  'sales.csv_imported',
  'locations.csv_imported',
]);
const CSV_WIZARD_STEPS = [
  {num: 1, label: 'Select File & Preset'},
  {num: 2, label: 'Map Columns'},
  {num: 3, label: 'Validate & Preview'},
  {num: 4, label: 'Chunked Import & Summary'},
] as const;
const CSV_PAGE_SIZE = 10;
const CSV_ACTIVITY_PAGE_SIZE = 8;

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

export function CsvHubView({
  workspace,
  categories,
  mode,
  actorLabel,
  initialTab,
  onTabConsumed,
  onRefreshWorkspace,
}: CsvHubViewProps) {
  const {pushToast} = useToast();
  const {failures: persistentFailures, dismiss: dismissPersistentFailure} =
    usePersistentFailures();
  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );

  const [activeTab, setActiveTab] = useState<CsvHubTab>(initialTab ?? 'export');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
      onTabConsumed?.();
    }
  }, [initialTab, onTabConsumed]);

  // ── Export State ──────────────────────────────────────────────────────────
  const [includeBom, setIncludeBom] = useState(true);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [invDateFrom, setInvDateFrom] = useState('');
  const [invDateTo, setInvDateTo] = useState('');
  const [invGame, setInvGame] = useState('all');
  const [invLocationId, setInvLocationId] = useState('all');
  const [invStatus, setInvStatus] = useState('all');

  const [scanDateFrom, setScanDateFrom] = useState('');
  const [scanDateTo, setScanDateTo] = useState('');
  const [scanGame, setScanGame] = useState('all');
  const [scanStatus, setScanStatus] = useState('all');

  const [salesDateFrom, setSalesDateFrom] = useState('');
  const [salesDateTo, setSalesDateTo] = useState('');
  const [salesStatus, setSalesStatus] = useState('all');

  const [locStatus, setLocStatus] = useState('all');
  const [locZone, setLocZone] = useState('all');
  const [previewColsCard, setPreviewColsCard] = useState<string | null>(null);
  const [expandedExportFilter, setExpandedExportFilter] = useState<
    'inventory' | 'scans' | 'sales' | 'locations' | null
  >(null);

  const [mktTarget, setMktTarget] = useState<MarketplaceExportTarget>('tcgplayer');
  const [mktGame, setMktGame] = useState('all');
  const [mktOnlyPriced, setMktOnlyPriced] = useState(false);

  // ── Template Modal State ──────────────────────────────────────────────────
  const [previewTemplate, setPreviewTemplate] = useState<CsvTemplateDefinition | null>(null);
  const previewDialogRef = useDialogA11y(Boolean(previewTemplate), () => setPreviewTemplate(null));

  // ── Import Wizard State ───────────────────────────────────────────────────
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [fileName, setFileName] = useState('import.csv');
  const [rawCsvText, setRawCsvText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const [preset, setPreset] = useState<CsvImportPresetId>('custom');
  const [sourcePreset, setSourcePreset] = useState<ImportSourcePresetId | 'auto'>('auto');
  const [detection, setDetection] = useState<ImportSourceDetection | null>(null);
  const [catalogEnrichEnabled, setCatalogEnrichEnabled] = useState(true);
  const [importPricingMode, setImportPricingMode] = useState<ImportPricingOption>('csv');
  const [selectedPriceRuleId, setSelectedPriceRuleId] = useState<string>('');
  const [dataset, setDataset] = useState<CsvImportDataset>('inventory');
  const [invMapping, setInvMapping] = useState<CsvColumnMapping>({});
  const [salesMapping, setSalesMapping] = useState<SalesCsvColumnMapping>({});
  const [locMapping, setLocMapping] = useState<LocationCsvColumnMapping>({});
  const [defaults, setDefaults] = useState<ImportDefaults>({
    game: categories[0] ?? 'Magic: The Gathering',
    condition: 'Near Mint',
    language: 'English',
    finish: 'Normal',
    currency: currencyCtx.baseCurrency,
    defaultLocationId: workspace.storageLocations[0]?.id ?? '',
  });

  const [mappedInvRows, setMappedInvRows] = useState<MappedCsvImportRow[]>([]);
  const [mappedSalesRows, setMappedSalesRows] = useState<MappedSalesCsvRow[]>([]);
  const [mappedLocRows, setMappedLocRows] = useState<MappedLocationCsvRow[]>([]);
  const [matchingCatalog, setMatchingCatalog] = useState(false);
  const [includeNeedsReview, setIncludeNeedsReview] = useState(true);
  const [duplicateMode, setDuplicateMode] = useState<DuplicateImportMode>('separate');
  const [quantityMode, setQuantityMode] = useState<InventoryQuantityMode>('add');
  const conflictStrategy: 'add_new' | 'merge_qty' | 'update_by_sku' =
    duplicateMode === 'separate'
      ? 'add_new'
      : quantityMode === 'exact'
        ? 'update_by_sku'
        : 'merge_qty';
  const handleConflictStrategyChange = (strategy: 'add_new' | 'merge_qty' | 'update_by_sku') => {
    if (strategy === 'add_new') {
      setDuplicateMode('separate');
      setQuantityMode('add');
    } else if (strategy === 'merge_qty') {
      setDuplicateMode('merge');
      setQuantityMode('add');
    } else {
      setDuplicateMode('merge');
      setQuantityMode('exact');
    }
  };
  const [confirmFullSync, setConfirmFullSync] = useState(false);
  const [autoCreateLocations, setAutoCreateLocations] = useState(true);
  const [salesDateFormat, setSalesDateFormat] = useState<SalesDateFormat>('MM/DD/YYYY');
  const [ambiguousSalesDates, setAmbiguousSalesDates] = useState<string[]>([]);

  const [parsingFile, setParsingFile] = useState(false);
  const [parsedTableState, setParsedTableState] = useState<ParsedCsvTable>({
    headers: [],
    rows: [],
    detectedDelimiter: ',',
    detectedDecimalSeparator: '.',
  });
  const [decimalSeparator, setDecimalSeparator] = useState<'.' | ','>('.');
  const [savedProfiles, setSavedProfiles] = useState<SavedCsvMappingProfile[]>(() =>
    loadSavedMappingProfiles(workspace.organization.id),
  );
  const [newProfileName, setNewProfileName] = useState('');
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [pendingRollbackEntry, setPendingRollbackEntry] = useState<ActivityLogEntry | null>(null);
  const [mappingSort, setMappingSort] = useState<'default' | 'az'>('default');
  const [mappingPage, setMappingPage] = useState(1);
  const [previewSort, setPreviewSort] = useState<'default' | 'row' | 'status'>('default');
  const [previewPage, setPreviewPage] = useState(1);
  const [activitySort, setActivitySort] = useState<'newest' | 'oldest' | 'action' | 'dataset'>('newest');
  const [activityPage, setActivityPage] = useState(1);

  const [isImporting, setIsImporting] = useState(false);
  const [progressCurrent, setProgressCurrent] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [importSummary, setImportSummary] = useState({
    added: 0,
    merged: 0,
    skipped: 0,
    failed: 0,
    canceled: false,
  });

  const cancelRequestedRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const parsedTable = parsedTableState;

  const pricedInvRows = useMemo(
    () =>
      applyImportPricingOptions(mappedInvRows, {
        mode: importPricingMode,
        selectedRuleId: selectedPriceRuleId || null,
        rules: workspace.repricingRules,
        feeConfigs: workspace.platformFeeConfigs,
        currencyCtx,
      }),
    [
      mappedInvRows,
      importPricingMode,
      selectedPriceRuleId,
      workspace.repricingRules,
      workspace.platformFeeConfigs,
      currencyCtx,
    ],
  );

  const sampleValuesByCol = useMemo(() => {
    const map = new Map<string, string[]>();
    parsedTable.headers.forEach((h, idx) => {
      const samples = parsedTable.rows
        .slice(0, 3)
        .map((r) => (r[idx] ?? '').trim())
        .filter(Boolean);
      map.set(h, samples);
    });
    return map;
  }, [parsedTable]);

  // ── Export Handler ────────────────────────────────────────────────────────
  const handleRunExport = async (
    exportDataset: CsvExportDatasetId,
    filters: Parameters<typeof runCsvExport>[0]['filters'],
    cardKey: string,
  ) => {
    setExportingId(cardKey);
    try {
      const res = await runCsvExport({
        dataset: exportDataset,
        filters: {...filters, includeBom},
        workspace,
        mode,
      });
      downloadCsvFile(res.filename, res.csvText);

      const entry: ActivityLogEntry = {
        id: crypto.randomUUID(),
        org_id: workspace.organization.id,
        actor_user_id: null,
        actor_label: actorLabel || 'CSV Hub',
        action: 'csv.exported',
        entity_type: exportDataset,
        entity_id: null,
        summary: `Exported ${res.rowCount.toLocaleString()} ${res.datasetLabel} row(s) to ${res.filename}.`,
        metadata: {
          dataset: res.datasetLabel,
          filename: res.filename,
          rowCount: res.rowCount,
          status: res.warnings.length > 0 ? 'Completed with warnings' : 'Completed',
        },
        created_at: new Date().toISOString(),
      };
      await persistWorkspaceDiff(
        workspace.organization.id,
        {activityLog: {inserts: [entry]}},
      );
      await onRefreshWorkspace();

      pushToast({
        title: `${res.datasetLabel} exported`,
        description: `Downloaded ${res.rowCount.toLocaleString()} row(s) to ${res.filename}.`,
        tone: res.warnings.length > 0 ? 'warning' : 'success',
      });
    } catch (err) {
      const formatted = formatMerchantError(err, 'Could not export this CSV. Please try again.');
      pushToast({
        title: 'Export failed',
        description: formatted.summary,
        details: formatted.details,
        tone: 'error',
        action: {
          label: 'Retry',
          onClick: () => void handleRunExport(exportDataset, filters, cardKey),
        },
      });
    } finally {
      setExportingId(null);
    }
  };

  // ── Template Download Handler ─────────────────────────────────────────────
  const handleDownloadTemplate = (tpl: CsvTemplateDefinition, includeSample: boolean) => {
    const csv = buildTemplateCsv(tpl, {includeSample, includeBom});
    const suffix = includeSample ? 'sample' : 'blank';
    const filename = `${tpl.filenameBase}-${suffix}.csv`;
    downloadCsvFile(filename, csv);
    pushToast({
      title: `Downloaded ${tpl.name} template`,
      description: includeSample ? 'Includes 2–3 sample rows.' : 'Headers only (blank).',
      tone: 'success',
    });
  };

  // ── Import Wizard Handlers ────────────────────────────────────────────────
  const resolveImportSource = (
    headers: string[],
    preferred: ImportSourcePresetId | 'auto',
  ): {
    legacyPreset: CsvImportPresetId;
    dataset: CsvImportDataset;
    mapping: CsvColumnMapping;
    detection: ImportSourceDetection | null;
  } => {
    const legacyPreset = detectCsvImportPreset(headers);
    const legacyDataset = getPresetDefaultDataset(legacyPreset);
    if (legacyDataset !== 'inventory') {
      return {
        legacyPreset,
        dataset: legacyDataset,
        mapping: buildInitialColumnMapping(headers, legacyPreset),
        detection: null,
      };
    }
    if (preferred === 'auto' && legacyPreset !== 'custom') {
      return {
        legacyPreset,
        dataset: 'inventory',
        mapping: buildInitialColumnMapping(headers, legacyPreset),
        detection: null,
      };
    }
    const detected = detectImportSource(headers);
    const resolvedId: ImportSourcePresetId =
      preferred === 'auto' ? detected.presetId : preferred;
    const suggested =
      preferred === 'auto'
        ? detected.suggestedMapping
        : buildSourceMapping(headers, preferred);
    const mappedPreset: CsvImportPresetId =
      resolvedId === 'tcgplayer'
        ? 'tcgplayer'
        : resolvedId === 'manabox'
          ? 'manabox'
          : 'custom';
    return {
      legacyPreset: mappedPreset,
      dataset: 'inventory',
      mapping: {...buildInitialColumnMapping(headers, mappedPreset), ...suggested},
      detection: {...detected, presetId: resolvedId, suggestedMapping: suggested},
    };
  };

  const handleSourcePresetSwitch = (nextPreset: ImportSourcePresetId | 'auto') => {
    setSourcePreset(nextPreset);
    if (parsedTable.headers.length === 0) return;
    const resolved = resolveImportSource(parsedTable.headers, nextPreset);
    setDataset(resolved.dataset);
    setPreset(resolved.legacyPreset);
    setDetection(resolved.detection);
    if (resolved.dataset === 'inventory') setInvMapping(resolved.mapping);
  };

  const handleFileLoad = (file: File) => {
    if (file.size > MAX_CSV_FILE_BYTES) {
      pushToast({
        title: 'File too large',
        description: 'Maximum CSV file size is 15 MB.',
        tone: 'error',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const text =
        reader.result instanceof ArrayBuffer
          ? decodeCsvBytes(reader.result)
          : typeof reader.result === 'string'
            ? reader.result
            : '';
      setParsingFile(true);
      try {
        const parsed = await parseCsvAsync(text);
        if (parsed.headers.length === 0 || parsed.rows.length === 0) {
          pushToast({
            title: 'Empty CSV',
            description: 'The selected file has no header row or data rows.',
            tone: 'warning',
          });
          return;
        }
        if (parsed.truncated) {
          pushToast({
            title: `CSV truncated at ${MAX_CSV_ROWS.toLocaleString()} rows`,
            description: `${(parsed.totalRowCount ?? parsed.rows.length).toLocaleString()} data rows detected. Split the file into batches of ${MAX_CSV_ROWS.toLocaleString()} rows to import everything.`,
            tone: 'warning',
          });
        }
        const resolved = resolveImportSource(parsed.headers, sourcePreset);
        setFileName(file.name);
        setRawCsvText(text);
        setParsedTableState(parsed);
        setDecimalSeparator(parsed.detectedDecimalSeparator);
        setPreset(resolved.legacyPreset);
        setDataset(resolved.dataset);
        setDetection(resolved.detection);
        setInvMapping(resolved.mapping);
        setSalesMapping(buildSalesColumnMapping(parsed.headers));
        setLocMapping(buildLocationsColumnMapping(parsed.headers));
        setConfirmFullSync(false);
        setWizardStep(2);
      } finally {
        setParsingFile(false);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFileLoad(file);
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileLoad(file);
    e.target.value = '';
  };

  const handleProceedFromPaste = async () => {
    setParsingFile(true);
    try {
      const parsed = await parseCsvAsync(rawCsvText);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        pushToast({
          title: 'No CSV rows found',
          description: 'Paste CSV text with a header row and at least one data row.',
          tone: 'warning',
        });
        return;
      }
      const resolved = resolveImportSource(parsed.headers, sourcePreset);
      setFileName('pasted-import.csv');
      setParsedTableState(parsed);
      setDecimalSeparator(parsed.detectedDecimalSeparator);
      setPreset(resolved.legacyPreset);
      setDataset(resolved.dataset);
      setDetection(resolved.detection);
      setInvMapping(resolved.mapping);
      setSalesMapping(buildSalesColumnMapping(parsed.headers));
      setLocMapping(buildLocationsColumnMapping(parsed.headers));
      setConfirmFullSync(false);
      setWizardStep(2);
    } finally {
      setParsingFile(false);
    }
  };

  const handleReParseWithDelimiter = async (delim: CsvDelimiter) => {
    if (!rawCsvText) return;
    setParsingFile(true);
    try {
      const parsed = await parseCsvAsync(rawCsvText, {delimiter: delim});
      setParsedTableState(parsed);
      setDecimalSeparator(parsed.detectedDecimalSeparator);
      const resolved = resolveImportSource(parsed.headers, sourcePreset);
      setPreset(resolved.legacyPreset);
      setDataset(resolved.dataset);
      setDetection(resolved.detection);
      setInvMapping(resolved.mapping);
      setSalesMapping(buildSalesColumnMapping(parsed.headers));
      setLocMapping(buildLocationsColumnMapping(parsed.headers));
    } finally {
      setParsingFile(false);
    }
  };

  const handleSaveProfile = () => {
    const name = newProfileName.trim();
    if (!name) return;
    const mapping =
      dataset === 'inventory'
        ? invMapping
        : dataset === 'sales'
          ? salesMapping
          : locMapping;
    const updated = saveMappingProfile(workspace.organization.id, {
      name,
      dataset,
      mapping,
    });
    setSavedProfiles(updated);
    setNewProfileName('');
    pushToast({
      title: 'Mapping profile saved',
      description: `Saved "${name}" for ${dataset} imports.`,
      tone: 'success',
    });
  };

  const handleApplyProfile = (profileId: string) => {
    const prof = savedProfiles.find((p) => p.id === profileId);
    if (!prof) return;
    setDataset(prof.dataset);
    if (prof.dataset === 'inventory') {
      setInvMapping(prof.mapping as CsvColumnMapping);
    } else if (prof.dataset === 'sales') {
      setSalesMapping(prof.mapping as SalesCsvColumnMapping);
    } else {
      setLocMapping(prof.mapping as LocationCsvColumnMapping);
    }
    pushToast({
      title: 'Applied mapping profile',
      description: `Loaded "${prof.name}".`,
      tone: 'success',
    });
  };

  const handleDeleteProfile = (profileId: string) => {
    const profile = savedProfiles.find((item) => item.id === profileId);
    setSavedProfiles(deleteMappingProfile(workspace.organization.id, profileId));
    pushToast({
      title: 'Mapping profile deleted',
      description: profile ? `Removed "${profile.name}".` : undefined,
      tone: 'success',
    });
  };

  const handleDatasetSwitch = (nextDataset: CsvImportDataset) => {
    setDataset(nextDataset);
    if (parsedTable.headers.length > 0) {
      if (nextDataset === 'inventory') {
        setInvMapping(
          detection ? detection.suggestedMapping : buildInitialColumnMapping(parsedTable.headers, preset),
        );
      } else if (nextDataset === 'sales') {
        setSalesMapping(buildSalesColumnMapping(parsedTable.headers));
      } else {
        setLocMapping(buildLocationsColumnMapping(parsedTable.headers));
      }
    }
  };

  const handleRunValidationAndMatch = async () => {
    if (dataset === 'sales') {
      const ambiguous = detectAmbiguousSalesDates({
        headers: parsedTable.headers,
        rows: parsedTable.rows,
        mapping: salesMapping,
      });
      setAmbiguousSalesDates(ambiguous);
      const validated = mapAndValidateSalesCsvRows({
        headers: parsedTable.headers,
        rows: parsedTable.rows,
        mapping: salesMapping,
        defaultCurrency: defaults.currency,
        dateFormat: salesDateFormat,
        decimalSeparator,
      });
      setMappedSalesRows(validated);
      setWizardStep(3);
      return;
    }

    if (dataset === 'locations') {
      const validated = mapAndValidateLocationsCsvRows({
        headers: parsedTable.headers,
        rows: parsedTable.rows,
        mapping: locMapping,
      });
      setMappedLocRows(validated);
      setWizardStep(3);
      return;
    }

    // Inventory validation + batched catalog match
    const validated = mapAndValidateCsvRows({
      headers: parsedTable.headers,
      rows: parsedTable.rows,
      mapping: invMapping,
      defaults,
      preset,
      decimalSeparator,
    });
    setMappedInvRows(validated);
    setConfirmFullSync(false);
    setWizardStep(3);

    const validRows = validated.filter((r) => r.validationStatus === 'valid');
    if (validRows.length === 0) return;

    if (mode === 'demo' || !catalogEnrichEnabled) {
      setMappedInvRows((prev) =>
        prev.map((row) => {
          if (row.validationStatus === 'invalid') return row;
          const hasSetAndNum = Boolean((row.set_code || row.set_name) && row.collector_number);
          return {
            ...row,
            matchStatus: hasSetAndNum ? 'matched' : 'needs_review',
            matchReason: hasSetAndNum
              ? undefined
              : catalogEnrichEnabled
                ? 'Missing set or collector # (Demo mode)'
                : 'Catalog enrichment off',
          };
        }),
      );
      return;
    }

    setMatchingCatalog(true);
    try {
      const authHeaders = await getSupabaseAuthHeaders();
      const matchMap = new Map<
        number,
        {
          matchStatus: 'matched' | 'needs_review';
          matchReason?: string;
          matchedTitle?: string;
          matchedSetName?: string;
          matchedCollectorNumber?: string;
          matchedRarity?: string;
          matchedImageUrl?: string | null;
          marketPriceUsd?: number | null;
          tcgplayerId?: string | null;
        }
      >();

      const MATCH_BATCH_SIZE = 200;
      for (let i = 0; i < validRows.length; i += MATCH_BATCH_SIZE) {
        const batch = validRows.slice(i, i + MATCH_BATCH_SIZE);
        const resp = await fetch('/api/inventory/import-match', {
          method: 'POST',
          headers: {'Content-Type': 'application/json', ...authHeaders},
          body: JSON.stringify({
            rows: batch.map((r) => ({
              rowNumber: r.rowNumber,
              title: r.title,
              game: r.game,
              set_name: r.set_name,
              set_code: r.set_code,
              collector_number: r.collector_number,
              finish: r.finish,
              language: r.language,
              tcgplayer_id: r.tcgplayer_id,
            })),
          }),
        });
        if (!resp.ok) throw new Error(`Catalog match failed (${resp.status})`);
        const data = (await resp.json()) as {
          results: Array<{
            rowNumber: number;
            matchStatus: 'matched' | 'needs_review';
            matchReason?: string;
            matchedTitle?: string;
            matchedSetName?: string;
            matchedCollectorNumber?: string;
            matchedRarity?: string;
            matchedImageUrl?: string | null;
            marketPriceUsd?: number | null;
            tcgplayerId?: string | null;
          }>;
        };
        for (const res of data.results ?? []) {
          matchMap.set(res.rowNumber, res);
        }
      }

      setMappedInvRows((prev) =>
        prev.map((row) => {
          if (row.validationStatus === 'invalid') return row;
          const m = matchMap.get(row.rowNumber);
          if (!m) return {...row, matchStatus: 'needs_review', matchReason: 'Catalog match unavailable'};
          return {
            ...row,
            title: m.matchedTitle || row.title,
            set_name: m.matchedSetName || row.set_name,
            collector_number: m.matchedCollectorNumber || row.collector_number,
            rarity: m.matchedRarity || row.rarity,
            matchedImageUrl: m.matchedImageUrl ?? row.matchedImageUrl,
            market_price_usd: m.marketPriceUsd ?? row.market_price_usd,
            tcgplayer_id: m.tcgplayerId ?? row.tcgplayer_id,
            matchStatus: m.matchStatus,
            matchReason: m.matchReason,
          };
        }),
      );
    } catch (err) {
      pushToast({
        title: 'Catalog match skipped',
        description: err instanceof Error ? err.message : 'Proceeding with unverified rows.',
        tone: 'warning',
      });
      setMappedInvRows((prev) =>
        prev.map((r) =>
          r.validationStatus === 'valid' && r.matchStatus === 'pending'
            ? {...r, matchStatus: 'needs_review', matchReason: 'Catalog lookup failed'}
            : r,
        ),
      );
    } finally {
      setMatchingCatalog(false);
    }
  };

  // Counts & problem rows across the active dataset
  const previewStats = useMemo(() => {
    if (dataset === 'inventory') {
      const ready = pricedInvRows.filter((r) => r.matchStatus === 'matched').length;
      const needsReview = pricedInvRows.filter((r) => r.matchStatus === 'needs_review').length;
      const invalid = pricedInvRows.filter((r) => r.validationStatus === 'invalid').length;
      const importable = pricedInvRows.filter(
        (r) =>
          r.validationStatus === 'valid' &&
          (r.matchStatus === 'matched' || (includeNeedsReview && r.matchStatus === 'needs_review')),
      );
      const problemRecords: CsvProblemRowRecord[] = pricedInvRows
        .filter((r) => r.validationStatus === 'invalid' || r.matchStatus === 'needs_review')
        .map((r) => ({
          rowNumber: r.rowNumber,
          status: r.validationStatus === 'invalid' ? 'Invalid' : 'Needs Review',
          reason: r.matchReason || r.validationErrors.join('; ') || 'Needs review',
          summary: `${r.title || 'Untitled'} (${r.set_name})`,
        }));
      return {
        total: pricedInvRows.length,
        ready,
        needsReview,
        invalid,
        importableCount: importable.length,
        problemRecords,
      };
    }
    if (dataset === 'sales') {
      const ready = mappedSalesRows.filter((r) => r.validationStatus === 'valid').length;
      const invalid = mappedSalesRows.filter((r) => r.validationStatus === 'invalid').length;
      const problemRecords: CsvProblemRowRecord[] = mappedSalesRows
        .filter((r) => r.validationStatus === 'invalid')
        .map((r) => ({
          rowNumber: r.rowNumber,
          status: 'Invalid',
          reason: r.validationErrors.join('; '),
          summary: `${r.external_order_id || 'No Order ID'} · ${r.item_title || 'Untitled'}`,
        }));
      return {
        total: mappedSalesRows.length,
        ready,
        needsReview: 0,
        invalid,
        importableCount: ready,
        problemRecords,
      };
    }
    const ready = mappedLocRows.filter((r) => r.validationStatus === 'valid').length;
    const invalid = mappedLocRows.filter((r) => r.validationStatus === 'invalid').length;
    const problemRecords: CsvProblemRowRecord[] = mappedLocRows
      .filter((r) => r.validationStatus === 'invalid')
      .map((r) => ({
        rowNumber: r.rowNumber,
        status: 'Invalid',
        reason: r.validationErrors.join('; '),
        summary: r.name || `Row ${r.rowNumber}`,
      }));
    return {
      total: mappedLocRows.length,
      ready,
      needsReview: 0,
      invalid,
      importableCount: ready,
      problemRecords,
    };
  }, [dataset, pricedInvRows, mappedSalesRows, mappedLocRows, includeNeedsReview]);

  const missingLocationNames = useMemo(() => {
    if (dataset !== 'inventory') return [];
    const existingSet = new Set(
      workspace.storageLocations.map((l) => l.name.trim().toLowerCase()),
    );
    const missing = new Set<string>();
    for (const r of pricedInvRows) {
      if (r.validationStatus === 'invalid') continue;
      const loc = r.location_name?.trim();
      if (loc && !existingSet.has(loc.toLowerCase())) {
        missing.add(loc);
      }
    }
    return Array.from(missing);
  }, [dataset, pricedInvRows, workspace.storageLocations]);

  const invDiffSummary = useMemo(() => {
    if (dataset !== 'inventory' || pricedInvRows.length === 0) return null;
    const importable = pricedInvRows.filter(
      (r) =>
        r.validationStatus === 'valid' &&
        (r.matchStatus === 'matched' || (includeNeedsReview && r.matchStatus === 'needs_review')),
    );
    const plan = planInventoryImportBatch({
      orgId: workspace.organization.id,
      rows: importable,
      existingItems: workspace.inventoryItems,
      locations: workspace.storageLocations,
      defaultLocationId: defaults.defaultLocationId || null,
      duplicateMode,
      quantityMode,
      organization: workspace.organization,
    });
    return computeInventoryImportDiffSummary({
      inserts: plan.inserts,
      updates: plan.updates,
      existingItems: workspace.inventoryItems,
    });
  }, [
    dataset,
    pricedInvRows,
    includeNeedsReview,
    workspace.organization,
    workspace.inventoryItems,
    workspace.storageLocations,
    defaults.defaultLocationId,
    duplicateMode,
    quantityMode,
  ]);

  const handleDownloadPreviewProblemRows = () => {
    const csv =
      dataset === 'inventory'
        ? buildProblemRowsCsv(pricedInvRows)
        : buildGenericProblemRowsCsv(previewStats.problemRecords);
    downloadCsvFile(`problem-rows-${fileName}`, includeBom ? `\uFEFF${csv}` : csv);
  };

  const handleStartChunkedImport = async () => {
    if (previewStats.importableCount === 0) return;

    cancelRequestedRef.current = false;
    setWizardStep(4);
    setIsImporting(true);
    setProgressCurrent(0);
    setProgressTotal(previewStats.importableCount);

    let added = 0;
    let merged = 0;
    let failed = 0;
    const skipped = previewStats.total - previewStats.importableCount;
    const problemPayload = previewStats.problemRecords.slice(0, 500);
    const importBatchId = crypto.randomUUID();

    try {
      if (dataset === 'inventory') {
        // Auto-create missing storage locations if opted in
        let activeLocations = [...workspace.storageLocations];
        if (autoCreateLocations && missingLocationNames.length > 0) {
          const nowIso = new Date().toISOString();
          const newLocRows: MappedLocationCsvRow[] = missingLocationNames.map((locName, idx) => ({
            rowNumber: idx + 1,
            name: locName,
            prefix:
              locName
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, '')
                .slice(0, 6) || `LOC${idx + 1}`,
            zone: 'Main',
            max_capacity: 500,
            is_active: true,
            validationStatus: 'valid',
            validationErrors: [],
            rawRow: {},
          }));

          if (mode === 'demo') {
            const createdLocs: StorageLocation[] = newLocRows.map((nl) => ({
              id: crypto.randomUUID(),
              org_id: workspace.organization.id,
              name: nl.name,
              prefix: nl.prefix,
              zone: nl.zone,
              max_capacity: nl.max_capacity,
              last_sequence_num: 0,
              next_prefix: null,
              is_active: true,
              created_at: nowIso,
              updated_at: nowIso,
            }));
            await persistWorkspaceDiff(workspace.organization.id, {
              storageLocations: {upserts: createdLocs},
            });
            activeLocations = [...activeLocations, ...createdLocs];
          } else {
            const authHeaders = await getSupabaseAuthHeaders();
            await fetch('/api/csv/import-locations', {
              method: 'POST',
              headers: {'Content-Type': 'application/json', ...authHeaders},
              body: JSON.stringify({rows: newLocRows}),
            });
          }
        }

        const importable = pricedInvRows.filter(
          (r) =>
            r.validationStatus === 'valid' &&
            (r.matchStatus === 'matched' || (includeNeedsReview && r.matchStatus === 'needs_review')),
        );
        const totalChunks = Math.ceil(importable.length / IMPORT_CHUNK_SIZE);
        let runningItems = [...workspace.inventoryItems];
        const allCreatedIds: string[] = [];
        const allSnapshots: InventoryRollbackSnapshot[] = [];

        for (let c = 0; c < totalChunks; c += 1) {
          if (cancelRequestedRef.current) break;
          const chunk = importable.slice(c * IMPORT_CHUNK_SIZE, (c + 1) * IMPORT_CHUNK_SIZE);
          const isLast = c === totalChunks - 1;

          if (mode === 'demo') {
            const plan = planInventoryImportBatch({
              orgId: workspace.organization.id,
              rows: chunk,
              existingItems: runningItems,
              locations: activeLocations,
              defaultLocationId: defaults.defaultLocationId || null,
              duplicateMode,
              quantityMode: isLast ? quantityMode : quantityMode === 'full_sync' ? 'exact' : quantityMode,
              organization: workspace.organization,
            });
            allCreatedIds.push(...plan.inserts.map((i) => i.id));
            allSnapshots.push(...plan.previousSnapshots);
            const upserts = [...plan.inserts, ...plan.updates];
            if (upserts.length > 0) {
              await persistWorkspaceDiff(
                workspace.organization.id,
                {inventoryItems: {upserts}},
              );
              const byId = new Map(runningItems.map((i) => [i.id, i]));
              upserts.forEach((u) => byId.set(u.id, u));
              runningItems = Array.from(byId.values());
            }
            added += plan.addedCount;
            merged += plan.mergedCount;
            if (isLast) {
              await persistWorkspaceDiff(
                workspace.organization.id,
                {
                  activityLog: {
                    inserts: [
                      {
                        id: crypto.randomUUID(),
                        org_id: workspace.organization.id,
                        actor_user_id: null,
                        actor_label: actorLabel || 'CSV Hub',
                        action: 'inventory.csv_imported',
                        entity_type: 'inventory_item',
                        entity_id: null,
                        summary: `Inventory CSV import (${fileName}): ${added} added, ${merged} merged, ${skipped} skipped.`,
                        metadata: {
                          dataset: 'Inventory',
                          filename: fileName,
                          totalRows: previewStats.total,
                          added,
                          merged,
                          skipped,
                          errors: failed,
                          import_batch_id: importBatchId,
                          rollback: {
                            created_ids: allCreatedIds,
                            previous_snapshots: allSnapshots,
                          },
                          problem_rows: problemPayload,
                        },
                        created_at: new Date().toISOString(),
                      },
                    ],
                  },
                },
              );
            }
          } else {
            const authHeaders = await getSupabaseAuthHeaders();
            abortControllerRef.current = new AbortController();
            const resp = await fetch('/api/inventory/import-commit', {
              method: 'POST',
              headers: {'Content-Type': 'application/json', ...authHeaders},
              signal: abortControllerRef.current.signal,
              body: JSON.stringify({
                rows: chunk,
                duplicateMode,
                quantityMode: isLast ? quantityMode : quantityMode === 'full_sync' ? 'exact' : quantityMode,
                defaultLocationId: defaults.defaultLocationId || null,
                importBatchId,
                finalizeLog: isLast
                  ? {
                      filename: fileName,
                      totalRows: previewStats.total,
                      added,
                      merged,
                      skipped,
                      errors: failed,
                      importBatchId,
                      createdIds: allCreatedIds,
                      previousSnapshots: allSnapshots,
                      problemRows: problemPayload,
                    }
                  : undefined,
              }),
            });
            if (!resp.ok) {
              failed += chunk.length;
            } else {
              const resJson = (await resp.json()) as {
                addedCount: number;
                mergedCount: number;
                createdIds?: string[];
                previousSnapshots?: InventoryRollbackSnapshot[];
              };
              added += resJson.addedCount;
              merged += resJson.mergedCount;
              if (Array.isArray(resJson.createdIds)) allCreatedIds.push(...resJson.createdIds);
              if (Array.isArray(resJson.previousSnapshots)) {
                allSnapshots.push(...resJson.previousSnapshots);
              }
            }
          }
          setProgressCurrent(Math.min(importable.length, (c + 1) * IMPORT_CHUNK_SIZE));
        }
      } else if (dataset === 'sales') {
        const importable = mappedSalesRows.filter((r) => r.validationStatus === 'valid');
        const totalChunks = Math.ceil(importable.length / IMPORT_CHUNK_SIZE);

        for (let c = 0; c < totalChunks; c += 1) {
          if (cancelRequestedRef.current) break;
          const chunk = importable.slice(c * IMPORT_CHUNK_SIZE, (c + 1) * IMPORT_CHUNK_SIZE);
          const isLast = c === totalChunks - 1;

          if (mode === 'demo') {
            const nowIso = new Date().toISOString();
            const orderMap = new Map<string, Order>();
            const orderItems: OrderItem[] = [];
            for (const r of chunk) {
              const key = `${r.platform}::${r.external_order_id}`;
              let ord = orderMap.get(key);
              if (!ord) {
                ord = {
                  id: crypto.randomUUID(),
                  org_id: workspace.organization.id,
                  platform: r.platform,
                  external_order_id: r.external_order_id,
                  buyer_name: r.buyer_name,
                  status: r.status,
                  subtotal: 0,
                  shipping_amount: 0,
                  fee_amount: 0,
                  total_amount: 0,
                  currency: r.currency,
                  ordered_at: r.ordered_at,
                  created_at: nowIso,
                  updated_at: nowIso,
                };
                orderMap.set(key, ord);
              }
              ord.subtotal += r.gross_price;
              ord.fee_amount += r.fee_amount ?? 0;
              ord.shipping_amount += r.shipping_amount;
              ord.total_amount = ord.subtotal + ord.shipping_amount;
              orderItems.push({
                id: crypto.randomUUID(),
                org_id: workspace.organization.id,
                order_id: ord.id,
                inventory_item_id: null,
                sku: r.external_sku || r.set_number || `CSV-${r.rowNumber}`,
                title: r.item_title,
                quantity: r.quantity,
                unit_price: r.unit_price,
                created_at: nowIso,
              });
            }
            added += chunk.length;
            await persistWorkspaceDiff(
              workspace.organization.id,
              {
                orders: {upserts: Array.from(orderMap.values())},
                orderItems: {upserts: orderItems},
                ...(isLast
                  ? {
                      activityLog: {
                        inserts: [
                          {
                            id: crypto.randomUUID(),
                            org_id: workspace.organization.id,
                            actor_user_id: null,
                            actor_label: actorLabel || 'CSV Hub',
                            action: 'sales.csv_imported',
                            entity_type: 'order',
                            entity_id: null,
                            summary: `Sales CSV import (${fileName}): ${added} added, ${skipped} skipped.`,
                            metadata: {
                              dataset: 'Sales',
                              filename: fileName,
                              totalRows: previewStats.total,
                              added,
                              merged: 0,
                              skipped,
                              errors: failed,
                              problem_rows: problemPayload,
                            },
                            created_at: nowIso,
                          },
                        ],
                      },
                    }
                  : {}),
              },
            );
          } else {
            const authHeaders = await getSupabaseAuthHeaders();
            abortControllerRef.current = new AbortController();
            const resp = await fetch('/api/csv/import-sales', {
              method: 'POST',
              headers: {'Content-Type': 'application/json', ...authHeaders},
              signal: abortControllerRef.current.signal,
              body: JSON.stringify({
                rows: chunk,
                finalizeLog: isLast
                  ? {
                      filename: fileName,
                      totalRows: previewStats.total,
                      added,
                      merged,
                      skipped,
                      errors: failed,
                      problemRows: problemPayload,
                    }
                  : undefined,
              }),
            });
            if (!resp.ok) {
              failed += chunk.length;
            } else {
              const resJson = (await resp.json()) as {addedCount: number; mergedCount: number};
              added += resJson.addedCount;
              merged += resJson.mergedCount;
            }
          }
          setProgressCurrent(Math.min(importable.length, (c + 1) * IMPORT_CHUNK_SIZE));
        }
      } else {
        // Locations
        const importable = mappedLocRows.filter((r) => r.validationStatus === 'valid');
        const totalChunks = Math.ceil(importable.length / IMPORT_CHUNK_SIZE);

        for (let c = 0; c < totalChunks; c += 1) {
          if (cancelRequestedRef.current) break;
          const chunk = importable.slice(c * IMPORT_CHUNK_SIZE, (c + 1) * IMPORT_CHUNK_SIZE);
          const isLast = c === totalChunks - 1;

          if (mode === 'demo') {
            const nowIso = new Date().toISOString();
            const byPrefix = new Map(
              workspace.storageLocations.map((l) => [l.prefix.toUpperCase(), l]),
            );
            const upserts: StorageLocation[] = [];
            for (const r of chunk) {
              const existing = byPrefix.get(r.prefix.toUpperCase());
              if (existing) {
                upserts.push({
                  ...existing,
                  name: r.name,
                  zone: r.zone,
                  max_capacity: r.max_capacity,
                  is_active: r.is_active,
                  updated_at: nowIso,
                });
                merged += 1;
              } else {
                const created: StorageLocation = {
                  id: crypto.randomUUID(),
                  org_id: workspace.organization.id,
                  name: r.name,
                  prefix: r.prefix.toUpperCase(),
                  zone: r.zone,
                  max_capacity: r.max_capacity,
                  last_sequence_num: 0,
                  next_prefix: null,
                  is_active: r.is_active,
                  created_at: nowIso,
                  updated_at: nowIso,
                };
                upserts.push(created);
                byPrefix.set(created.prefix, created);
                added += 1;
              }
            }
            await persistWorkspaceDiff(
              workspace.organization.id,
              {
                storageLocations: {upserts},
                ...(isLast
                  ? {
                      activityLog: {
                        inserts: [
                          {
                            id: crypto.randomUUID(),
                            org_id: workspace.organization.id,
                            actor_user_id: null,
                            actor_label: actorLabel || 'CSV Hub',
                            action: 'locations.csv_imported',
                            entity_type: 'storage_location',
                            entity_id: null,
                            summary: `Locations CSV import (${fileName}): ${added} added, ${merged} updated, ${skipped} skipped.`,
                            metadata: {
                              dataset: 'Locations',
                              filename: fileName,
                              totalRows: previewStats.total,
                              added,
                              merged,
                              skipped,
                              errors: failed,
                              problem_rows: problemPayload,
                            },
                            created_at: nowIso,
                          },
                        ],
                      },
                    }
                  : {}),
              },
            );
          } else {
            const authHeaders = await getSupabaseAuthHeaders();
            abortControllerRef.current = new AbortController();
            const resp = await fetch('/api/csv/import-locations', {
              method: 'POST',
              headers: {'Content-Type': 'application/json', ...authHeaders},
              signal: abortControllerRef.current.signal,
              body: JSON.stringify({
                rows: chunk,
                finalizeLog: isLast
                  ? {
                      filename: fileName,
                      totalRows: previewStats.total,
                      added,
                      merged,
                      skipped,
                      errors: failed,
                      problemRows: problemPayload,
                    }
                  : undefined,
              }),
            });
            if (!resp.ok) {
              failed += chunk.length;
            } else {
              const resJson = (await resp.json()) as {addedCount: number; mergedCount: number};
              added += resJson.addedCount;
              merged += resJson.mergedCount;
            }
          }
          setProgressCurrent(Math.min(importable.length, (c + 1) * IMPORT_CHUNK_SIZE));
        }
      }

      await onRefreshWorkspace();
      setImportSummary({
        added,
        merged,
        skipped,
        failed,
        canceled: cancelRequestedRef.current,
      });
      if (!cancelRequestedRef.current) dismissPersistentFailure('csv-import-failed');
      pushToast({
        title: cancelRequestedRef.current ? 'Import canceled' : 'CSV import complete',
        description: `${added} added · ${merged} merged · ${skipped} skipped`,
        tone: cancelRequestedRef.current ? 'warning' : 'success',
      });
    } catch (err) {
      setImportSummary({
        added,
        merged,
        skipped,
        failed: failed + (progressTotal - progressCurrent),
        canceled: cancelRequestedRef.current,
      });
      const formatted = formatMerchantError(
        err,
        'The import stopped before it finished. Check the summary and try again.',
      );
      pushToast({
        title: 'Import encountered an error',
        description: formatted.summary,
        details: formatted.details,
        tone: 'error',
        action: {label: 'View', onClick: () => setActiveTab('import')},
      });
    } finally {
      setIsImporting(false);
    }
  };

  const handleCancelImport = () => {
    cancelRequestedRef.current = true;
    abortControllerRef.current?.abort();
  };

  const handleResetWizard = () => {
    setWizardStep(1);
    setRawCsvText('');
    setShowPasteBox(false);
    setSourcePreset('auto');
    setDetection(null);
    setCatalogEnrichEnabled(true);
    setImportPricingMode('csv');
    setSelectedPriceRuleId('');
    setMappedInvRows([]);
    setMappedSalesRows([]);
    setMappedLocRows([]);
    setImportSummary({added: 0, merged: 0, skipped: 0, failed: 0, canceled: false});
  };

  // ── Recent CSV Activity ───────────────────────────────────────────────────
  const csvActivityRows = useMemo(() => {
    return workspace.activityLog
      .filter((entry) => CSV_ACTIVITY_ACTIONS.has(entry.action))
      .slice(0, 20);
  }, [workspace.activityLog]);

  const mappingFieldRows = useMemo(() => {
    if (dataset === 'inventory') {
      return DECKLEDGER_IMPORT_FIELDS.map((field) => ({
        key: String(field.key),
        label: field.label,
        required: Boolean(field.required),
        selectedCol: invMapping[field.key] ?? '',
        onChange: (value: string) =>
          setInvMapping((prev) => ({
            ...prev,
            [field.key]: value || undefined,
          })),
      }));
    }
    if (dataset === 'sales') {
      return DECKLEDGER_SALES_IMPORT_FIELDS.map((field) => ({
        key: String(field.key),
        label: field.label,
        required: Boolean(field.required),
        selectedCol: salesMapping[field.key] ?? '',
        onChange: (value: string) =>
          setSalesMapping((prev) => ({
            ...prev,
            [field.key]: value || undefined,
          })),
      }));
    }
    return DECKLEDGER_LOCATION_IMPORT_FIELDS.map((field) => ({
      key: String(field.key),
      label: field.label,
      required: Boolean(field.required),
      selectedCol: locMapping[field.key] ?? '',
      onChange: (value: string) =>
        setLocMapping((prev) => ({
          ...prev,
          [field.key]: value || undefined,
        })),
    }));
  }, [dataset, invMapping, salesMapping, locMapping]);

  const sortedMappingRows = useMemo(() => {
    if (mappingSort === 'az') {
      return [...mappingFieldRows].sort((a, b) => a.label.localeCompare(b.label));
    }
    return mappingFieldRows;
  }, [mappingFieldRows, mappingSort]);
  const mappingTotalPages = Math.max(1, Math.ceil(sortedMappingRows.length / CSV_PAGE_SIZE));
  const safeMappingPage = Math.min(mappingPage, mappingTotalPages);
  const pagedMappingRows = sortedMappingRows.slice(
    (safeMappingPage - 1) * CSV_PAGE_SIZE,
    safeMappingPage * CSV_PAGE_SIZE,
  );

  const previewDisplayRows = useMemo(() => {
    if (dataset === 'inventory') {
      return pricedInvRows.map((r) => {
        const tone: 'invalid' | 'ready' | 'review' =
          r.validationStatus === 'invalid'
            ? 'invalid'
            : r.matchStatus === 'matched'
              ? 'ready'
              : 'review';
        const detail =
          r.matchReason ||
          (r.market_price_usd
            ? `Catalog price ${formatMoney(
                convertAmount(
                  r.market_price_usd,
                  'USD',
                  currencyCtx.baseCurrency,
                  currencyCtx.fxRates,
                  currencyCtx.fxBufferPct,
                ),
                currencyCtx.baseCurrency,
              )}`
            : 'Valid');
        return {
          key: `inv-${r.rowNumber}`,
          rowNumber: r.rowNumber,
          statusLabel:
            r.validationStatus === 'invalid'
              ? 'Invalid'
              : r.matchStatus === 'matched'
                ? 'Ready'
                : 'Needs Review',
          statusTone: tone,
          title: `${r.title || '—'} · ${r.set_name} (${r.condition}, ${r.finish}) × ${r.quantity}`,
          detail,
        };
      });
    }
    if (dataset === 'sales') {
      return mappedSalesRows.map((r) => ({
        key: `sales-${r.rowNumber}`,
        rowNumber: r.rowNumber,
        statusLabel: r.validationStatus === 'invalid' ? 'Invalid' : 'Ready',
        statusTone: (r.validationStatus === 'invalid' ? 'invalid' : 'ready') as
          | 'invalid'
          | 'ready',
        title: `${r.external_order_id || '—'} · ${r.item_title || '—'} × ${r.quantity}`,
        detail:
          r.validationErrors.length > 0
            ? r.validationErrors.join('; ')
            : `${r.platform} · ${r.ordered_at.slice(0, 10)} · ${formatMoney(r.gross_price, r.currency)}`,
      }));
    }
    return mappedLocRows.map((r) => ({
      key: `loc-${r.rowNumber}`,
      rowNumber: r.rowNumber,
      statusLabel: r.validationStatus === 'invalid' ? 'Invalid' : 'Ready',
      statusTone: (r.validationStatus === 'invalid' ? 'invalid' : 'ready') as
        | 'invalid'
        | 'ready',
      title: `${r.name || '—'} (${r.prefix})`,
      detail:
        r.validationErrors.length > 0
          ? r.validationErrors.join('; ')
          : `${r.zone} · Capacity ${r.max_capacity}`,
    }));
  }, [dataset, pricedInvRows, mappedSalesRows, mappedLocRows, currencyCtx]);

  const sortedPreviewRows = useMemo(() => {
    const list = [...previewDisplayRows];
    if (previewSort === 'status') {
      list.sort((a, b) => a.statusLabel.localeCompare(b.statusLabel));
    } else if (previewSort === 'row') {
      list.sort((a, b) => b.rowNumber - a.rowNumber);
    }
    return list;
  }, [previewDisplayRows, previewSort]);
  const previewTotalPages = Math.max(1, Math.ceil(sortedPreviewRows.length / CSV_PAGE_SIZE));
  const safePreviewPage = Math.min(previewPage, previewTotalPages);
  const pagedPreviewRows = sortedPreviewRows.slice(
    (safePreviewPage - 1) * CSV_PAGE_SIZE,
    safePreviewPage * CSV_PAGE_SIZE,
  );

  const activityDisplayRows = useMemo(() => {
    return csvActivityRows.map((entry) => {
      const meta = entry.metadata ?? {};
      const isExport = entry.action === 'csv.exported';
      const datasetLabel =
        typeof meta.dataset === 'string'
          ? meta.dataset
          : entry.entity_type === 'order'
            ? 'Sales'
            : entry.entity_type === 'storage_location'
              ? 'Locations'
              : 'Inventory';
      const filenameLabel = typeof meta.filename === 'string' ? meta.filename : '—';
      const rowSummary = isExport
        ? `${Number(meta.rowCount ?? 0).toLocaleString()} exported`
        : `${Number(meta.added ?? 0).toLocaleString()} added · ${Number(meta.merged ?? 0).toLocaleString()} merged · ${Number(meta.skipped ?? 0).toLocaleString()} skipped`;
      const statusLabel =
        typeof meta.status === 'string'
          ? meta.status
          : Number(meta.errors ?? 0) > 0
            ? 'Completed with errors'
            : 'Completed';
      const problemRows = Array.isArray(meta.problem_rows) ? meta.problem_rows : [];
      const rollbackMeta = (meta.rollback ?? {}) as {
        created_ids?: string[];
        previous_snapshots?: unknown[];
      };
      const canRollback =
        !isExport &&
        !meta.rolled_back_at &&
        Boolean(meta.import_batch_id) &&
        ((Array.isArray(rollbackMeta.created_ids) && rollbackMeta.created_ids.length > 0) ||
          (Array.isArray(rollbackMeta.previous_snapshots) &&
            rollbackMeta.previous_snapshots.length > 0));
      return {
        entry,
        isExport,
        datasetLabel,
        filenameLabel,
        rowSummary,
        statusLabel,
        problemRows,
        canRollback,
        timestampLabel: new Date(entry.created_at).toLocaleString(),
      };
    });
  }, [csvActivityRows]);

  const showActivityActionsColumn = useMemo(
    () => activityDisplayRows.some((row) => row.canRollback || row.problemRows.length > 0),
    [activityDisplayRows],
  );

  const sortedActivityRows = useMemo(() => {
    const list = [...activityDisplayRows];
    if (activitySort === 'oldest') {
      list.sort(
        (a, b) => new Date(a.entry.created_at).getTime() - new Date(b.entry.created_at).getTime(),
      );
    } else if (activitySort === 'action') {
      list.sort((a, b) => a.entry.action.localeCompare(b.entry.action));
    } else if (activitySort === 'dataset') {
      list.sort((a, b) => a.datasetLabel.localeCompare(b.datasetLabel));
    } else {
      list.sort(
        (a, b) => new Date(b.entry.created_at).getTime() - new Date(a.entry.created_at).getTime(),
      );
    }
    return list;
  }, [activityDisplayRows, activitySort]);
  const activityTotalPages = Math.max(
    1,
    Math.ceil(sortedActivityRows.length / CSV_ACTIVITY_PAGE_SIZE),
  );
  const safeActivityPage = Math.min(activityPage, activityTotalPages);
  const pagedActivityRows = sortedActivityRows.slice(
    (safeActivityPage - 1) * CSV_ACTIVITY_PAGE_SIZE,
    safeActivityPage * CSV_ACTIVITY_PAGE_SIZE,
  );

  const handleDownloadActivityProblemRows = (entry: ActivityLogEntry) => {
    const meta = entry.metadata ?? {};
    const problemRows = Array.isArray(meta.problem_rows)
      ? (meta.problem_rows as CsvProblemRowRecord[])
      : [];
    if (problemRows.length === 0) return;
    const csv = buildGenericProblemRowsCsv(problemRows);
    const fname =
      typeof meta.filename === 'string' && meta.filename
        ? `problem-rows-${meta.filename}`
        : `problem-rows-${entry.id.slice(0, 8)}.csv`;
    downloadCsvFile(fname, includeBom ? `\uFEFF${csv}` : csv);
  };

  const handleRollbackImport = async (entry: ActivityLogEntry) => {
    const meta = (entry.metadata ?? {}) as Record<string, unknown>;
    const rollback = (meta.rollback ?? {}) as {
      created_ids?: string[];
      previous_snapshots?: InventoryRollbackSnapshot[];
    };
    setRollingBackId(entry.id);
    try {
      if (mode === 'demo') {
        const createdIds = Array.isArray(rollback.created_ids) ? rollback.created_ids : [];
        const previousSnapshots = Array.isArray(rollback.previous_snapshots)
          ? rollback.previous_snapshots
          : [];
        const nowIso = new Date().toISOString();
        const itemMap = new Map(workspace.inventoryItems.map((i) => [i.id, i]));
        const restoredUpserts = previousSnapshots
          .map((snap) => {
            const cur = itemMap.get(snap.id);
            if (!cur) return null;
            return {
              ...cur,
              quantity: snap.quantity,
              list_price: snap.list_price,
              market_price: snap.market_price,
              status: snap.status,
              location_id: snap.location_id,
              location_slot: snap.location_slot,
              updated_at: nowIso,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        await persistWorkspaceDiff(workspace.organization.id, {
          inventoryItems: {
            deleteIds: createdIds,
            upserts: restoredUpserts,
          },
          activityLog: {
            inserts: [
              {
                ...entry,
                metadata: {
                  ...meta,
                  status: 'Rolled Back',
                  rolled_back_at: nowIso,
                },
              },
            ],
          },
        });
        await onRefreshWorkspace();
        dismissPersistentFailure(`csv-rollback-failed:${entry.id}`);
        pushToast({
          title: 'Import rolled back',
          description: `Removed ${createdIds.length} created row(s) and restored ${restoredUpserts.length} updated row(s).`,
          tone: 'success',
        });
      } else {
        const authHeaders = await getSupabaseAuthHeaders();
        const resp = await fetch('/api/csv/rollback-import', {
          method: 'POST',
          headers: {'Content-Type': 'application/json', ...authHeaders},
          body: JSON.stringify({activityLogId: entry.id}),
        });
        const resJson = (await resp.json().catch(() => ({}))) as {
          error?: string;
          deletedCount?: number;
          restoredCount?: number;
        };
        if (!resp.ok) {
          throw new Error(resJson.error || 'Rollback failed');
        }
        await onRefreshWorkspace();
        dismissPersistentFailure(`csv-rollback-failed:${entry.id}`);
        pushToast({
          title: 'Import rolled back',
          description: `Removed ${resJson.deletedCount ?? 0} created row(s) and restored ${resJson.restoredCount ?? 0} updated row(s).`,
          tone: 'success',
        });
      }
    } catch (err) {
      const formatted = formatMerchantError(
        err,
        'Could not roll back this import. Please try again.',
      );
      pushToast({
        title: 'Rollback failed',
        description: formatted.summary,
        details: formatted.details,
        tone: 'error',
        action: {label: 'View', onClick: () => setActiveTab('import')},
      });
    } finally {
      setRollingBackId(null);
    }
  };

  const locationZones = useMemo(() => {
    const zones = new Set<string>();
    for (const loc of workspace.storageLocations) {
      if (loc.zone?.trim()) zones.add(loc.zone.trim());
    }
    return Array.from(zones).sort();
  }, [workspace.storageLocations]);

  const estCounts = useMemo(() => {
    const inRange = (iso: string | null | undefined, from: string, to: string) => {
      if (!iso) return !from && !to;
      const ts = Date.parse(iso);
      if (!Number.isFinite(ts)) return !from && !to;
      if (from && ts < Date.parse(`${from}T00:00:00.000Z`)) return false;
      if (to && ts > Date.parse(`${to}T23:59:59.999Z`)) return false;
      return true;
    };

    const inventory = workspace.inventoryItems.filter((item) => {
      if (item.deleted_at) return false;
      if (invGame !== 'all' && item.category !== invGame) return false;
      if (invLocationId !== 'all' && item.location_id !== invLocationId) return false;
      if (invStatus !== 'all' && item.status !== invStatus) return false;
      return inRange(item.created_at, invDateFrom, invDateTo);
    }).length;

    const scans = workspace.scanItems.filter((s) => {
      if (scanGame !== 'all' && s.category !== scanGame) return false;
      if (scanStatus !== 'all' && s.status !== scanStatus) return false;
      return inRange(s.created_at, scanDateFrom, scanDateTo);
    }).length;

    const sales = workspace.orders.filter((o) => {
      if (salesStatus !== 'all' && o.status !== salesStatus) return false;
      return inRange(o.ordered_at, salesDateFrom, salesDateTo);
    }).length;

    const locations = workspace.storageLocations.filter((loc) => {
      if (locZone !== 'all' && (loc.zone ?? '').trim() !== locZone) return false;
      if (locStatus === 'active' && !loc.is_active) return false;
      if (locStatus === 'inactive' && loc.is_active) return false;
      if (locStatus === 'full') {
        const cap = loc.slot_capacity ?? loc.max_capacity ?? 0;
        const cnt = loc.current_slot_count ?? 0;
        if (cap <= 0 || cnt < cap) return false;
      }
      return true;
    }).length;

    const marketplace = workspace.inventoryItems.filter((item) => {
      if (item.deleted_at || item.quantity <= 0) return false;
      if (mktGame !== 'all' && item.category !== mktGame) return false;
      if (mktOnlyPriced) {
        const p = item.list_price > 0 ? item.list_price : (item.market_price ?? 0);
        if (!p || p <= 0) return false;
      }
      return true;
    }).length;

    return {inventory, scans, sales, locations, marketplace};
  }, [
    workspace.inventoryItems,
    workspace.scanItems,
    workspace.orders,
    workspace.storageLocations,
    invGame,
    invLocationId,
    invStatus,
    invDateFrom,
    invDateTo,
    scanGame,
    scanStatus,
    scanDateFrom,
    scanDateTo,
    salesStatus,
    salesDateFrom,
    salesDateTo,
    locStatus,
    locZone,
    mktGame,
    mktOnlyPriced,
  ]);

  const MARKETPLACE_DOMAINS: Record<MarketplaceExportTarget, string> = {
    tcgplayer: 'tcgplayer.com',
    mana_pool: 'manapool.com',
    mana_pool_manabox: 'manapool.com',
    cardmarket: 'cardmarket.com',
    shopify: 'shopify.com',
  };

  const coreTemplates = useMemo(
    () => CSV_TEMPLATES.filter((t) => t.category === 'core'),
    [],
  );
  const marketplaceTemplates = useMemo(
    () => CSV_TEMPLATES.filter((t) => t.category === 'marketplace'),
    [],
  );

  return (
    <div className="space-y-6 pb-10">
      <PersistentFailureBanner
        failures={persistentFailures.filter(
          (failure) =>
            failure.key === 'csv-import-failed' ||
            failure.key.startsWith('csv-rollback-failed:'),
        )}
        onDismiss={dismissPersistentFailure}
      />
      {/* Page Header */}
      <PageHeaderCard>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">CSV Hub</h1>
            <p className="text-sm text-slate-500 mt-0.5">
              Export shop data, download ready-to-use templates, or import inventory, sales, and locations.
            </p>
          </div>

          <div className="flex flex-col items-start gap-2 sm:items-end">
            {/* Top-Level 3 Tabs (Segmented Control) */}
            <div className="inline-flex rounded-xl bg-slate-100 p-1 self-start">
              {(
                [
                  {id: 'export', label: 'Export Data', icon: Download},
                  {id: 'templates', label: 'Templates', icon: FileSpreadsheet},
                  {id: 'import', label: 'Import / Upload', icon: Upload},
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                      isActive
                        ? 'bg-white text-slate-900 font-medium shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {activeTab === 'export' && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex min-h-[32px] items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeBom}
                    onChange={(e) => setIncludeBom(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 accent-emerald-600 focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  />
                  <span>UTF-8 BOM (Excel compatible)</span>
                </label>
                <span
                  title="All exports neutralize formula-injection characters (= + - @) and paginate large tables safely."
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50/70 px-2 py-0.5 text-[11px] font-medium text-emerald-700 cursor-help"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Formula-safe CSV</span>
                </span>
              </div>
            )}
          </div>
        </div>
      </PageHeaderCard>

      {/* ── TAB 1: EXPORT DATA ──────────────────────────────────────────────── */}
      {activeTab === 'export' && (
        <div className="space-y-4">
          {/* Featured Marketplace-Ready Exports Card */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
            <div className="border-b border-slate-200 bg-slate-50/60 px-4 py-3 sm:px-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                  <Store className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Marketplace-Ready Exports</h2>
                  <p className="text-xs text-slate-500">
                    Formatted CSV downloads for TCGplayer, Mana Pool, Cardmarket, and Shopify.
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-slate-700">
                {estCounts.marketplace.toLocaleString()} exportable rows
              </span>
            </div>

            <div className="p-3.5 sm:p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="grid grid-cols-1 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
                <div className="flex w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 h-11 sm:h-9 sm:w-auto">
                  <img
                    src={`https://www.google.com/s2/favicons?domain=${MARKETPLACE_DOMAINS[mktTarget]}&sz=32`}
                    alt=""
                    className="h-4 w-4 rounded shrink-0"
                  />
                  <select
                    aria-label="Marketplace export format"
                    value={mktTarget}
                    onChange={(e) => setMktTarget(e.target.value as MarketplaceExportTarget)}
                    className="w-full bg-transparent text-sm sm:text-xs font-medium text-slate-800 focus:outline-none"
                  >
                    <option value="tcgplayer">TCGplayer (Mass Update)</option>
                    <option value="mana_pool">Mana Pool (Native)</option>
                    <option value="mana_pool_manabox">Mana Pool (ManaBox Format)</option>
                    <option value="cardmarket">Cardmarket (MKM Stock)</option>
                    <option value="shopify">Shopify (Products CSV)</option>
                  </select>
                </div>

                <select
                  aria-label="Marketplace export game filter"
                  value={mktGame}
                  onChange={(e) => setMktGame(e.target.value)}
                  className="h-11 w-full sm:h-9 sm:w-auto rounded-xl border border-slate-200 bg-white px-3 text-sm sm:text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  <option value="all">All Games</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>

                <label className="inline-flex h-11 w-full sm:h-9 sm:w-auto cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm sm:text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={mktOnlyPriced}
                    onChange={(e) => setMktOnlyPriced(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                  />
                  <span>Only priced</span>
                </label>

                <span className="text-[11px] text-slate-500">
                  Uses list price (or market fallback) · Price rules honored
                </span>
              </div>

              <button
                type="button"
                disabled={exportingId === 'marketplace' || estCounts.marketplace === 0}
                title={
                  estCounts.marketplace === 0
                    ? 'No rows match the current marketplace filters'
                    : undefined
                }
                onClick={() =>
                  handleRunExport(
                    'marketplace',
                    {marketplaceTarget: mktTarget, game: mktGame},
                    'marketplace',
                  )
                }
                className="inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 disabled:opacity-100 disabled:hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 shrink-0"
              >
                {exportingId === 'marketplace' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>Download CSV</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Inventory Export Card */}
            <div className="h-full rounded-2xl border border-slate-200 bg-white p-4 flex flex-col gap-3 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                      <Boxes className="h-4.5 w-4.5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-sm font-semibold text-slate-900">Inventory</h2>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-600">
                          21 cols · {estCounts.inventory.toLocaleString()} rows
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        Full catalog, pricing, condition, location, and SKU export.
                      </p>
                    </div>
                  </div>
                </div>
                <div
                  className={`${expandedExportFilter === 'inventory' ? 'grid' : 'hidden'} grid-cols-1 gap-3 pt-1 sm:grid-cols-2`}
                >
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">From</label>
                    <input
                      type="date"
                      value={invDateFrom}
                      onChange={(e) => setInvDateFrom(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">To</label>
                    <input
                      type="date"
                      value={invDateTo}
                      onChange={(e) => setInvDateTo(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Game</label>
                    <select
                      value={invGame}
                      onChange={(e) => setInvGame(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 bg-white focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    >
                      <option value="all">All Games</option>
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Status</label>
                    <select
                      value={invStatus}
                      onChange={(e) => setInvStatus(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 bg-white focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    >
                      <option value="all">All Statuses</option>
                      <option value="in_stock">In Stock</option>
                      <option value="listed">Listed</option>
                      <option value="reserved">Reserved</option>
                      <option value="sold_out">Sold Out</option>
                      <option value="archived">Archived</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Location</label>
                    <select
                      value={invLocationId}
                      onChange={(e) => setInvLocationId(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 bg-white focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    >
                      <option value="all">All Locations</option>
                      {workspace.storageLocations.map((loc) => (
                        <option key={loc.id} value={loc.id}>{loc.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
              {previewColsCard === 'inventory' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  Title, Game, Set, Card #, Condition, Finish, Language, Qty, Cost, Market Price, List Price, Location, Slot, SKU, Internal SKU, Status, Grading, TCGplayer ID, Notes, Created, Updated
                </div>
              )}
              <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-expanded={expandedExportFilter === 'inventory'}
                    onClick={() =>
                      setExpandedExportFilter((c) => (c === 'inventory' ? null : 'inventory'))
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-emerald-700"
                  >
                    <span>Filter export</span>
                    <ChevronDown
                      className={`h-3 w-3 transition-transform ${expandedExportFilter === 'inventory' ? 'rotate-180' : ''}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewColsCard((c) => (c === 'inventory' ? null : 'inventory'))}
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
                  >
                    {previewColsCard === 'inventory' ? 'Hide cols' : 'Preview columns'}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={exportingId === 'inventory' || estCounts.inventory === 0}
                  title={
                    estCounts.inventory === 0
                      ? 'No rows match the current inventory filters'
                      : undefined
                  }
                  onClick={() =>
                    handleRunExport(
                      'inventory',
                      {
                        dateFrom: invDateFrom || undefined,
                        dateTo: invDateTo || undefined,
                        game: invGame,
                        locationId: invLocationId,
                        status: invStatus,
                      },
                      'inventory',
                    )
                  }
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-600 hover:text-white disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 disabled:hover:bg-slate-100 disabled:hover:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  {exportingId === 'inventory' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  <span>Download CSV</span>
                </button>
              </div>
            </div>

            {/* Scans Export Card */}
            <div className="h-full rounded-2xl border border-slate-200 bg-white p-4 flex flex-col gap-3 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                    <Camera className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-slate-900">Scans</h2>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-600">
                        10 cols · {estCounts.scans.toLocaleString()} rows
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      Scan session items, condition, estimated price, and sift bin.
                    </p>
                  </div>
                </div>
                <div
                  className={`${expandedExportFilter === 'scans' ? 'grid' : 'hidden'} grid-cols-1 gap-3 pt-1 sm:grid-cols-2`}
                >
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">From</label>
                    <input
                      type="date"
                      value={scanDateFrom}
                      onChange={(e) => setScanDateFrom(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">To</label>
                    <input
                      type="date"
                      value={scanDateTo}
                      onChange={(e) => setScanDateTo(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Game</label>
                    <select
                      value={scanGame}
                      onChange={(e) => setScanGame(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 bg-white focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    >
                      <option value="all">All Games</option>
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Status</label>
                    <select
                      value={scanStatus}
                      onChange={(e) => setScanStatus(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 bg-white focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    >
                      <option value="all">All Statuses</option>
                      <option value="ready">Ready</option>
                      <option value="needs_review">Needs Review</option>
                      <option value="confirmed">Confirmed</option>
                      <option value="committed">Committed</option>
                    </select>
                  </div>
                </div>
              </div>
              {previewColsCard === 'scans' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  Session ID, Date, Title, Game, Set, Collector #, Condition, Est. Price, Status, Sift Bin
                </div>
              )}
              <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-expanded={expandedExportFilter === 'scans'}
                    onClick={() =>
                      setExpandedExportFilter((c) => (c === 'scans' ? null : 'scans'))
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-emerald-700"
                  >
                    <span>Filter export</span>
                    <ChevronDown
                      className={`h-3 w-3 transition-transform ${expandedExportFilter === 'scans' ? 'rotate-180' : ''}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewColsCard((c) => (c === 'scans' ? null : 'scans'))}
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
                  >
                    {previewColsCard === 'scans' ? 'Hide cols' : 'Preview columns'}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={exportingId === 'scans' || estCounts.scans === 0}
                  title={
                    estCounts.scans === 0 ? 'No rows match the current scan filters' : undefined
                  }
                  onClick={() =>
                    handleRunExport(
                      'scans',
                      {
                        dateFrom: scanDateFrom || undefined,
                        dateTo: scanDateTo || undefined,
                        game: scanGame,
                        status: scanStatus,
                      },
                      'scans',
                    )
                  }
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-600 hover:text-white disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 disabled:hover:bg-slate-100 disabled:hover:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  {exportingId === 'scans' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  <span>Download CSV</span>
                </button>
              </div>
            </div>

            {/* Sales / Orders Export Card */}
            <div className="h-full rounded-2xl border border-slate-200 bg-white p-4 flex flex-col gap-3 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                    <ShoppingCart className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-slate-900">Sales / Orders</h2>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-600">
                        12 cols · {estCounts.sales.toLocaleString()} rows
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      Order totals, channel fees, shipping, and net payout breakdown.
                    </p>
                  </div>
                </div>
                <div
                  className={`${expandedExportFilter === 'sales' ? 'grid' : 'hidden'} grid-cols-1 gap-3 pt-1 sm:grid-cols-2`}
                >
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">From</label>
                    <input
                      type="date"
                      value={salesDateFrom}
                      onChange={(e) => setSalesDateFrom(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">To</label>
                    <input
                      type="date"
                      value={salesDateTo}
                      onChange={(e) => setSalesDateTo(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Status</label>
                    <select
                      value={salesStatus}
                      onChange={(e) => setSalesStatus(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 bg-white focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    >
                      <option value="all">All Statuses</option>
                      <option value="pending">Pending</option>
                      <option value="paid">Paid</option>
                      <option value="packed">Packed</option>
                      <option value="shipped">Shipped</option>
                      <option value="canceled">Canceled</option>
                      <option value="refunded">Refunded</option>
                    </select>
                  </div>
                </div>
              </div>
              {previewColsCard === 'sales' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  Order ID, Channel, Date, Buyer/Ref, Item Title, SKU, Qty, Gross Price, Fee, Shipping, Net Profit, Status
                </div>
              )}
              <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-expanded={expandedExportFilter === 'sales'}
                    onClick={() =>
                      setExpandedExportFilter((c) => (c === 'sales' ? null : 'sales'))
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-emerald-700"
                  >
                    <span>Filter export</span>
                    <ChevronDown
                      className={`h-3 w-3 transition-transform ${expandedExportFilter === 'sales' ? 'rotate-180' : ''}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewColsCard((c) => (c === 'sales' ? null : 'sales'))}
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
                  >
                    {previewColsCard === 'sales' ? 'Hide cols' : 'Preview columns'}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={exportingId === 'sales' || estCounts.sales === 0}
                  title={
                    estCounts.sales === 0 ? 'No rows match the current sales filters' : undefined
                  }
                  onClick={() =>
                    handleRunExport(
                      'sales',
                      {
                        dateFrom: salesDateFrom || undefined,
                        dateTo: salesDateTo || undefined,
                        status: salesStatus,
                      },
                      'sales',
                    )
                  }
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-600 hover:text-white disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 disabled:hover:bg-slate-100 disabled:hover:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  {exportingId === 'sales' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  <span>Download CSV</span>
                </button>
              </div>
            </div>

            {/* Locations Export Card */}
            <div className="h-full rounded-2xl border border-slate-200 bg-white p-4 flex flex-col gap-3 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
              <div className="space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                    <MapPin className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-slate-900">Locations</h2>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-600">
                        7 cols · {estCounts.locations.toLocaleString()} rows
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      Bins, zones, pick sequence, slot capacity, and active counts.
                    </p>
                  </div>
                </div>
                <div
                  className={`${expandedExportFilter === 'locations' ? 'grid' : 'hidden'} grid-cols-1 gap-3 pt-1 sm:grid-cols-2`}
                >
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Status</label>
                    <select
                      aria-label="Location status filter"
                      value={locStatus}
                      onChange={(e) => setLocStatus(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 bg-white focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    >
                      <option value="all">All Statuses</option>
                      <option value="active">Active</option>
                      <option value="full">Full</option>
                      <option value="inactive">Archived</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Zone</label>
                    <select
                      aria-label="Location zone filter"
                      value={locZone}
                      onChange={(e) => setLocZone(e.target.value)}
                      className="min-h-[44px] sm:min-h-[36px] sm:h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 bg-white focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    >
                      <option value="all">All Zones</option>
                      {locationZones.map((z) => (
                        <option key={z} value={z}>{z}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
              {previewColsCard === 'locations' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  Location Name, Zone, Prefix, Pick Sequence, Capacity, Current Count, Status
                </div>
              )}
              <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-expanded={expandedExportFilter === 'locations'}
                    onClick={() =>
                      setExpandedExportFilter((c) => (c === 'locations' ? null : 'locations'))
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-emerald-700"
                  >
                    <span>Filter export</span>
                    <ChevronDown
                      className={`h-3 w-3 transition-transform ${expandedExportFilter === 'locations' ? 'rotate-180' : ''}`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewColsCard((c) => (c === 'locations' ? null : 'locations'))}
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
                  >
                    {previewColsCard === 'locations' ? 'Hide cols' : 'Preview columns'}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={exportingId === 'locations' || estCounts.locations === 0}
                  title={
                    estCounts.locations === 0
                      ? 'No rows match the current location filters'
                      : undefined
                  }
                  onClick={() =>
                    handleRunExport('locations', {status: locStatus}, 'locations')
                  }
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-600 hover:text-white disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 disabled:hover:bg-slate-100 disabled:hover:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                >
                  {exportingId === 'locations' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  <span>Download CSV</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB 2: TEMPLATES ────────────────────────────────────────────────── */}
      {activeTab === 'templates' && (
        <div className="space-y-6">
          {[
            {title: 'DeckLedger Core', items: coreTemplates},
            {title: 'Marketplace Templates', items: marketplaceTemplates},
          ].map((group) => (
            <div key={group.title} className="space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">{group.title}</h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {group.items.map((tpl) => {
                  const reqCount = tpl.columns.filter((c) => c.required).length;
                  const optCount = tpl.columns.length - reqCount;
                  return (
                    <div
                      key={tpl.id}
                      className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">{tpl.name}</h3>
                          <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 tabular-nums">
                            {reqCount} req · {optCount} opt
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">{tpl.description}</p>
                      </div>

                      <div className="space-y-2 pt-2 border-t border-slate-100">
                        <div className="flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() => setPreviewTemplate(tpl)}
                            className="inline-flex min-h-[44px] items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 sm:min-h-[36px]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>View Columns</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => handleDownloadTemplate(tpl, false)}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:min-h-[36px]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Download Blank</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadTemplate(tpl, true)}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700 sm:min-h-[36px]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Download Sample</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── TAB 3: IMPORT / UPLOAD (GUIDED 4-STEP WIZARD) ───────────────────── */}
      {activeTab === 'import' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 space-y-6 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          {/* Import from Another Tool */}
          {wizardStep === 1 && (
            <div className="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900">
                  Import from Another Tool
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Switching from SortSwift, TCG Automate, or CardUploader? Drop your export and DeckLedger auto-maps bins, conditions, and images.
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSourcePresetSwitch('auto')}
                    className={`min-h-[44px] sm:min-h-[32px] rounded-full px-2.5 py-0.5 text-[11px] font-semibold border transition-colors ${
                      sourcePreset === 'auto'
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-emerald-200 bg-white text-emerald-800 hover:bg-emerald-50'
                    }`}
                  >
                    Auto-Detect
                  </button>
                  {(Object.keys(IMPORT_SOURCE_PRESETS) as ImportSourcePresetId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSourcePresetSwitch(id)}
                      className={`min-h-[44px] sm:min-h-[32px] rounded-full px-2.5 py-0.5 text-[11px] font-semibold border transition-colors ${
                        sourcePreset === id
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-emerald-200 bg-white text-emerald-800 hover:bg-emerald-50'
                      }`}
                    >
                      {IMPORT_SOURCE_PRESETS[id].label}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => document.getElementById('csv-hub-file-input')?.click()}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Choose Export File</span>
              </button>
            </div>
          )}

          {/* 4-Step Progress Indicator */}
          <div className="border-b border-slate-100 pb-4 text-xs">
            <div className="sm:hidden space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">
                  Step {wizardStep} of {CSV_WIZARD_STEPS.length}
                </span>
                <span className="truncate text-slate-500">
                  {CSV_WIZARD_STEPS.find((step) => step.num === wizardStep)?.label}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-emerald-600 transition-all"
                  style={{width: `${(wizardStep / CSV_WIZARD_STEPS.length) * 100}%`}}
                />
              </div>
            </div>
            <div className="hidden sm:flex flex-wrap items-center gap-2">
              {CSV_WIZARD_STEPS.map((s, idx) => {
                const active = wizardStep === s.num;
                const done = wizardStep > s.num;
                return (
                  <div key={s.num} className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium ${
                        active
                          ? 'bg-emerald-600 text-white'
                          : done
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      <span>{s.num}.</span>
                      <span>{s.label}</span>
                    </span>
                    {idx < CSV_WIZARD_STEPS.length - 1 && <span className="text-slate-300">→</span>}
                  </div>
                );
              })}
            </div>
          </div>

          {/* STEP 1: Select File & Preset */}
          {wizardStep === 1 && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={`rounded-2xl border-2 border-dashed p-10 text-center transition-colors ${
                  dragActive
                    ? 'border-emerald-500 bg-emerald-50/40'
                    : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
                }`}
              >
                <Upload className="mx-auto h-8 w-8 text-emerald-600 mb-3" />
                <p className="text-sm font-medium text-slate-900">
                  {parsingFile ? 'Parsing CSV in background worker…' : 'Drag and drop your `.csv` file here'}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Auto-detects SortSwift, TCG Automate, CardUploader, TCGplayer, ManaBox, Shopify, TCGInventory, Collectr, DeckLedger templates, or Custom CSV.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700">
                    <Upload className="h-3.5 w-3.5" />
                    <span>Choose CSV File</span>
                    <input
                      id="csv-hub-file-input"
                      type="file"
                      accept=".csv,text/csv,.tsv"
                      onChange={handleFileInputChange}
                      className="sr-only"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPasteBox((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <span>{showPasteBox ? 'Hide Paste Box' : 'Paste CSV Text'}</span>
                  </button>
                </div>
              </div>

              {showPasteBox && (
                <div className="space-y-2">
                  <textarea
                    rows={6}
                    value={rawCsvText}
                    onChange={(e) => setRawCsvText(e.target.value)}
                    placeholder="Paste CSV headers and rows here..."
                    className="w-full rounded-xl border border-slate-200 p-3 font-mono text-xs text-slate-700"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleProceedFromPaste}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700"
                    >
                      <span>Continue to Mapping</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: Map Columns */}
          {wizardStep === 2 && (
            <div className="space-y-5">
              {parsedTableState?.truncated && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                  <div>
                    <span className="font-semibold">
                      File truncated to {MAX_CSV_ROWS.toLocaleString()} rows.
                    </span>{' '}
                    This CSV contains{' '}
                    {(parsedTableState.totalRowCount ?? parsedTableState.rows.length).toLocaleString()}{' '}
                    rows. Split it into smaller files to import rows beyond{' '}
                    {MAX_CSV_ROWS.toLocaleString()}.
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3 border border-slate-200">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-medium text-slate-900">{fileName}</span>
                  <span className="text-slate-500 tabular-nums">
                    {parsedTable.rows.length.toLocaleString()} row(s) · {parsedTable.headers.length} column(s)
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">
                    <Sparkles className="h-3 w-3" />
                    <span>
                      {detection
                        ? `Detected ${getImportSourcePresetLabel(detection.presetId)} Export · ${detection.matchedColumns}/${detection.totalColumns} columns matched`
                        : `Detected: ${CSV_PRESET_LABELS[preset]}`}
                    </span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1.5">
                    <label className="text-xs font-medium text-slate-600">Delimiter:</label>
                    <select
                      value={parsedTable.detectedDelimiter}
                      onChange={(e) => handleReParseWithDelimiter(e.target.value as CsvDelimiter)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800"
                    >
                      <option value=",">Comma (,)</option>
                      <option value=";">Semicolon (;)</option>
                      <option value={'\t'}>Tab</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <label className="text-xs font-medium text-slate-600">Decimals:</label>
                    <select
                      value={decimalSeparator}
                      onChange={(e) => setDecimalSeparator(e.target.value as '.' | ',')}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800"
                    >
                      <option value=".">12.50 (Dot)</option>
                      <option value=",">12,50 (Comma)</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <label className="text-xs font-medium text-slate-600">Target Dataset:</label>
                    <select
                      value={dataset}
                      onChange={(e) => handleDatasetSwitch(e.target.value as CsvImportDataset)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                    >
                      <option value="inventory">Inventory</option>
                      <option value="sales">Sales / Orders</option>
                      <option value="locations">Locations</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Saved Custom Mapping Profiles */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-slate-700">Saved Mapping Profiles:</span>
                  {savedProfiles.length === 0 ? (
                    <span className="text-slate-400">None saved yet</span>
                  ) : (
                    savedProfiles.map((prof) => (
                      <span
                        key={prof.id}
                        className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 pl-2.5 pr-1 py-0.5"
                      >
                        <button
                          type="button"
                          onClick={() => handleApplyProfile(prof.id)}
                          className="font-medium text-slate-700 hover:text-emerald-700"
                        >
                          {prof.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProfile(prof.id)}
                          aria-label={`Delete ${prof.name}`}
                          className="rounded-full p-0.5 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </span>
                    ))
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    placeholder="Profile name (e.g. Weekly Distributor)"
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-700 w-52"
                  />
                  <button
                    type="button"
                    disabled={!newProfileName.trim()}
                    onClick={handleSaveProfile}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    <Save className="h-3 w-3" />
                    <span>Save Mapping</span>
                  </button>
                </div>
              </div>

              {/* Inventory import options: source override, conflicts, locations, catalog, pricing */}
              {dataset === 'inventory' && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-xs font-semibold text-slate-900">Source:</span>
                    <button
                      type="button"
                      onClick={() => handleSourcePresetSwitch('auto')}
                      className={`min-h-[44px] sm:min-h-[32px] rounded-lg px-2.5 py-1 text-xs font-semibold border transition-colors ${
                        sourcePreset === 'auto'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Auto-Detect
                    </button>
                    {(Object.keys(IMPORT_SOURCE_PRESETS) as ImportSourcePresetId[]).map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => handleSourcePresetSwitch(id)}
                        className={`min-h-[44px] sm:min-h-[32px] rounded-lg px-2.5 py-1 text-xs font-semibold border transition-colors ${
                          sourcePreset === id
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {IMPORT_SOURCE_PRESETS[id].label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <div className="mb-1.5 text-xs font-semibold text-slate-900">
                        Duplicate / Conflict Handling
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {(
                          [
                            {id: 'add_new', label: 'Add New'},
                            {id: 'merge_qty', label: 'Merge Qty'},
                            {id: 'update_by_sku', label: 'Update by SKU'},
                          ] as const
                        ).map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => handleConflictStrategyChange(option.id)}
                            className={`min-h-[44px] sm:min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-semibold border transition-colors ${
                              conflictStrategy === option.id
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 text-xs font-semibold text-slate-900">Location Mode</div>
                      <div className="flex flex-wrap gap-2">
                        {(
                          [
                            {id: true, label: 'Auto-create from CSV'},
                            {id: false, label: 'Single Default Bin'},
                          ] as const
                        ).map((option) => (
                          <button
                            key={String(option.id)}
                            type="button"
                            onClick={() => setAutoCreateLocations(option.id)}
                            className={`min-h-[44px] sm:min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-semibold border transition-colors ${
                              autoCreateLocations === option.id
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={catalogEnrichEnabled}
                        onChange={(e) => setCatalogEnrichEnabled(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600"
                      />
                      <span>
                        <strong className="font-semibold text-slate-900">
                          Match against Card Catalog for missing prices &amp; images
                        </strong>{' '}
                        (local database lookup, no AI cost)
                      </span>
                    </label>

                    <div>
                      <div className="mb-1 text-[11px] font-medium text-slate-500">
                        Pricing for rows without a CSV price
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="Pricing option for rows missing a CSV price"
                          value={importPricingMode === 'rule' ? 'rule' : importPricingMode}
                          onChange={(e) =>
                            setImportPricingMode(e.target.value as ImportPricingOption)
                          }
                          className="min-h-[44px] sm:min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                        >
                          <option value="csv">Keep CSV prices as-is</option>
                          <option value="market">Use Market Price when missing</option>
                          <option value="rule">Use DeckLedger Price Rule</option>
                        </select>
                        {importPricingMode === 'rule' && (
                          <select
                            aria-label="Price rule for missing CSV prices"
                            value={selectedPriceRuleId}
                            onChange={(e) => setSelectedPriceRuleId(e.target.value)}
                            className="min-h-[44px] sm:min-h-[34px] max-w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                          >
                            <option value="">Best matching active rule</option>
                            {workspace.repricingRules
                              .filter((rule) => rule.is_active !== false)
                              .map((rule) => (
                                <option key={rule.id} value={rule.id}>
                                  {rule.name}
                                </option>
                              ))}
                          </select>
                        )}
                      </div>
                      {importPricingMode === 'rule' &&
                        workspace.repricingRules.filter((rule) => rule.is_active !== false).length === 0 && (
                          <p className="mt-1 text-[11px] text-amber-700">
                            No active Price Rules yet. Missing prices fall back to market price.
                          </p>
                        )}
                    </div>
                  </div>
                </div>
              )}

              {/* Fallback Defaults */}
              {dataset === 'inventory' && (
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Default Game</label>
                    <select
                      value={defaults.game}
                      onChange={(e) => setDefaults((d) => ({...d, game: e.target.value}))}
                      className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs bg-white"
                    >
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Default Condition</label>
                    <select
                      value={defaults.condition}
                      onChange={(e) => setDefaults((d) => ({...d, condition: e.target.value}))}
                      className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs bg-white"
                    >
                      <option value="Near Mint">Near Mint</option>
                      <option value="Lightly Played">Lightly Played</option>
                      <option value="Moderately Played">Moderately Played</option>
                      <option value="Heavily Played">Heavily Played</option>
                      <option value="Damaged">Damaged</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Default Finish</label>
                    <select
                      value={defaults.finish}
                      onChange={(e) => setDefaults((d) => ({...d, finish: e.target.value}))}
                      className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs bg-white"
                    >
                      <option value="Normal">Normal</option>
                      <option value="Foil">Foil</option>
                      <option value="Holo">Holo</option>
                      <option value="Reverse Holo">Reverse Holo</option>
                      <option value="Etched">Etched</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Default Language</label>
                    <input
                      type="text"
                      value={defaults.language}
                      onChange={(e) => setDefaults((d) => ({...d, language: e.target.value}))}
                      className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Default Location</label>
                    <select
                      value={defaults.defaultLocationId}
                      onChange={(e) => setDefaults((d) => ({...d, defaultLocationId: e.target.value}))}
                      className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs bg-white"
                    >
                      <option value="">None</option>
                      {workspace.storageLocations.map((loc) => (
                        <option key={loc.id} value={loc.id}>{loc.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Mapping Rows: mobile cards + desktop sortable/paginated table */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-500 tabular-nums">
                  Showing {pagedMappingRows.length} of {sortedMappingRows.length} fields
                </span>
                <label className="inline-flex items-center gap-2 text-slate-600">
                  <span>Sort</span>
                  <select
                    aria-label="Sort mapping fields"
                    value={mappingSort}
                    onChange={(e) => {
                      setMappingSort(e.target.value as 'default' | 'az');
                      setMappingPage(1);
                    }}
                    className="min-h-[44px] sm:min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
                  >
                    <option value="default">Template order</option>
                    <option value="az">Field A–Z</option>
                  </select>
                </label>
              </div>

              <div className="md:hidden divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {pagedMappingRows.map((row) => {
                  const samples = row.selectedCol
                    ? sampleValuesByCol.get(row.selectedCol) ?? []
                    : [];
                  return (
                    <div key={row.key} className="space-y-2 p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 truncate text-sm font-semibold text-slate-900">
                          {row.label}
                          {row.required && <span className="ml-1 text-rose-500">*</span>}
                        </div>
                        <span className="shrink-0 text-[11px] font-medium text-slate-400">
                          {row.selectedCol ? 'Mapped' : 'Unmapped'}
                        </span>
                      </div>
                      <select
                        aria-label={`CSV column for ${row.label}`}
                        value={row.selectedCol}
                        onChange={(e) => row.onChange(e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base sm:text-xs text-slate-700 focus:border-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        <option value="">— Unmapped —</option>
                        {parsedTable.headers.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                      <div className="truncate text-xs text-slate-500">
                        {samples.length > 0 ? samples.join(' · ') : 'No sample values'}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">DeckLedger Field</th>
                      <th className="px-4 py-2.5 font-medium">Uploaded CSV Column</th>
                      <th className="px-4 py-2.5 font-medium">Live Sample Values (3)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedMappingRows.map((row) => {
                      const samples = row.selectedCol
                        ? sampleValuesByCol.get(row.selectedCol) ?? []
                        : [];
                      return (
                        <tr key={row.key}>
                          <td className="px-4 py-2 font-medium text-slate-800">
                            {row.label}
                            {row.required && <span className="ml-1 text-rose-500">*</span>}
                          </td>
                          <td className="px-4 py-2">
                            <select
                              value={row.selectedCol}
                              onChange={(e) => row.onChange(e.target.value)}
                              className="w-full max-w-xs min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                            >
                              <option value="">— Unmapped —</option>
                              {parsedTable.headers.map((h) => (
                                <option key={h} value={h}>{h}</option>
                              ))}
                            </select>
                          </td>
                          <td className="px-4 py-2 text-slate-500 truncate max-w-xs">
                            {samples.length > 0 ? samples.join(' · ') : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {mappingTotalPages > 1 && (
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                  <button
                    type="button"
                    disabled={safeMappingPage <= 1}
                    onClick={() => setMappingPage((p) => Math.max(1, p - 1))}
                    className="inline-flex min-h-[44px] sm:min-h-[34px] items-center rounded-lg border border-slate-200 bg-white px-3 font-medium disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <span className="tabular-nums">
                    Page {safeMappingPage} of {mappingTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeMappingPage >= mappingTotalPages}
                    onClick={() => setMappingPage((p) => Math.min(mappingTotalPages, p + 1))}
                    className="inline-flex min-h-[44px] sm:min-h-[34px] items-center rounded-lg border border-slate-200 bg-white px-3 font-medium disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setWizardStep(1)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={handleRunValidationAndMatch}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  <span>Validate & Preview</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: Validate & Preview */}
          {wizardStep === 3 && (
            <div className="space-y-5">
              {/* Summary Badges */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5">
                  <div className="text-[11px] font-medium text-emerald-700">New Items</div>
                  <div className="text-lg font-semibold text-emerald-900 tabular-nums mt-0.5">
                    {(duplicateMode === 'separate'
                      ? previewStats.ready
                      : invDiffSummary?.newRowsCount ?? previewStats.ready
                    ).toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5">
                  <div className="text-[11px] font-medium text-blue-700">Matched / Updated</div>
                  <div className="text-lg font-semibold text-blue-900 tabular-nums mt-0.5">
                    {(duplicateMode === 'separate'
                      ? 0
                      : invDiffSummary?.updatedQuantityCount ?? 0
                    ).toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
                  <div className="text-[11px] font-medium text-amber-700">Needs Review</div>
                  <div className="text-lg font-semibold text-amber-900 tabular-nums mt-0.5">
                    {previewStats.needsReview.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3.5">
                  <div className="text-[11px] font-medium text-rose-700">Auto-Created Locations / Errors</div>
                  <div className="text-lg font-semibold text-rose-900 tabular-nums mt-0.5">
                    {`${autoCreateLocations ? missingLocationNames.length : 0} / ${previewStats.invalid.toLocaleString()}`}
                  </div>
                </div>
              </div>

              {matchingCatalog && (
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-600" />
                  <span>Matching rows against card catalog cache in batches…</span>
                </div>
              )}

              {dataset === 'inventory' && preset === 'manapool_manabox' && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 space-y-1">
                  <div className="font-medium">
                    Tip: Mana Pool uses the <code className="font-mono">Purchase price</code> column as your sale price on import.
                  </div>
                  <div className="text-amber-800">
                    Mana Pool ManaBox condition mapping applied: <code className="font-mono">mint</code> → NM · <code className="font-mono">near_mint</code> → LP · <code className="font-mono">excellent/good</code> → MP · <code className="font-mono">light_played/played</code> → HP · <code className="font-mono">poor</code> → DMG.
                  </div>
                </div>
              )}

              {dataset === 'inventory' && preset === 'manapool_native' && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-xs text-emerald-900">
                  <strong>Mana Pool Native:</strong> <code className="font-mono">My Store Price</code> overrides <code className="font-mono">TCG Marketplace Price</code>. Mana Pool&apos;s native CSV loop updates quantity and price only (not conditions).
                </div>
              )}

              {/* Before-You-Commit Diff Preview */}
              {dataset === 'inventory' && invDiffSummary && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-4 py-3 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold">Before-You-Commit Impact: </span>
                    <span className="tabular-nums">
                      +{invDiffSummary.newRowsCount.toLocaleString()} new rows ·{' '}
                      {invDiffSummary.updatedQuantityCount.toLocaleString()} quantities updated ·{' '}
                      {invDiffSummary.priceChangedCount.toLocaleString()} prices changing
                      {invDiffSummary.zeroedOutCount > 0
                        ? ` · ${invDiffSummary.zeroedOutCount.toLocaleString()} zeroed out`
                        : ''}
                      {' '}(net{' '}
                      {invDiffSummary.netValueDelta >= 0 ? '+' : ''}
                      {formatMoney(invDiffSummary.netValueDelta, currencyCtx.baseCurrency)})
                    </span>
                  </div>
                </div>
              )}

              {/* Sales Ambiguous Date Format Prompt */}
              {dataset === 'sales' && ambiguousSalesDates.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <span className="font-medium">Ambiguous dates detected</span> (e.g.{' '}
                    <code className="font-mono">{ambiguousSalesDates.slice(0, 2).join(', ')}</code>). Which format does this file use?
                  </div>
                  <div className="flex items-center gap-2">
                    {(['MM/DD/YYYY', 'DD/MM/YYYY'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => {
                          setSalesDateFormat(fmt);
                          setMappedSalesRows(
                            mapAndValidateSalesCsvRows({
                              headers: parsedTable.headers,
                              rows: parsedTable.rows,
                              mapping: salesMapping,
                              defaultCurrency: defaults.currency,
                              dateFormat: fmt,
                              decimalSeparator,
                            }),
                          );
                        }}
                        className={`rounded-lg px-3 py-1 font-medium border ${
                          salesDateFormat === fmt
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Duplicate Handling, Quantity Mode, Auto-Create Locations & Problem Rows Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
                {dataset === 'inventory' ? (
                  <div className="flex flex-col gap-2.5 text-xs w-full lg:w-auto">
                    <div className="flex flex-wrap items-center gap-4">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-700">Quantity Mode:</span>
                        <select
                          value={quantityMode}
                          onChange={(e) => {
                            setQuantityMode(e.target.value as InventoryQuantityMode);
                            setConfirmFullSync(false);
                          }}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                        >
                          <option value="add">Add to Stock (Additive)</option>
                          <option value="exact">Set Exact Quantity</option>
                          <option value="full_sync">Full Inventory Sync</option>
                        </select>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-700">Duplicates:</span>
                        <select
                          value={duplicateMode}
                          onChange={(e) => setDuplicateMode(e.target.value as DuplicateImportMode)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                        >
                          <option value="merge">Merge & Increment Quantity</option>
                          <option value="separate">Create Separate Row</option>
                        </select>
                      </div>
                      {previewStats.needsReview > 0 && (
                        <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                          <input
                            type="checkbox"
                            checked={includeNeedsReview}
                            onChange={(e) => setIncludeNeedsReview(e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                          />
                          <span>Include Needs Review rows</span>
                        </label>
                      )}
                    </div>

                    {missingLocationNames.length > 0 && (
                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                        <input
                          type="checkbox"
                          checked={autoCreateLocations}
                          onChange={(e) => setAutoCreateLocations(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                        />
                        <span>
                          Create {missingLocationNames.length} new storage location(s) automatically (
                          {missingLocationNames.slice(0, 3).join(', ')}
                          {missingLocationNames.length > 3 ? '…' : ''})
                        </span>
                      </label>
                    )}

                    {quantityMode === 'full_sync' && (
                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-rose-700 font-medium">
                        <input
                          type="checkbox"
                          checked={confirmFullSync}
                          onChange={(e) => setConfirmFullSync(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-rose-300 text-rose-600"
                        />
                        <span>
                          Confirm Full Inventory Sync: set unlisted in-stock items to 0 quantity
                        </span>
                      </label>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-slate-600">
                    {dataset === 'sales'
                      ? 'Sales rows will record historical orders without deducting existing inventory stock.'
                      : 'Locations will upsert by prefix or name.'}
                  </div>
                )}

                {previewStats.problemRecords.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadPreviewProblemRows}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download Problem Rows CSV ({previewStats.problemRecords.length})</span>
                  </button>
                )}
              </div>

              {/* Preview rows: mobile cards + desktop sortable/paginated table */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-500 tabular-nums">
                  Showing {pagedPreviewRows.length} of {sortedPreviewRows.length} preview rows
                </span>
                <label className="inline-flex items-center gap-2 text-slate-600">
                  <span>Sort</span>
                  <select
                    aria-label="Sort preview rows"
                    value={previewSort}
                    onChange={(e) => {
                      setPreviewSort(e.target.value as 'default' | 'row' | 'status');
                      setPreviewPage(1);
                    }}
                    className="min-h-[44px] sm:min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
                  >
                    <option value="default">File order</option>
                    <option value="row">Row number</option>
                    <option value="status">Status</option>
                  </select>
                </label>
              </div>

              <div className="md:hidden divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {pagedPreviewRows.map((row) => (
                  <div key={row.key} className="space-y-2 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 truncate text-sm font-semibold text-slate-900">
                        {row.title}
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          row.statusTone === 'invalid'
                            ? 'bg-rose-50 text-rose-700'
                            : row.statusTone === 'ready'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {row.statusLabel}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 line-clamp-2">{row.detail}</div>
                    <div className="text-[11px] text-slate-400 tabular-nums">Row {row.rowNumber}</div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 max-h-80">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2 font-medium">Row</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Summary</th>
                      <th className="px-3 py-2 font-medium">Details / Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedPreviewRows.map((row) => (
                      <tr key={row.key}>
                        <td className="px-3 py-2 tabular-nums text-slate-500">{row.rowNumber}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              row.statusTone === 'invalid'
                                ? 'bg-rose-50 text-rose-700'
                                : row.statusTone === 'ready'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {row.statusLabel}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-800">{row.title}</td>
                        <td className="px-3 py-2 text-slate-500">{row.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {previewTotalPages > 1 && (
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                  <button
                    type="button"
                    disabled={safePreviewPage <= 1}
                    onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                    className="inline-flex min-h-[44px] sm:min-h-[34px] items-center rounded-lg border border-slate-200 bg-white px-3 font-medium disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <span className="tabular-nums">
                    Page {safePreviewPage} of {previewTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePreviewPage >= previewTotalPages}
                    onClick={() => setPreviewPage((p) => Math.min(previewTotalPages, p + 1))}
                    className="inline-flex min-h-[44px] sm:min-h-[34px] items-center rounded-lg border border-slate-200 bg-white px-3 font-medium disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setWizardStep(2)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back to Mapping</span>
                </button>
                <button
                  type="button"
                  disabled={
                    matchingCatalog ||
                    previewStats.importableCount === 0 ||
                    (dataset === 'inventory' && quantityMode === 'full_sync' && !confirmFullSync)
                  }
                  onClick={handleStartChunkedImport}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <span>Import {previewStats.importableCount.toLocaleString()} Row(s)</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: Chunked Import & Summary */}
          {wizardStep === 4 && (
            <div className="space-y-5 py-2">
              {isImporting ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                    <span>
                      Importing {progressCurrent.toLocaleString()} / {progressTotal.toLocaleString()} rows…
                    </span>
                    <span className="tabular-nums">
                      {progressTotal > 0 ? Math.round((progressCurrent / progressTotal) * 100) : 0}%
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all duration-200"
                      style={{
                        width: `${progressTotal > 0 ? Math.round((progressCurrent / progressTotal) * 100) : 0}%`,
                      }}
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleCancelImport}
                      className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Cancel Import
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="flex items-center gap-2.5">
                    {importSummary.canceled ? (
                      <AlertTriangle className="h-6 w-6 text-amber-500" />
                    ) : (
                      <CheckCircle2 className="h-6 w-6 text-emerald-600" />
                    )}
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        {importSummary.canceled ? 'Import Canceled' : 'Import Complete'}
                      </h3>
                      <p className="text-xs text-slate-500">{fileName}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
                      <div className="text-[11px] font-medium text-emerald-700">Added</div>
                      <div className="text-lg font-semibold text-emerald-900 tabular-nums mt-0.5">
                        {importSummary.added.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                      <div className="text-[11px] font-medium text-slate-600">Updated / Merged</div>
                      <div className="text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
                        {importSummary.merged.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
                      <div className="text-[11px] font-medium text-amber-700">Skipped</div>
                      <div className="text-lg font-semibold text-amber-900 tabular-nums mt-0.5">
                        {importSummary.skipped.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3.5">
                      <div className="text-[11px] font-medium text-rose-700">Failed</div>
                      <div className="text-lg font-semibold text-rose-900 tabular-nums mt-0.5">
                        {importSummary.failed.toLocaleString()}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    {previewStats.problemRecords.length > 0 ? (
                      <button
                        type="button"
                        onClick={handleDownloadPreviewProblemRows}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:min-h-[36px]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download Problem Rows CSV</span>
                      </button>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      onClick={handleResetWizard}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700 sm:min-h-[36px]"
                    >
                      <span>Import Another File</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── RECENT CSV ACTIVITY LOG ─────────────────────────────────────────── */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Recent CSV Activity</h2>
            <p className="text-xs text-slate-500">Latest imports and exports logged to your workspace.</p>
          </div>
          <span className="text-xs text-slate-400 tabular-nums">
            {csvActivityRows.length} recent
          </span>
        </div>

        {csvActivityRows.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-slate-700">No CSV imports or exports yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Download a filtered dataset or upload a spreadsheet to get started.
            </p>
            <div className="mt-3 flex items-center justify-center gap-3 text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('export');
                  window.scrollTo({top: 0, behavior: 'smooth'});
                }}
                className="inline-flex min-h-[44px] items-center text-emerald-700 hover:underline sm:min-h-[36px]"
              >
                Export Inventory
              </button>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('import');
                  window.scrollTo({top: 0, behavior: 'smooth'});
                }}
                className="inline-flex min-h-[44px] items-center text-emerald-700 hover:underline sm:min-h-[36px]"
              >
                Upload a CSV
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/60 px-4 py-2.5 text-xs">
              <span className="text-slate-500 tabular-nums">
                Showing {pagedActivityRows.length} of {sortedActivityRows.length} entries
              </span>
              <label className="inline-flex items-center gap-2 text-slate-600">
                <span>Sort</span>
                <select
                  aria-label="Sort CSV activity"
                  value={activitySort}
                  onChange={(e) => {
                    setActivitySort(e.target.value as 'newest' | 'oldest' | 'action' | 'dataset');
                    setActivityPage(1);
                  }}
                  className="min-h-[44px] sm:min-h-[34px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="action">Action</option>
                  <option value="dataset">Dataset</option>
                </select>
              </label>
            </div>

            <div className="md:hidden divide-y divide-slate-200">
              {pagedActivityRows.map((item) => {
                const entry = item.entry;
                return (
                  <div key={entry.id} className="space-y-2 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-slate-900">
                          {item.datasetLabel} · {item.filenameLabel}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                          {item.timestampLabel}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          item.isExport
                            ? 'bg-slate-100 text-slate-700'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {item.isExport ? 'Export' : 'Import'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                      <span className="font-medium tabular-nums">{item.rowSummary}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.statusLabel}</span>
                    </div>
                    {(item.canRollback || item.problemRows.length > 0) && (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
                        {item.problemRows.length > 0 && (
                          <button
                            type="button"
                            onClick={() => handleDownloadActivityProblemRows(entry)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Problem Rows ({item.problemRows.length})</span>
                          </button>
                        )}
                        {item.canRollback && (
                          <button
                            type="button"
                            disabled={rollingBackId !== null}
                            onClick={() => setPendingRollbackEntry(entry)}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                          >
                            {rollingBackId === entry.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3.5 w-3.5" />
                            )}
                            <span>Rollback</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Timestamp</th>
                  <th className="px-4 py-2.5 font-medium">Action</th>
                  <th className="px-4 py-2.5 font-medium">Dataset Type</th>
                  <th className="px-4 py-2.5 font-medium">Filename</th>
                  <th className="px-4 py-2.5 font-medium">Row Summary</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  {showActivityActionsColumn && (
                    <th className="sticky right-0 bg-slate-50 px-4 py-2.5 font-medium text-right">
                      Actions
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pagedActivityRows.map(({entry}) => {
                  const meta = entry.metadata ?? {};
                  const isExport = entry.action === 'csv.exported';
                  const datasetLabel =
                    typeof meta.dataset === 'string'
                      ? meta.dataset
                      : entry.entity_type === 'order'
                        ? 'Sales'
                        : entry.entity_type === 'storage_location'
                          ? 'Locations'
                          : 'Inventory';
                  const filenameLabel =
                    typeof meta.filename === 'string' ? meta.filename : '—';
                  const rowSummary = isExport
                    ? `${Number(meta.rowCount ?? 0).toLocaleString()} exported`
                    : `${Number(meta.added ?? 0).toLocaleString()} added · ${Number(meta.merged ?? 0).toLocaleString()} merged · ${Number(meta.skipped ?? 0).toLocaleString()} skipped`;
                  const statusLabel =
                    typeof meta.status === 'string'
                      ? meta.status
                      : Number(meta.errors ?? 0) > 0
                        ? 'Completed with errors'
                        : 'Completed';
                  const problemRows = Array.isArray(meta.problem_rows) ? meta.problem_rows : [];
                  const rollbackMeta = (meta.rollback ?? {}) as {
                    created_ids?: string[];
                    previous_snapshots?: unknown[];
                  };
                  const canRollback =
                    !isExport &&
                    !meta.rolled_back_at &&
                    Boolean(meta.import_batch_id) &&
                    ((Array.isArray(rollbackMeta.created_ids) && rollbackMeta.created_ids.length > 0) ||
                      (Array.isArray(rollbackMeta.previous_snapshots) &&
                        rollbackMeta.previous_snapshots.length > 0));

                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap tabular-nums">
                        {new Date(entry.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            isExport
                              ? 'bg-slate-100 text-slate-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {isExport ? 'Export' : 'Import'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-medium text-slate-800">{datasetLabel}</td>
                      <td className="px-4 py-2.5 text-slate-600 font-mono text-[11px]">
                        {filenameLabel}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 tabular-nums">{rowSummary}</td>
                      <td className="px-4 py-2.5 text-slate-600">{statusLabel}</td>
                      {showActivityActionsColumn && (
                      <td className="sticky right-0 bg-white px-4 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        {problemRows.length > 0 && (
                          <button
                            type="button"
                            onClick={() => handleDownloadActivityProblemRows(entry)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Download className="h-3 w-3" />
                            <span>Problem Rows ({problemRows.length})</span>
                          </button>
                        )}
                        {canRollback && (
                          <button
                            type="button"
                            disabled={rollingBackId !== null}
                            onClick={() => setPendingRollbackEntry(entry)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                          >
                            {rollingBackId === entry.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3 w-3" />
                            )}
                            <span>Rollback</span>
                          </button>
                        )}
                      </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>

            {activityTotalPages > 1 && (
              <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
                <button
                  type="button"
                  disabled={safeActivityPage <= 1}
                  onClick={() => setActivityPage((p) => Math.max(1, p - 1))}
                  className="inline-flex min-h-[44px] sm:min-h-[34px] items-center rounded-lg border border-slate-200 bg-white px-3 font-medium disabled:opacity-40"
                >
                  Prev
                </button>
                <span className="tabular-nums">
                  Page {safeActivityPage} of {activityTotalPages}
                </span>
                <button
                  type="button"
                  disabled={safeActivityPage >= activityTotalPages}
                  onClick={() => setActivityPage((p) => Math.min(activityTotalPages, p + 1))}
                  className="inline-flex min-h-[44px] sm:min-h-[34px] items-center rounded-lg border border-slate-200 bg-white px-3 font-medium disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* ── VIEW COLUMNS MODAL ──────────────────────────────────────────────── */}
      {previewTemplate &&
        createPortal(
          <div
            ref={previewDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={`${previewTemplate.name} columns preview`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setPreviewTemplate(null);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 outline-none"
          >
            <div className="flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {previewTemplate.name} Columns
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">{previewTemplate.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewTemplate(null)}
                  aria-label="Close template preview"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 sm:min-h-[36px] sm:min-w-[36px]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100 px-5 py-2">
                {previewTemplate.columns.map((col) => (
                  <div key={col.name} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div>
                      <div className="font-medium text-slate-900">{col.name}</div>
                      <div className="text-slate-500 mt-0.5">{col.description}</div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        col.required
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {col.required ? 'Required' : 'Optional'}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-slate-50">
                <button
                  type="button"
                  onClick={() => {
                    handleDownloadTemplate(previewTemplate, false);
                    setPreviewTemplate(null);
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Download Blank
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleDownloadTemplate(previewTemplate, true);
                    setPreviewTemplate(null);
                  }}
                  className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  Download Sample
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {pendingRollbackEntry && (() => {
        const rollback = (pendingRollbackEntry.metadata?.rollback ?? {}) as {
          created_ids?: string[];
          previous_snapshots?: InventoryRollbackSnapshot[];
        };
        const createdCount = Array.isArray(rollback.created_ids) ? rollback.created_ids.length : 0;
        const restoredCount = Array.isArray(rollback.previous_snapshots)
          ? rollback.previous_snapshots.length
          : 0;
        const busy = rollingBackId !== null;
        return (
          <Modal
            onClose={() => {
              if (!busy) setPendingRollbackEntry(null);
            }}
            title="Rollback this import?"
            subtitle="The import will be reversed and the activity log will record the rollback."
            maxWidth="max-w-md"
            closeOnBackdrop={!busy}
            footer={
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPendingRollbackEntry(null)}
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const entry = pendingRollbackEntry;
                    void handleRollbackImport(entry).finally(() => setPendingRollbackEntry(null));
                  }}
                  className="inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {busy ? 'Rolling back...' : 'Rollback import'}
                </button>
              </>
            }
          >
            <p className="text-sm leading-relaxed text-slate-600">
              This will remove <strong className="tabular-nums text-slate-900">{createdCount}</strong>{' '}
              created {createdCount === 1 ? 'row' : 'rows'} and restore{' '}
              <strong className="tabular-nums text-slate-900">{restoredCount}</strong>{' '}
              previously updated {restoredCount === 1 ? 'row' : 'rows'}. This action cannot be undone.
            </p>
          </Modal>
        );
      })()}
    </div>
  );
}
