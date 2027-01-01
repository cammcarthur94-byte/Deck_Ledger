import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent} from 'react';
import {createPortal} from 'react-dom';
import {useFocusTrap} from '@/src/hooks/useFocusTrap';
import {useToast} from '@/src/components/ui/ToastProvider';
import {convertAmount, formatMoney, getOrgCurrencyContext} from '@/src/lib/currency';
import {
  buildInitialColumnMapping,
  buildProblemRowsCsv,
  CSV_PRESET_LABELS,
  DECKLEDGER_IMPORT_FIELDS,
  DECKLEDGER_TEMPLATE_CSV,
  mapAndValidateCsvRows,
  MAX_CSV_FILE_BYTES,
  parseRawCsvTable,
  planInventoryImportBatch,
  type CsvColumnMapping,
  type CsvImportPresetId,
  type ImportDefaults,
  type MappedCsvImportRow,
} from '@/src/lib/inventory/csvImporter';
import {
  buildSourceMapping,
  detectImportSource,
  getImportSourcePresetLabel,
  IMPORT_SOURCE_PRESETS,
  type ImportSourceDetection,
  type ImportSourcePresetId,
} from '@/src/lib/csv/importPresets';
import type {ImportConflictMode} from '@/src/lib/csv/importEngine';
import {downloadCsvFile} from '@/src/lib/marketplaces/csvExport';
import {getSupabaseAuthHeaders} from '@/src/lib/supabaseClient';
import {persistWorkspaceDiff} from '@/src/lib/workspaceDb';
import type {SupportedCurrency, TenantWorkspace} from '@/src/types/domain';

type WizardStep = 'upload' | 'mapping' | 'preview' | 'importing' | 'done';

interface CsvImportModalProps {
  open: boolean;
  onClose: () => void;
  workspace: TenantWorkspace;
  categories: string[];
  mode: 'demo' | 'supabase';
  actorLabel?: string;
  onImportComplete: () => Promise<void>;
}

const IMPORT_CHUNK_SIZE = 150;

export function CsvImportModal({
  open,
  onClose,
  workspace,
  categories,
  mode,
  actorLabel,
  onImportComplete,
}: CsvImportModalProps) {
  const {pushToast} = useToast();
  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );

  const [step, setStep] = useState<WizardStep>('upload');
  const [fileName, setFileName] = useState<string>('inventory-import.csv');
  const [rawCsvText, setRawCsvText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const [preset, setPreset] = useState<CsvImportPresetId>('custom');
  const [sourcePreset, setSourcePreset] = useState<ImportSourcePresetId | 'auto'>('auto');
  const [detection, setDetection] = useState<ImportSourceDetection | null>(null);
  const [conflictStrategy, setConflictStrategy] = useState<ImportConflictMode>('add_new');
  const [locationMode, setLocationMode] = useState<'csv' | 'single'>('csv');
  const [enrichCatalog, setEnrichCatalog] = useState(true);
  const [mapping, setMapping] = useState<CsvColumnMapping>({});
  const [defaults, setDefaults] = useState<ImportDefaults>({
    game: categories[0] ?? 'Magic: The Gathering',
    condition: 'Near Mint',
    language: 'English',
    finish: 'Normal',
    currency: currencyCtx.baseCurrency,
    defaultLocationId: workspace.storageLocations[0]?.id ?? '',
  });

  const [mappedRows, setMappedRows] = useState<MappedCsvImportRow[]>([]);
  const [matchingCatalog, setMatchingCatalog] = useState(false);
  const [includeNeedsReview, setIncludeNeedsReview] = useState(true);
  const effectiveDuplicateMode = conflictStrategy === 'add_new' ? 'separate' : 'merge';
  const effectiveQuantityMode = conflictStrategy === 'update_by_sku' ? 'exact' : 'add';

  const [progressCurrent, setProgressCurrent] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [summary, setSummary] = useState({
    added: 0,
    merged: 0,
    skipped: 0,
    failed: 0,
  });

  const cancelRequestedRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open, step !== 'importing' ? onClose : undefined);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  const parsedTable = useMemo(() => parseRawCsvTable(rawCsvText), [rawCsvText]);

  // Reset state cleanly when modal opens
  useEffect(() => {
    if (!open) return;
    setStep('upload');
    setFileName('inventory-import.csv');
    setRawCsvText('');
    setShowPasteBox(false);
    setDragActive(false);
    setPreset('custom');
    setSourcePreset('auto');
    setDetection(null);
    setConflictStrategy('add_new');
    setLocationMode('csv');
    setEnrichCatalog(true);
    setMapping({});
    setMappedRows([]);
    setMatchingCatalog(false);
    setIncludeNeedsReview(true);
    setProgressCurrent(0);
    setProgressTotal(0);
    setSummary({added: 0, merged: 0, skipped: 0, failed: 0});
    setDefaults({
      game: categories[0] ?? 'Magic: The Gathering',
      condition: 'Near Mint',
      language: 'English',
      finish: 'Normal',
      currency: currencyCtx.baseCurrency,
      defaultLocationId: workspace.storageLocations[0]?.id ?? '',
    });
  }, [open, categories, currencyCtx.baseCurrency, workspace.storageLocations]);

  if (!open) return null;

  const loadCsvContent = (text: string, name: string) => {
    const table = parseRawCsvTable(text);
    if (table.headers.length === 0 || table.rows.length === 0) {
      pushToast({
        tone: 'warning',
        title: 'CSV looks empty',
        description: 'Make sure the file has a header row and at least one card row.',
      });
      return;
    }
    const detected = detectImportSource(table.headers);
    const chosenSource: ImportSourcePresetId =
      sourcePreset === 'auto' ? detected.presetId : sourcePreset;
    const chosenMapping =
      sourcePreset === 'auto'
        ? detected.suggestedMapping
        : buildSourceMapping(table.headers, sourcePreset);
    const legacyPreset: CsvImportPresetId =
      chosenSource === 'tcgplayer'
        ? 'tcgplayer'
        : chosenSource === 'manabox'
          ? 'manabox'
          : 'custom';
    setFileName(name);
    setRawCsvText(text);
    setDetection({...detected, presetId: chosenSource, suggestedMapping: chosenMapping});
    setPreset(legacyPreset);
    setMapping({
      ...buildInitialColumnMapping(table.headers, legacyPreset),
      ...chosenMapping,
    });
    setStep('mapping');
  };

  const handleFile = async (file: File) => {
    if (file.size > MAX_CSV_FILE_BYTES) {
      pushToast({
        tone: 'error',
        title: 'File too large',
        description: 'Please split CSV files larger than 15 MB into smaller batches.',
      });
      return;
    }
    const text = await file.text();
    loadCsvContent(text, file.name);
  };

  const handleFileInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await handleFile(file);
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await handleFile(file);
  };

  const handleSourcePresetSwitch = (nextPreset: ImportSourcePresetId | 'auto') => {
    setSourcePreset(nextPreset);
    if (parsedTable.headers.length === 0) return;
    const detected = detectImportSource(parsedTable.headers);
    const resolvedId: ImportSourcePresetId =
      nextPreset === 'auto' ? detected.presetId : nextPreset;
    const nextMapping =
      nextPreset === 'auto'
        ? detected.suggestedMapping
        : buildSourceMapping(parsedTable.headers, nextPreset);
    const legacyPreset: CsvImportPresetId =
      resolvedId === 'tcgplayer'
        ? 'tcgplayer'
        : resolvedId === 'manabox'
          ? 'manabox'
          : 'custom';
    setDetection({...detected, presetId: resolvedId, suggestedMapping: nextMapping});
    setPreset(legacyPreset);
    setMapping({
      ...buildInitialColumnMapping(parsedTable.headers, legacyPreset),
      ...nextMapping,
    });
  };

  const getSampleValues = (csvCol?: string): string[] => {
    if (!csvCol) return [];
    const idx = parsedTable.headers.indexOf(csvCol);
    if (idx < 0) return [];
    return parsedTable.rows
      .slice(0, 3)
      .map((r) => (r[idx] ?? '').trim())
      .filter((v) => v.length > 0);
  };

  const handleRunPreviewAndMatch = async () => {
    if (!mapping.title || !mapping.quantity) {
      pushToast({
        tone: 'warning',
        title: 'Map required columns',
        description: 'Please map both Title / Card Name and Quantity before continuing.',
      });
      return;
    }

    const initialMapped = mapAndValidateCsvRows({
      headers: parsedTable.headers,
      rows: parsedTable.rows,
      mapping,
      defaults,
    });
    setMappedRows(initialMapped);
    setStep('preview');

    const validRows = initialMapped.filter((r) => r.validationStatus === 'valid');
    if (validRows.length === 0) return;

    if (!enrichCatalog || mode !== 'supabase') {
      // Catalog enrichment off or demo/local mode: skip remote catalog lookup.
      setMappedRows((prev) =>
        prev.map((r) =>
          r.validationStatus === 'invalid'
            ? r
            : r.set_name && r.set_name !== 'Unknown Set'
              ? {...r, matchStatus: 'matched', matchReason: 'Ready (local workspace)'}
              : {...r, matchStatus: 'needs_review', matchReason: 'Missing set name'},
        ),
      );
      return;
    }

    setMatchingCatalog(true);
    try {
      const authHeaders = await getSupabaseAuthHeaders();
      const matchedMap = new Map<
        number,
        {
          matchStatus: 'matched' | 'needs_review';
          game?: string;
          set_name?: string;
          set_code?: string;
          rarity?: string;
          market_price_usd?: number | null;
          image_url?: string | null;
          tcgplayer_id?: string | null;
          matchReason?: string;
        }
      >();

      for (let i = 0; i < validRows.length; i += 200) {
        const chunk = validRows.slice(i, i + 200);
        const res = await fetch('/api/inventory/import-match', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders,
          },
          body: JSON.stringify({
            rows: chunk.map((r) => ({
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
        if (!res.ok) {
          throw new Error(`Catalog match failed (${res.status})`);
        }
        const json = (await res.json()) as {
          results: Array<{
            rowNumber: number;
            matchStatus: 'matched' | 'needs_review';
            game?: string;
            set_name?: string;
            set_code?: string;
            rarity?: string;
            market_price_usd?: number | null;
            image_url?: string | null;
            tcgplayer_id?: string | null;
            matchReason?: string;
          }>;
        };
        for (const item of json.results ?? []) {
          matchedMap.set(item.rowNumber, item);
        }
      }

      setMappedRows((prev) =>
        prev.map((row) => {
          if (row.validationStatus === 'invalid') return row;
          const m = matchedMap.get(row.rowNumber);
          if (!m) return {...row, matchStatus: 'needs_review'};
          const usd = m.market_price_usd ?? null;
          const convertedPrice =
            row.market_price !== null
              ? row.market_price
              : usd !== null
                ? convertAmount(
                    usd,
                    'USD',
                    currencyCtx.baseCurrency,
                    currencyCtx.fxRates,
                    currencyCtx.fxBufferPct,
                  )
                : null;
          return {
            ...row,
            matchStatus: m.matchStatus,
            game: m.game || row.game,
            set_name: m.set_name || row.set_name,
            set_code: m.set_code || row.set_code,
            rarity: m.rarity || row.rarity,
            market_price_usd: usd,
            market_price: convertedPrice,
            matchedImageUrl: m.image_url ?? null,
            tcgplayer_id: m.tcgplayer_id ?? row.tcgplayer_id,
            matchReason: m.matchReason,
          };
        }),
      );
    } catch (err) {
      pushToast({
        tone: 'warning',
        title: 'Catalog matching unavailable',
        description:
          err instanceof Error
            ? `${err.message}. You can still import rows as-is.`
            : 'You can still import rows as-is.',
      });
      setMappedRows((prev) =>
        prev.map((r) =>
          r.validationStatus === 'invalid'
            ? r
            : {...r, matchStatus: 'needs_review', matchReason: 'Catalog lookup skipped'},
        ),
      );
    } finally {
      setMatchingCatalog(false);
    }
  };

  const matchedCount = useMemo(
    () => mappedRows.filter((r) => r.matchStatus === 'matched').length,
    [mappedRows],
  );
  const needsReviewCount = useMemo(
    () => mappedRows.filter((r) => r.matchStatus === 'needs_review').length,
    [mappedRows],
  );
  const invalidCount = useMemo(
    () => mappedRows.filter((r) => r.validationStatus === 'invalid').length,
    [mappedRows],
  );
  const newItemsCount = useMemo(
    () => mappedRows.filter((r) => r.validationStatus === 'valid').length,
    [mappedRows],
  );
  const autoCreatedLocationCount = useMemo(() => {
    if (locationMode !== 'csv') return 0;
    const existing = new Set(
      workspace.storageLocations.map((loc) => loc.name.trim().toLowerCase()),
    );
    const names = new Set(
      mappedRows
        .filter((r) => r.validationStatus === 'valid')
        .map((r) => (r.location_name ?? '').trim())
        .filter(Boolean),
    );
    return Array.from(names).filter((name) => !existing.has(name.toLowerCase())).length;
  }, [mappedRows, locationMode, workspace.storageLocations]);
  const rowsToImport = useMemo(
    () =>
      mappedRows.filter(
        (r) =>
          r.validationStatus === 'valid' &&
          (r.matchStatus !== 'needs_review' || includeNeedsReview),
      ),
    [mappedRows, includeNeedsReview],
  );

  const handleStartImport = async () => {
    if (rowsToImport.length === 0) return;

    cancelRequestedRef.current = false;
    setStep('importing');
    setProgressCurrent(0);
    setProgressTotal(rowsToImport.length);

    const skippedInitial = mappedRows.length - rowsToImport.length - invalidCount;
    let added = 0;
    let merged = 0;
    let failed = 0;
    let processed = 0;

    try {
      if (mode === 'supabase') {
        const authHeaders = await getSupabaseAuthHeaders();
        for (let i = 0; i < rowsToImport.length; i += IMPORT_CHUNK_SIZE) {
          if (cancelRequestedRef.current) break;
          const chunk = rowsToImport.slice(i, i + IMPORT_CHUNK_SIZE);
          const isFinalChunk = i + IMPORT_CHUNK_SIZE >= rowsToImport.length;

          const controller = new AbortController();
          abortControllerRef.current = controller;

          try {
            const res = await fetch('/api/inventory/import-commit', {
              method: 'POST',
              signal: controller.signal,
              headers: {
                'Content-Type': 'application/json',
                ...authHeaders,
              },
              body: JSON.stringify({
                rows: chunk,
                duplicateMode: effectiveDuplicateMode,
                quantityMode: effectiveQuantityMode,
                locationMode,
                defaultLocationId: defaults.defaultLocationId || null,
                ...(isFinalChunk
                  ? {
                      finalizeLog: {
                        filename: fileName,
                        totalRows: mappedRows.length,
                        added: added + chunk.length, // updated accurately below if needed
                        merged,
                        skipped: skippedInitial,
                        errors: invalidCount + failed,
                      },
                    }
                  : {}),
              }),
            });

            if (!res.ok) {
              failed += chunk.length;
            } else {
              const json = (await res.json()) as {addedCount: number; mergedCount: number};
              added += json.addedCount;
              merged += json.mergedCount;
            }
          } catch (err) {
            if (cancelRequestedRef.current) break;
            failed += chunk.length;
          }

          processed += chunk.length;
          setProgressCurrent(processed);
        }
      } else {
        // Demo/local mode chunked persistence
        let runningItems = [...workspace.inventoryItems];
        for (let i = 0; i < rowsToImport.length; i += IMPORT_CHUNK_SIZE) {
          if (cancelRequestedRef.current) break;
          const chunk = rowsToImport.slice(i, i + IMPORT_CHUNK_SIZE);
          const plan = planInventoryImportBatch({
            orgId: workspace.organization.id,
            rows: chunk,
            existingItems: runningItems,
            locations: workspace.storageLocations,
            defaultLocationId: defaults.defaultLocationId || null,
            duplicateMode: effectiveDuplicateMode,
            quantityMode: effectiveQuantityMode,
            organization: workspace.organization,
          });
          added += plan.addedCount;
          merged += plan.mergedCount;
          runningItems = [
            ...runningItems.filter((item) => !plan.updates.some((u) => u.id === item.id)),
            ...plan.updates,
            ...plan.inserts,
          ];
          const isFinalChunk = i + IMPORT_CHUNK_SIZE >= rowsToImport.length;
          await persistWorkspaceDiff(workspace.organization.id, {
            inventoryItems: {upserts: [...plan.updates, ...plan.inserts]},
            ...(isFinalChunk
              ? {
                  activityLog: {
                    inserts: [
                      {
                        id: crypto.randomUUID(),
                        org_id: workspace.organization.id,
                        actor_user_id: null,
                        actor_label: actorLabel || 'CSV Import',
                        action: 'inventory.csv_imported',
                        entity_type: 'inventory_item',
                        entity_id: plan.inserts[0]?.id ?? plan.updates[0]?.id ?? null,
                        summary: `CSV import (${fileName}): ${added} added, ${merged} merged, ${skippedInitial} skipped, ${invalidCount} errors.`,
                        metadata: {
                          filename: fileName,
                          totalRows: mappedRows.length,
                          added,
                          merged,
                          skipped: skippedInitial,
                          errors: invalidCount,
                        },
                        created_at: new Date().toISOString(),
                      },
                    ],
                  },
                }
              : {}),
          });
          processed += chunk.length;
          setProgressCurrent(processed);
        }
      }

      setSummary({
        added,
        merged,
        skipped: skippedInitial + (rowsToImport.length - processed),
        failed: invalidCount + failed,
      });
      setStep('done');
      await onImportComplete();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Import interrupted',
        description: err instanceof Error ? err.message : 'Could not complete CSV import.',
      });
      setStep('preview');
    } finally {
      abortControllerRef.current = null;
    }
  };

  const handleCancelImport = () => {
    cancelRequestedRef.current = true;
    abortControllerRef.current?.abort();
  };

  const handleDownloadProblemRows = () => {
    const csv = buildProblemRowsCsv(mappedRows);
    const filename = `deckledger-import-review-${Date.now()}.csv`;
    downloadCsvFile(filename, csv);
    pushToast({
      tone: 'success',
      title: 'Problem rows downloaded',
      description: `Saved to ${filename}.`,
    });
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && step !== 'importing') {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="csv-importer-title"
        className="animate-modal-in w-full max-w-4xl rounded-2xl border border-slate-200 bg-white shadow-xl flex flex-col max-h-[calc(100dvh-2rem)]"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 id="csv-importer-title" className="text-base font-bold text-slate-900">
                Import Inventory from CSV
              </h2>
              <p className="text-xs text-slate-500">
                Supports TCGplayer, ManaBox, Collectr, Moxfield, DeckLedger Template, and custom spreadsheets.
              </p>
            </div>
          </div>
          {step !== 'importing' && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close CSV importer"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Step Indicator */}
        <div className="border-b border-slate-100 bg-slate-50/60 px-6 py-2.5 flex items-center gap-4 text-xs font-medium shrink-0 overflow-x-auto">
          {[
            {id: 'upload', label: '1. Upload'},
            {id: 'mapping', label: '2. Map Columns'},
            {id: 'preview', label: '3. Match & Validate'},
            {id: 'done', label: '4. Import'},
          ].map((s) => {
            const active =
              step === s.id || (step === 'importing' && s.id === 'done');
            return (
              <span
                key={s.id}
                className={`whitespace-nowrap ${
                  active ? 'font-bold text-emerald-700' : 'text-slate-500'
                }`}
              >
                {s.label}
              </span>
            );
          })}
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {step === 'upload' && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={`rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
                  dragActive
                    ? 'border-emerald-500 bg-emerald-50/60'
                    : 'border-slate-300 bg-slate-50/50 hover:border-emerald-400'
                }`}
              >
                <Upload className="mx-auto h-8 w-8 text-emerald-600 mb-3" />
                <div className="text-sm font-semibold text-slate-900">
                  Drag and drop your `.csv` file here
                </div>
                <p className="text-xs text-slate-500 mt-1 mb-4">
                  Auto-detects TCGplayer, ManaBox, Collectr, Moxfield, and DeckLedger exports (up to 15 MB).
                </p>
                <div className="mb-4 flex flex-wrap items-center justify-center gap-1.5">
                  {(
                    [
                      {id: 'auto' as const, label: 'Auto-Detect'},
                      ...(Object.keys(IMPORT_SOURCE_PRESETS) as ImportSourcePresetId[]).map((id) => ({
                        id,
                        label: IMPORT_SOURCE_PRESETS[id].label,
                      })),
                    ]
                  ).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => handleSourcePresetSwitch(option.id)}
                      className={`min-h-[44px] rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                        sourcePreset === option.id
                          ? 'bg-emerald-600 text-white'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <label className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    <span>Choose .csv File</span>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleFileInputChange}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      downloadCsvFile('deckledger-inventory-template.csv', DECKLEDGER_TEMPLATE_CSV);
                      pushToast({
                        tone: 'success',
                        title: 'Template downloaded',
                        description: 'Saved to deckledger-inventory-template.csv.',
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    <span>Download DeckLedger Template</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setShowPasteBox((prev) => !prev)}
                  className="text-xs font-semibold text-emerald-700 hover:underline"
                >
                  {showPasteBox ? 'Hide CSV paste box' : 'Or paste raw CSV text'}
                </button>
              </div>

              {showPasteBox && (
                <div className="space-y-2">
                  <textarea
                    rows={6}
                    value={rawCsvText}
                    onChange={(e) => setRawCsvText(e.target.value)}
                    placeholder="Product Name,Set Name,Number,Condition,Add to Quantity,TCG Marketplace Price&#10;Sheoldred the Apocalypse,Dominaria United,107,Near Mint,2,74.50"
                    className="w-full rounded-xl border border-slate-300 p-3 text-xs font-mono-tabular focus:border-emerald-600 focus:outline-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!rawCsvText.trim()}
                      onClick={() => loadCsvContent(rawCsvText, 'pasted-inventory.csv')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <span>Continue to Column Mapping</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 'mapping' && (
            <div className="space-y-5">
              {/* Source Preset Selector */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Sparkles className="h-4 w-4 text-emerald-600" />
                  <span className="font-semibold text-slate-900">
                    {detection
                      ? `Detected ${getImportSourcePresetLabel(detection.presetId)} Export · ${detection.matchedColumns}/${detection.totalColumns} columns matched`
                      : `Detected Format: ${CSV_PRESET_LABELS[preset]}`}
                  </span>
                  <span className="text-slate-500">
                    ({parsedTable.rows.length.toLocaleString()} rows in {fileName})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSourcePresetSwitch('auto')}
                    className={`min-h-[44px] sm:min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                      sourcePreset === 'auto'
                        ? 'bg-emerald-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Auto-Detect
                  </button>
                  {(Object.keys(IMPORT_SOURCE_PRESETS) as ImportSourcePresetId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSourcePresetSwitch(id)}
                      className={`min-h-[44px] sm:min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                        sourcePreset === id
                          ? 'bg-emerald-600 text-white'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {IMPORT_SOURCE_PRESETS[id].label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Sensible Defaults */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 rounded-xl border border-slate-200 p-4">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Default Game
                  </label>
                  <select
                    value={defaults.game}
                    onChange={(e) => setDefaults((d) => ({...d, game: e.target.value}))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Default Condition
                  </label>
                  <select
                    value={defaults.condition}
                    onChange={(e) => setDefaults((d) => ({...d, condition: e.target.value}))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'].map(
                      (c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ),
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Default Language
                  </label>
                  <select
                    value={defaults.language}
                    onChange={(e) => setDefaults((d) => ({...d, language: e.target.value}))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {['English', 'Japanese', 'French', 'German', 'Spanish', 'Italian', 'Korean', 'Chinese'].map(
                      (l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ),
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Default Finish
                  </label>
                  <select
                    value={defaults.finish}
                    onChange={(e) => setDefaults((d) => ({...d, finish: e.target.value}))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {['Normal', 'Foil', 'Holo', 'Reverse Holo', 'Etched'].map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Default Location
                  </label>
                  <select
                    value={defaults.defaultLocationId}
                    onChange={(e) =>
                      setDefaults((d) => ({...d, defaultLocationId: e.target.value}))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="">Unassigned</option>
                    {workspace.storageLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({loc.prefix})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Two-Column Mapping Table with 3 Sample Values */}
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold w-1/3">DeckLedger Field</th>
                      <th className="px-4 py-2.5 font-semibold w-1/3">Detected CSV Column</th>
                      <th className="px-4 py-2.5 font-semibold w-1/3">Sample Preview Values</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {DECKLEDGER_IMPORT_FIELDS.map((field) => {
                      const selectedCol = mapping[field.key] ?? '';
                      const samples = getSampleValues(selectedCol);
                      return (
                        <tr key={field.key} className="hover:bg-slate-50/50">
                          <td className="px-4 py-2 font-medium text-slate-900">
                            {field.label}
                            {field.required && (
                              <span className="ml-1 text-red-600 font-bold">*</span>
                            )}
                          </td>
                          <td className="px-4 py-2">
                            <select
                              aria-label={`Map ${field.label}`}
                              value={selectedCol}
                              onChange={(e) =>
                                setMapping((prev) => ({
                                  ...prev,
                                  [field.key]: e.target.value || undefined,
                                }))
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-600 focus:outline-none"
                            >
                              <option value="">— Skip / Use Default —</option>
                              {parsedTable.headers.map((h) => (
                                <option key={h} value={h}>
                                  {h}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-4 py-2 text-slate-500 truncate max-w-[240px]">
                            {samples.length > 0 ? (
                              <span className="font-mono-tabular text-[11px]">
                                {samples.join(' · ')}
                              </span>
                            ) : (
                              <span className="text-slate-400 italic">Not mapped</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {step === 'preview' && (
            <div className="space-y-4">
              {/* Summary Pills */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{newItemsCount} New Items</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{matchedCount} Matched / Updated</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700">
                    <span>{autoCreatedLocationCount} Auto-Created Locations</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>{needsReviewCount} Needs Review</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs font-semibold text-red-700">
                    <X className="h-3.5 w-3.5" />
                    <span>{invalidCount} Invalid</span>
                  </span>
                  {matchingCatalog && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                      <span>Matching against catalog…</span>
                    </span>
                  )}
                </div>

                {(needsReviewCount > 0 || invalidCount > 0) && (
                  <button
                    type="button"
                    onClick={handleDownloadProblemRows}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    <span>Download Errors-only CSV</span>
                  </button>
                )}
              </div>

              {/* Conflict Strategy, Location Mode & Review Options */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <div>
                  <div className="text-xs font-semibold text-slate-900 mb-1.5">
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
                        onClick={() => setConflictStrategy(option.id)}
                        className={`min-h-[44px] sm:min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                          conflictStrategy === option.id
                            ? 'bg-emerald-600 text-white'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(
                      [
                        {id: 'csv', label: 'Auto-create from CSV'},
                        {id: 'single', label: 'Single Bin'},
                      ] as const
                    ).map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => setLocationMode(option.id)}
                        className={`min-h-[44px] sm:min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                          locationMode === option.id
                            ? 'bg-emerald-600 text-white'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enrichCatalog}
                      onChange={(e) => setEnrichCatalog(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>
                      <strong className="font-semibold text-slate-900">
                        Match against Card Catalog for missing prices &amp; images
                      </strong>{' '}
                      (local database lookup, no AI cost)
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeNeedsReview}
                      onChange={(e) => setIncludeNeedsReview(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>
                      <strong className="font-semibold text-slate-900">
                        Import Needs Review rows as-is
                      </strong>{' '}
                      (flags unmatched/ambiguous printings with a manual review note)
                    </span>
                  </label>
                </div>
              </div>

              {/* Validation & Match Preview Table */}
              <div className="hidden md:block rounded-xl border border-slate-200 overflow-x-auto max-h-[340px]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Row</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 font-semibold">Card</th>
                      <th className="px-3 py-2 font-semibold">Set / #</th>
                      <th className="px-3 py-2 font-semibold">Cond / Finish</th>
                      <th className="px-3 py-2 font-semibold text-right">Qty</th>
                      <th className="px-3 py-2 font-semibold text-right">Market</th>
                      <th className="px-3 py-2 font-semibold">Notes / Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {mappedRows.slice(0, 150).map((row) => (
                      <tr key={row.rowNumber} className="hover:bg-slate-50/50">
                        <td className="px-3 py-2 tabular-nums text-slate-500">
                          {row.rowNumber}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {row.validationStatus === 'invalid' ? (
                            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                              Invalid
                            </span>
                          ) : row.matchStatus === 'matched' ? (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                              Matched
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                              Needs Review
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-semibold text-slate-900">
                          {row.title || '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {row.set_name}
                          {row.collector_number ? ` #${row.collector_number}` : ''}
                        </td>
                        <td className="px-3 py-2 text-slate-600 whitespace-nowrap">
                          {row.condition} · {row.finish}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums font-semibold">
                          {row.quantity}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                          {row.market_price !== null
                            ? formatMoney(row.market_price, currencyCtx.baseCurrency)
                            : '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-500 max-w-[220px] truncate">
                          {row.matchReason || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="md:hidden space-y-2">
                {mappedRows.slice(0, 40).map((row) => (
                  <div
                    key={row.rowNumber}
                    className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 truncate">{row.title || '—'}</span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          row.validationStatus === 'invalid'
                            ? 'bg-red-50 text-red-700'
                            : row.matchStatus === 'matched'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {row.validationStatus === 'invalid'
                          ? 'Invalid'
                          : row.matchStatus === 'matched'
                            ? 'Matched'
                            : 'Needs Review'}
                      </span>
                    </div>
                    <div className="text-slate-600 mt-0.5">
                      {row.set_name}
                      {row.collector_number ? ` #${row.collector_number}` : ''}
                    </div>
                    <div className="text-slate-500 mt-0.5 tabular-nums">
                      {row.condition} · {row.finish} · Qty {row.quantity}
                      {row.market_price !== null
                        ? ` · ${formatMoney(row.market_price, currencyCtx.baseCurrency)}`
                        : ''}
                    </div>
                  </div>
                ))}
              </div>
              {mappedRows.length > 150 && (
                <p className="text-[11px] text-slate-500">
                  Showing first 150 of {mappedRows.length.toLocaleString()} rows in preview. All valid rows will be imported.
                </p>
              )}
            </div>
          )}

          {step === 'importing' && (
            <div className="py-10 text-center space-y-4">
              <Loader2 className="mx-auto h-9 w-9 animate-spin text-emerald-600" />
              <div className="text-sm font-bold text-slate-900">
                Importing {progressCurrent.toLocaleString()} / {progressTotal.toLocaleString()} cards…
              </div>
              <div className="mx-auto max-w-md h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all duration-200"
                  style={{
                    width: `${
                      progressTotal > 0
                        ? Math.round((progressCurrent / progressTotal) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
              <button
                type="button"
                onClick={handleCancelImport}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel Import
              </button>
            </div>
          )}

          {step === 'done' && (
            <div className="py-8 text-center space-y-5">
              <CheckCircle2 className="mx-auto h-11 w-11 text-emerald-600" />
              <div>
                <h3 className="text-base font-bold text-slate-900">CSV Import Complete</h3>
                <p className="text-xs text-slate-500 mt-1">
                  Summary logged to your workspace Activity Log for {fileName}.
                </p>
              </div>
              <div className="mx-auto grid max-w-lg grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                  <div className="text-[11px] font-semibold text-emerald-700">Added</div>
                  <div className="text-xl font-bold tabular-nums text-slate-900">
                    {summary.added}
                  </div>
                </div>
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3">
                  <div className="text-[11px] font-semibold text-blue-700">Merged</div>
                  <div className="text-xl font-bold tabular-nums text-slate-900">
                    {summary.merged}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-semibold text-slate-600">Skipped</div>
                  <div className="text-xl font-bold tabular-nums text-slate-900">
                    {summary.skipped}
                  </div>
                </div>
                <div className="rounded-xl border border-red-200 bg-red-50/60 p-3">
                  <div className="text-[11px] font-semibold text-red-700">Failed</div>
                  <div className="text-xl font-bold tabular-nums text-slate-900">
                    {summary.failed}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] shrink-0 sm:px-6">
          {step === 'upload' && (
            <>
              <span className="text-xs text-slate-500">Starter plan &amp; above</span>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
            </>
          )}

          {step === 'mapping' && (
            <>
              <button
                type="button"
                onClick={() => setStep('upload')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRunPreviewAndMatch()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <span>Match &amp; Preview ({parsedTable.rows.length.toLocaleString()})</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {step === 'preview' && (
            <>
              <button
                type="button"
                onClick={() => setStep('mapping')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Mapping</span>
              </button>
              <button
                type="button"
                disabled={matchingCatalog || rowsToImport.length === 0}
                onClick={() => void handleStartImport()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Import {rowsToImport.length.toLocaleString()} Cards</span>
              </button>
            </>
          )}

          {step === 'importing' && (
            <div className="w-full text-center text-xs text-slate-500">
              Processing in safe 150-row batches…
            </div>
          )}

          {step === 'done' && (
            <div className="w-full flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <span>View Imported Inventory</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
