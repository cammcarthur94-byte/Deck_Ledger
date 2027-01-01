import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  History,
  Keyboard,
  Loader2,
  RefreshCw,
  RotateCcw,
  Shield,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {FEATURES} from '@/src/config/features';
import {InventoryQuotaBanner} from '@/src/components/billing/InventoryQuotaBanner';
import {ScanQuotaBanner} from '@/src/components/billing/ScanQuotaBanner';
import {DataTable, type DataTableColumn, type DataTableFilterDef} from '@/src/components/ui/DataTable';
import {useToast} from '@/src/components/ui/ToastProvider';
import {useHotkeysEnabled} from '@/src/hooks/useHotkeys';
import {
  PAID_SUBSCRIPTION_PLANS,
  resolveWorkspaceBillingRecord,
  SCAN_PACK_ADDON,
  toBillingPlanId,
  type BillingPlanId,
} from '@/src/lib/billing/plans';
import {
  buildWorkspaceCsvArchive,
  buildWorkspaceJsonBackup,
  triggerTextDownload,
} from '@/src/lib/catalog/intelligence';
import {
  convertAmount,
  DEFAULT_FX_RATES,
  formatMoney,
  getOrgCurrencyContext,
  SUPPORTED_CURRENCIES,
} from '@/src/lib/currency';
import {formatCurrency} from '@/src/lib/formatters';
import {
  buildPutAwayItemsFromScanItems,
  groupPutAwayByLocation,
} from '@/src/lib/locations/putAwaySummary';
import {getClosedSessions} from '@/src/lib/scanning/sessions';
import {
  getRuntimeMode,
  runSupabaseConnectionCheck,
  type SupabaseFeatureCheckItem,
} from '@/src/lib/supabaseClient';
import {drawWatermarkedPreview} from '@/src/lib/images/watermark';
import {
  PAID_SAAS_PLANS,
  type ActivityLogEntry,
  type OrgImageSettings,
  type FxRatesMap,
  type PlanTier,
  type ScanSession,
  type SupportedCurrency,
  type TenantWorkspace,
} from '@/src/types/domain';

export type SettingsHubTab = 'general' | 'team' | 'billing' | 'activity' | 'help';

interface ScanAndWorkspaceViewsProps {
  view:
    | 'scanning'
    | 'scan_history'
    | 'activity_log'
    | 'settings'
    | 'help_support';
  workspace: TenantWorkspace;
  categories: string[];
  settingsTab?: SettingsHubTab;
  onSettingsTabChange?: (tab: SettingsHubTab) => void;
  onReopenSession?: (sessionId: string) => Promise<void>;
  onOpenPutAwaySummary?: (session: ScanSession) => void;
  onCreateScanSession: (name: string, mode: 'scan' | 'scan_and_sift') => Promise<void>;
  onCommitScanItem: (scanItemId: string) => Promise<void>;
  onUpdateOrgName: (name: string) => Promise<void>;
  onUpdateOrgSettings?: (settings: OrgImageSettings) => Promise<void>;
  onUpdateOrgCurrency: (payload: {
    baseCurrency: SupportedCurrency;
    fxBufferPct: number;
    fxRates: FxRatesMap;
    fxUpdatedAt?: string | null;
    syncChannelCurrencies?: boolean;
  }) => Promise<void>;
  onChangePlan: (planTier: PlanTier) => Promise<void>;
  onAddCustomCategory: (category: string) => void;
  runtimeMode?: 'demo' | 'supabase';
  onStartPlanCheckout?: (planId: BillingPlanId) => Promise<void>;
  onOpenPricing?: () => void;
  onBuyScanPack?: () => Promise<void>;
  onOpenBillingPortal?: () => Promise<void>;
}

const BACKUP_PREFS_KEY = 'deckledger_backup_prefs_v1';

interface BackupPrefs {
  cadence: 'weekly' | 'daily' | 'monthly' | 'manual';
  lastBackupAt: string | null;
}

function readBackupPrefs(): BackupPrefs {
  if (typeof window === 'undefined' || !window.localStorage) {
    return {cadence: 'weekly', lastBackupAt: null};
  }
  try {
    const raw = window.localStorage.getItem(BACKUP_PREFS_KEY);
    if (raw) {
      return JSON.parse(raw) as BackupPrefs;
    }
  } catch {
    // Fallback to defaults
  }
  return {cadence: 'weekly', lastBackupAt: null};
}

function formatActivityAction(action: string): string {
  const map: Record<string, string> = {
    'order.processed': 'Order Recorded',
    'location.allocated': 'Shelf Slot Assigned',
    'location.transfer': 'Location Transfer',
    'buylist.committed': 'Trade-In Completed',
    'inventory.updated': 'Inventory Edited',
    'price_rule.applied': 'Price Updated',
  };
  return map[action] ?? action.replace(/[._]/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

export function ScanAndWorkspaceViews({
  view,
  workspace,
  categories,
  settingsTab = 'general',
  onSettingsTabChange,
  onReopenSession,
  onOpenPutAwaySummary,
  onCreateScanSession,
  onCommitScanItem: _onCommitScanItem,
  onUpdateOrgName,
  onUpdateOrgSettings,
  onUpdateOrgCurrency,
  onChangePlan,
  onAddCustomCategory,
  runtimeMode = 'demo',
  onStartPlanCheckout,
  onOpenPricing,
  onBuyScanPack,
  onOpenBillingPortal,
}: ScanAndWorkspaceViewsProps) {
  const {showToast} = useToast();
  const [hotkeysEnabled, setHotkeysEnabled] = useHotkeysEnabled();
  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );
  const [reopeningId, setReopeningId] = useState<string | null>(null);
  const [billingBusy, setBillingBusy] = useState<string | null>(null);
  const [orgNameInput, setOrgNameInput] = useState(workspace.organization.name);
  const [baseCurrency, setBaseCurrency] = useState<SupportedCurrency>(currencyCtx.baseCurrency);
  const [fxBufferInput, setFxBufferInput] = useState(String(currencyCtx.fxBufferPct));
  const [cadRateInput, setCadRateInput] = useState(String(currencyCtx.fxRates.CAD));
  const [eurRateInput, setEurRateInput] = useState(String(currencyCtx.fxRates.EUR));
  const [syncChannelsToBase, setSyncChannelsToBase] = useState(true);
  const [savingFx, setSavingFx] = useState(false);
  const [savingShopName, setSavingShopName] = useState(false);
  const [savingWorkspaceSettings, setSavingWorkspaceSettings] = useState(false);
  const [checkingConnection, setCheckingConnection] = useState(false);
  const [connectionChecks, setConnectionChecks] = useState<SupabaseFeatureCheckItem[] | null>(null);
  const [connectedProjectUrl, setConnectedProjectUrl] = useState<string>('');
  const [refreshingFx, setRefreshingFx] = useState(false);
  const [fxNotice, setFxNotice] = useState<string | null>(null);
  const [newCategory, setNewCategory] = useState('');
  const [expandedActivityId, setExpandedActivityId] = useState<string | null>(null);
  const [backupPrefs, setBackupPrefs] = useState<BackupPrefs>(() => readBackupPrefs());
  const [photoThreshold, setPhotoThreshold] = useState(
    String(workspace.organization.settings?.photoSourceThreshold ?? 20),
  );
  const [watermarkEnabled, setWatermarkEnabled] = useState(
    Boolean(workspace.organization.settings?.watermarkEnabled),
  );
  const [watermarkText, setWatermarkText] = useState(
    workspace.organization.settings?.watermarkText ?? workspace.organization.name,
  );
  const [watermarkPosition, setWatermarkPosition] = useState<
    'bottom-right' | 'bottom-left' | 'top-right' | 'center-subtle'
  >(workspace.organization.settings?.watermarkPosition ?? 'bottom-right');
  const [watermarkOpacity, setWatermarkOpacity] = useState(
    workspace.organization.settings?.watermarkOpacity ?? 0.35,
  );
  const [savingPhotoSettings, setSavingPhotoSettings] = useState(false);
  const watermarkPreviewRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const s = workspace.organization.settings;
    setPhotoThreshold(String(s?.photoSourceThreshold ?? 20));
    setWatermarkEnabled(Boolean(s?.watermarkEnabled));
    setWatermarkText(s?.watermarkText ?? workspace.organization.name);
    setWatermarkPosition(s?.watermarkPosition ?? 'bottom-right');
    setWatermarkOpacity(s?.watermarkOpacity ?? 0.35);
  }, [workspace.organization]);

  useEffect(() => {
    if (!watermarkPreviewRef.current) return;
    drawWatermarkedPreview(
      watermarkPreviewRef.current,
      null,
      {
        enabled: watermarkEnabled,
        text: watermarkText || workspace.organization.name,
        position: watermarkPosition,
        opacity: watermarkOpacity,
      },
      {shopName: workspace.organization.name, width: 300, height: 380},
    );
  }, [watermarkEnabled, watermarkText, watermarkPosition, watermarkOpacity, workspace.organization.name]);

  useEffect(() => {
    const nextCtx = getOrgCurrencyContext(workspace.organization);
    setBaseCurrency(nextCtx.baseCurrency);
    setFxBufferInput(String(nextCtx.fxBufferPct));
    setCadRateInput(String(nextCtx.fxRates.CAD));
    setEurRateInput(String(nextCtx.fxRates.EUR));
  }, [workspace.organization]);

  const persistBackupPrefs = (next: BackupPrefs) => {
    setBackupPrefs(next);
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(BACKUP_PREFS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota issues
      }
    }
  };

  if (view === 'scanning' || view === 'scan_history') {
    const closedSessions = getClosedSessions(workspace.scanSessions);

    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <h2 className="text-sm font-semibold text-slate-900">
            Scan History ({closedSessions.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Completed and manually ended scanning sessions. Reopen a manually ended session anytime to pick up where you left off.
          </p>
        </div>

        {closedSessions.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white px-6 py-12 text-center shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
              <History className="h-5 w-5" />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-slate-900">
              No closed scan sessions yet
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Sessions appear here automatically once all cards are added to stock or when you click End Session.
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] divide-y divide-slate-100 overflow-hidden">
            {closedSessions.map((sess) => {
              const sessItems = workspace.scanItems.filter((i) => i.session_id === sess.id);
              const addedCount = sessItems.filter((i) => i.status === 'committed').length;
              const dismissedCount = sessItems.filter((i) => i.status === 'dismissed').length;
              const isCompleted = sess.close_reason === 'completed';
              const closedAtLabel = new Date(
                sess.closed_at ?? sess.updated_at,
              ).toLocaleString();
              const putAwayGroups =
                addedCount > 0
                  ? groupPutAwayByLocation(
                      buildPutAwayItemsFromScanItems({
                        scanItems: sessItems,
                        inventoryItems: workspace.inventoryItems,
                        storageLocations: workspace.storageLocations,
                      }),
                    )
                  : [];

              return (
                <div
                  key={sess.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 hover:bg-slate-50/60 motion-safe:transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{sess.name}</span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                          isCompleted
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-slate-100 text-slate-700'
                        }`}
                      >
                        {isCompleted ? 'Completed' : 'Ended Manually'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                      <span>{addedCount} added to stock</span>
                      {dismissedCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{dismissedCount} unadded</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>Closed {closedAtLabel}</span>
                    </div>
                    {putAwayGroups.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {putAwayGroups.slice(0, 4).map((g) => (
                          <span
                            key={g.locationCode}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50/60 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 tabular-nums"
                          >
                            <span>{g.locationCode}</span>
                            <span className="text-emerald-600/70">·</span>
                            <span>{g.totalQty}</span>
                          </span>
                        ))}
                        {putAwayGroups.length > 4 && (
                          <span className="text-[11px] font-medium text-slate-500">
                            +{putAwayGroups.length - 4} more
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {addedCount > 0 && onOpenPutAwaySummary && (
                      <button
                        type="button"
                        onClick={() => onOpenPutAwaySummary(sess)}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap motion-safe:transition-colors"
                      >
                        <span>Put-Away Summary</span>
                      </button>
                    )}
                    {!isCompleted && onReopenSession && (
                      <button
                        type="button"
                        disabled={reopeningId === sess.id}
                        onClick={() => {
                          setReopeningId(sess.id);
                          void onReopenSession(sess.id)
                            .then(() =>
                              showToast(
                                `Reopened "${sess.name}" — moved back to Continue Previous Scan Session.`,
                                'success',
                              ),
                            )
                            .finally(() => setReopeningId(null));
                        }}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40 hover:text-emerald-800 disabled:opacity-50 whitespace-nowrap motion-safe:transition-colors"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{reopeningId === sess.id ? 'Reopening...' : 'Reopen Session'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (view === 'activity_log') {
    const activityColumns: DataTableColumn<ActivityLogEntry>[] = [
      {
        id: 'summary',
        header: 'Event Summary',
        accessor: (a) => a.summary,
        sortable: true,
        render: (a) => {
          const hasDetails = a.metadata && Object.keys(a.metadata).length > 0;
          const isOpen = expandedActivityId === a.id;
          return (
            <div>
              <div className="text-sm text-slate-900">{a.summary}</div>
              {hasDetails && (
                <button
                  type="button"
                  onClick={() => setExpandedActivityId(isOpen ? null : a.id)}
                  className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                  <span>{isOpen ? 'Hide Details' : 'Details'}</span>
                </button>
              )}
              {isOpen && hasDetails && (
                <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-600 tabular-nums">
                  {Object.entries(a.metadata)
                    .map(([k, v]) => `${k}: ${String(v)}`)
                    .join(' · ')}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: 'action',
        header: 'Type',
        accessor: (a) => formatActivityAction(a.action),
        sortable: true,
        render: (a) => (
          <span className="text-xs font-medium text-slate-700 whitespace-nowrap">
            {formatActivityAction(a.action)}
          </span>
        ),
      },
      {
        id: 'actor',
        header: 'Staff / Source',
        accessor: (a) => a.actor_label,
        sortable: true,
        render: (a) => (
          <span className="text-xs text-slate-700 whitespace-nowrap">{a.actor_label}</span>
        ),
      },
      {
        id: 'created_at',
        header: 'Time',
        accessor: (a) => new Date(a.created_at).getTime(),
        sortable: true,
        align: 'right',
        render: (a) => (
          <span className="tabular-nums text-xs text-slate-500 whitespace-nowrap">
            {new Date(a.created_at).toLocaleString()}
          </span>
        ),
      },
    ];

    const activityFilters: DataTableFilterDef<ActivityLogEntry>[] = [
      {
        id: 'actor',
        label: 'Source',
        options: Array.from(new Set(workspace.activityLog.map((a) => a.actor_label))).map((actor) => ({
          value: actor,
          label: actor,
        })),
        predicate: (row, val) => row.actor_label === val,
      },
    ];

    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Shop Activity History</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Complete record of inventory edits, orders, shelf transfers, trade-ins, and price updates.
          </p>
        </div>

        <DataTable
          rows={workspace.activityLog}
          rowKey={(a) => a.id}
          columns={activityColumns}
          filters={activityFilters}
          searchPlaceholder="Search history by staff member, card, order, or summary..."
          searchAccessor={(a) => `${a.summary} ${a.actor_label} ${formatActivityAction(a.action)}`}
          defaultSort={{columnId: 'created_at', direction: 'desc'}}
          emptyTitle="No activity recorded yet"
          emptyDescription="Actions taken across your shop workspace will appear here automatically."
        />
      </div>
    );
  }

  if (view === 'settings') {
    const handleDownloadJsonBackup = () => {
      const json = buildWorkspaceJsonBackup(workspace);
      const stamp = new Date().toISOString().slice(0, 10);
      triggerTextDownload(
        `deckledger-backup-${workspace.organization.slug}-${stamp}.json`,
        json,
        'application/json;charset=utf-8;',
      );
      persistBackupPrefs({...backupPrefs, lastBackupAt: new Date().toISOString()});
      showToast('Downloaded complete shop JSON backup snapshot.', 'success');
    };

    const handleDownloadCsvArchive = () => {
      const csv = buildWorkspaceCsvArchive(workspace);
      const stamp = new Date().toISOString().slice(0, 10);
      triggerTextDownload(
        `deckledger-catalog-export-${workspace.organization.slug}-${stamp}.csv`,
        csv,
        'text/csv;charset=utf-8;',
      );
      persistBackupPrefs({...backupPrefs, lastBackupAt: new Date().toISOString()});
      showToast('Downloaded full inventory, orders, and listings CSV archive.', 'success');
    };

    const renderActivitySection = () => {
      const activityColumns: DataTableColumn<ActivityLogEntry>[] = [
        {
          id: 'summary',
          header: 'Event Summary',
          accessor: (a) => a.summary,
          sortable: true,
          render: (a) => {
            const hasDetails = a.metadata && Object.keys(a.metadata).length > 0;
            const isOpen = expandedActivityId === a.id;
            return (
              <div>
                <div className="text-sm text-slate-900">{a.summary}</div>
                {hasDetails && (
                  <button
                    type="button"
                    onClick={() => setExpandedActivityId(isOpen ? null : a.id)}
                    className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    <span>{isOpen ? 'Hide Details' : 'Details'}</span>
                  </button>
                )}
                {isOpen && hasDetails && (
                  <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-600 tabular-nums">
                    {Object.entries(a.metadata)
                      .map(([k, v]) => `${k}: ${String(v)}`)
                      .join(' · ')}
                  </div>
                )}
              </div>
            );
          },
        },
        {
          id: 'action',
          header: 'Type',
          accessor: (a) => formatActivityAction(a.action),
          sortable: true,
          render: (a) => (
            <span className="text-xs font-medium text-slate-700 whitespace-nowrap">
              {formatActivityAction(a.action)}
            </span>
          ),
        },
        {
          id: 'actor',
          header: 'Staff / Source',
          accessor: (a) => a.actor_label,
          sortable: true,
          render: (a) => (
            <span className="text-xs text-slate-700 whitespace-nowrap">{a.actor_label}</span>
          ),
        },
        {
          id: 'created_at',
          header: 'Time',
          accessor: (a) => new Date(a.created_at).getTime(),
          sortable: true,
          align: 'right',
          render: (a) => (
            <span className="tabular-nums text-xs text-slate-500 whitespace-nowrap">
              {new Date(a.created_at).toLocaleString()}
            </span>
          ),
        },
      ];

      const activityFilters: DataTableFilterDef<ActivityLogEntry>[] = [
        {
          id: 'actor',
          label: 'Source',
          options: Array.from(new Set(workspace.activityLog.map((a) => a.actor_label))).map((actor) => ({
            value: actor,
            label: actor,
          })),
          predicate: (row, val) => row.actor_label === val,
        },
      ];

      return (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
            <h2 className="text-sm font-semibold text-slate-900">Shop Activity History</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Complete record of inventory edits, orders, shelf transfers, trade-ins, and price updates.
            </p>
          </div>

          <DataTable
            rows={workspace.activityLog}
            rowKey={(a) => a.id}
            columns={activityColumns}
            filters={activityFilters}
            searchPlaceholder="Search history by staff member, card, order, or summary..."
            searchAccessor={(a) => `${a.summary} ${a.actor_label} ${formatActivityAction(a.action)}`}
            defaultSort={{columnId: 'created_at', direction: 'desc'}}
            emptyTitle="No activity recorded yet"
            emptyDescription="Actions taken across your shop workspace will appear here automatically."
          />
        </div>
      );
    };

    const renderHelpSection = () => (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Shield className="h-4 w-4 text-emerald-600" />
            <span>Shop Privacy &amp; Secure Connections</span>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            Your shop&apos;s inventory, sales, and customer trade-in records are strictly isolated to your team workspace. Connected marketplace credentials are stored securely on the server and never exposed in your browser.
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-2">
          <h3 className="text-sm font-semibold text-slate-900">Automatic Cabinet Slot Rollover</h3>
          <p className="text-sm text-slate-600 leading-relaxed">
            When Cabinet A reaches full capacity (for example, <span className="tabular-nums font-semibold">A-050</span> of <span className="tabular-nums font-semibold">50</span>), DeckLedger automatically assigns the next card to <span className="tabular-nums font-semibold">B-001</span> so two staff members never double-assign the same slot.
          </p>
        </div>
      </div>
    );

    const tabs: Array<{id: SettingsHubTab; label: string}> = [
      {id: 'general', label: 'General'},
      {id: 'team', label: 'Team & Roles'},
      {id: 'billing', label: 'Billing & Usage'},
      {id: 'activity', label: 'Activity Log'},
      {id: 'help', label: 'Help & Support'},
    ];

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Workspace Settings</h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Manage your shop profile, currency, subscription plan, backups, audit history, and guides.
            </p>
          </div>
          <div className="relative max-w-full sm:max-w-none">
            <div
              role="tablist"
              aria-label="Workspace settings tabs"
              className="flex flex-nowrap items-center gap-1 overflow-x-auto no-scrollbar scroll-px-1 snap-x snap-mandatory rounded-full bg-slate-100 p-1 max-w-full pr-7 sm:pr-1"
            >
              {tabs.map((tab) => {
                const active = settingsTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSettingsTabChange?.(tab.id)}
                    className={`inline-flex min-h-[44px] sm:min-h-[36px] snap-start items-center rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 motion-safe:transition-all motion-safe:duration-200 ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-1 right-0 w-8 rounded-r-full bg-gradient-to-l from-slate-100 to-transparent sm:hidden"
            />
          </div>
        </div>

        {settingsTab === 'activity' ? (
          <div className="animate-page-enter">{renderActivitySection()}</div>
        ) : settingsTab === 'help' ? (
          <div className="animate-page-enter">{renderHelpSection()}</div>
        ) : settingsTab === 'team' ? (
          <div className="animate-page-enter space-y-5">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Team &amp; Roles</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Manage counter staff access and permissions for your shop workspace.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  {
                    role: 'Owner',
                    badge: 'border-emerald-200 bg-emerald-50 text-emerald-800',
                    desc: 'Full access to billing, team invites, marketplace connections, and all inventory & sales tools.',
                  },
                  {
                    role: 'Admin',
                    badge: 'border-indigo-200 bg-indigo-50 text-indigo-800',
                    desc: FEATURES.buylistEnabled
                      ? 'Manage inventory, price rules, listings, orders, buylists, and storage boxes.'
                      : 'Manage inventory, price rules, listings, orders, and storage boxes.',
                  },
                  {
                    role: 'Staff',
                    badge: 'border-slate-200 bg-slate-100 text-slate-700',
                    desc: FEATURES.buylistEnabled
                      ? 'Scan cards, pull & pack orders, and run counter trade-in quotes.'
                      : 'Scan cards, pull & pack orders, and organize shelf slots.',
                  },
                ].map((r) => (
                  <div
                    key={r.role}
                    className="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4 space-y-1.5"
                  >
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${r.badge}`}
                    >
                      {r.role}
                    </span>
                    <p className="text-xs text-slate-600 leading-relaxed pt-1">{r.desc}</p>
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-slate-200 divide-y divide-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {workspace.organization.name} Owner
                    </div>
                    <div className="text-xs text-slate-500">Active workspace administrator</div>
                  </div>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                    Owner
                  </span>
                </div>
              </div>
            </div>
          </div>
        ) : settingsTab === 'billing' ? (
          <div className="animate-page-enter space-y-6">
            {(() => {
              const billingRecord = resolveWorkspaceBillingRecord(workspace);
              const activeInventoryCount = workspace.inventoryItems.filter(
                (i) => !i.deleted_at,
              ).length;
              return (
                <div className="space-y-4">
                  <ScanQuotaBanner
                    billing={billingRecord}
                    onBuyScanPack={onBuyScanPack ? () => void onBuyScanPack() : undefined}
                    onUpgradePlan={onOpenPricing}
                  />
                  <InventoryQuotaBanner
                    billing={billingRecord}
                    currentInventoryCount={activeInventoryCount}
                    onUpgradePlan={onOpenPricing}
                  />
                </div>
              );
            })()}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Shop Subscription Plan</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Choose the DeckLedger plan that fits your team size and monthly scan volume.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onOpenBillingPortal && (
                    <button
                      type="button"
                      disabled={billingBusy === 'portal'}
                      onClick={async () => {
                        setBillingBusy('portal');
                        try {
                          await onOpenBillingPortal();
                        } catch (err) {
                          showToast(
                            err instanceof Error ? err.message : 'Could not open the billing portal.',
                            'error',
                          );
                        } finally {
                          setBillingBusy(null);
                        }
                      }}
                      className="inline-flex min-h-[44px] sm:min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {billingBusy === 'portal' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Manage Subscription
                    </button>
                  )}
                  {onOpenPricing && (
                    <button
                      type="button"
                      onClick={onOpenPricing}
                      className="inline-flex min-h-[44px] sm:min-h-[38px] items-center rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      View Plans &amp; Annual Savings
                    </button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                {PAID_SUBSCRIPTION_PLANS.map((plan) => {
                  const currentPlanId =
                    workspace.billing?.plan_id ?? toBillingPlanId(workspace.organization.plan_tier);
                  const active = currentPlanId === plan.id;
                  return (
                    <div
                      key={plan.id}
                      className={`rounded-2xl border p-4 ${
                        active ? 'border-emerald-600 bg-emerald-50/30' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-slate-900">{plan.name}</span>
                        <span className="tabular-nums text-sm font-bold text-slate-900">
                          US${plan.monthlyPriceUsd}/mo
                        </span>
                      </div>
                      <div className="mt-2 text-xs text-slate-600 space-y-1 tabular-nums">
                        <div>{plan.monthlyScanCap.toLocaleString()} scans / month</div>
                        <div>
                          {plan.seats} {plan.seats === 1 ? 'seat' : 'seats'} · {plan.channelsLabel}
                        </div>
                        <div>
                          {plan.activeCardsCap === null
                            ? 'Unlimited active cards'
                            : `Up to ${plan.activeCardsCap.toLocaleString()} active cards`}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={active || billingBusy === plan.id}
                        onClick={async () => {
                          setBillingBusy(plan.id);
                          try {
                            if (runtimeMode === 'supabase') {
                              const hasStripeCustomer = Boolean(
                                workspace.billing?.stripe_subscription_id ||
                                  workspace.billing?.stripe_customer_id,
                              );
                              if (hasStripeCustomer && onOpenBillingPortal) {
                                await onOpenBillingPortal();
                              } else if (onStartPlanCheckout) {
                                await onStartPlanCheckout(plan.id);
                              } else if (onOpenPricing) {
                                onOpenPricing();
                              }
                              return;
                            }
                            await onChangePlan(plan.legacyTier);
                            showToast(`Switched shop plan to ${plan.name}.`, 'success');
                          } catch (err) {
                            showToast(
                              err instanceof Error ? err.message : 'Could not update the shop plan.',
                              'error',
                            );
                          } finally {
                            setBillingBusy(null);
                          }
                        }}
                        className={`mt-4 w-full min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                          active
                            ? 'bg-emerald-600 text-white'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {billingBusy === plan.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        {active
                          ? 'Current Plan'
                          : runtimeMode === 'supabase'
                            ? `Upgrade to ${plan.name}`
                            : `Switch to ${plan.name}`}
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">{SCAN_PACK_ADDON.name}:</span>{' '}
                  <span className="text-slate-600">{SCAN_PACK_ADDON.description}</span>
                </div>
                {onBuyScanPack && (
                  <button
                    type="button"
                    disabled={billingBusy === 'scan-pack'}
                    onClick={async () => {
                      setBillingBusy('scan-pack');
                      try {
                        await onBuyScanPack();
                      } catch (err) {
                        showToast(
                          err instanceof Error ? err.message : 'Could not start the scan pack purchase.',
                          'error',
                        );
                      } finally {
                        setBillingBusy(null);
                      }
                    }}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3 py-1.5 font-semibold text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                  >
                    {billingBusy === 'scan-pack' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Buy {SCAN_PACK_ADDON.bonusScans} Scans (US${SCAN_PACK_ADDON.priceUsd})
                  </button>
                )}
              </div>
            </div>

            {/* Automated Backup & Full Workspace Export */}
            <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Archive className="h-4 w-4 text-emerald-600" />
                    <h2 className="text-sm font-semibold text-slate-900">
                      Automated Backup &amp; Full Shop Export
                    </h2>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Download a full snapshot of your cards, shelf locations, listings, orders, and trade-ins anytime for local safekeeping or accounting.
                  </p>
                </div>
                <div className="text-xs text-slate-500 tabular-nums">
                  {backupPrefs.lastBackupAt
                    ? `Last backup: ${new Date(backupPrefs.lastBackupAt).toLocaleString()}`
                    : 'No backup downloaded yet'}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadJsonBackup}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export Workspace Data</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadCsvArchive}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export Spreadsheet Archive (.csv)</span>
                  </button>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <span>Backup Reminder</span>
                  <select
                    value={backupPrefs.cadence}
                    onChange={(e) => {
                      const cadence = e.target.value as BackupPrefs['cadence'];
                      persistBackupPrefs({...backupPrefs, cadence});
                      showToast(`Backup reminder set to ${cadence}.`, 'info');
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly (Recommended)</option>
                    <option value="monthly">Monthly</option>
                    <option value="manual">Manual Only</option>
                  </select>
                </label>
              </div>
            </section>
          </div>
        ) : (
          <div className="animate-page-enter space-y-6">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const trimmedName = orgNameInput.trim();
                if (!trimmedName || savingShopName) return;
                setSavingShopName(true);
                try {
                  await onUpdateOrgName(trimmedName);
                  showToast(`Updated shop name to "${trimmedName}".`, 'success');
                } catch (err) {
                  showToast(
                    'Could not save shop name',
                    'error',
                    err instanceof Error ? err.message : 'Please try again.',
                  );
                } finally {
                  setSavingShopName(false);
                }
              }}
              className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4"
            >
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Shop Profile</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Shown on your trade-in receipts, public trade binder, and listing photo watermarks.
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[240px] max-w-md">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Shop Name</label>
                  <input
                    type="text"
                    value={orgNameInput}
                    onChange={(e) => setOrgNameInput(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingShopName || !orgNameInput.trim()}
                  className="min-h-[44px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingShopName && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {savingShopName ? 'Saving...' : 'Save Shop Name'}
                </button>
              </div>
            </form>

            <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Listing Photos &amp; Watermark</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Choose when merchant scan photos are used for listings, and preview your optional auto-watermark. Catalog/DB images are never watermarked.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_auto] items-start">
                <div className="space-y-3">
                  <label className="block text-xs font-medium text-slate-700">
                    Auto photo-source price threshold ($)
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={photoThreshold}
                      onChange={(e) => setPhotoThreshold(e.target.value)}
                      className="mt-1 block min-h-[44px] w-32 rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums focus:border-emerald-600 focus:outline-none"
                    />
                    <span className="mt-1 block text-[11px] text-slate-500">
                      In Auto mode, cards priced at or above this use your scan photo; lower-priced cards use the catalog image.
                    </span>
                  </label>
                  <label className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-slate-800">
                    <input
                      type="checkbox"
                      checked={watermarkEnabled}
                      onChange={(e) => setWatermarkEnabled(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                    />
                    Enable auto-watermark on scan photos
                  </label>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Watermark text
                      <input
                        type="text"
                        value={watermarkText}
                        onChange={(e) => setWatermarkText(e.target.value)}
                        placeholder={workspace.organization.name}
                        className="mt-1 block min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      Position
                      <select
                        value={watermarkPosition}
                        onChange={(e) =>
                          setWatermarkPosition(
                            e.target.value as 'bottom-right' | 'bottom-left' | 'top-right' | 'center-subtle',
                          )
                        }
                        className="mt-1 block min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                      >
                        <option value="bottom-right">Bottom right</option>
                        <option value="bottom-left">Bottom left</option>
                        <option value="top-right">Top right</option>
                        <option value="center-subtle">Center (subtle)</option>
                      </select>
                    </label>
                    <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                      Opacity ({Math.round(watermarkOpacity * 100)}%)
                      <input
                        type="range"
                        min={0.15}
                        max={0.65}
                        step={0.05}
                        value={watermarkOpacity}
                        onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                        className="mt-1 block w-full accent-emerald-600"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={savingPhotoSettings}
                    onClick={async () => {
                      if (!onUpdateOrgSettings) {
                        showToast('Photo settings are not available right now.', 'error');
                        return;
                      }
                      setSavingPhotoSettings(true);
                      try {
                        const parsedThreshold = Number(photoThreshold);
                        await onUpdateOrgSettings({
                          photoSourceThreshold:
                            Number.isFinite(parsedThreshold) && parsedThreshold >= 0
                              ? parsedThreshold
                              : 20,
                          watermarkEnabled,
                          watermarkText: watermarkText.trim() || workspace.organization.name,
                          watermarkPosition,
                          watermarkOpacity,
                        });
                        showToast('Saved listing photo & watermark settings.', 'success');
                      } catch (err) {
                        showToast(
                          'Could not save photo settings',
                          'error',
                          err instanceof Error ? err.message : 'Please try again.',
                        );
                      } finally {
                        setSavingPhotoSettings(false);
                      }
                    }}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {savingPhotoSettings && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {savingPhotoSettings ? 'Saving...' : 'Save Photo Settings'}
                  </button>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Live Preview
                  </div>
                  <canvas
                    ref={watermarkPreviewRef}
                    width={300}
                    height={380}
                    className="h-[240px] w-[190px] rounded-lg border border-slate-200 bg-white"
                    aria-label="Watermark live preview"
                  />
                </div>
              </div>
            </section>

        {/* Cloud Database Connection Check (Supabase Deck_Ledger) - dev only */}
        {import.meta.env.DEV && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-emerald-600 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Supabase Connection (Deck_Ledger)
                </h2>
              </div>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                {getRuntimeMode() === 'supabase'
                  ? 'Connected to your hosted Supabase project. Run a quick read-only check anytime to confirm sign-in, database tables, photo storage, live updates, and serverless functions.'
                  : 'Currently running in Local Demo Mode. Add your Supabase project URL and publishable key to connect your live shop database.'}
              </p>
            </div>
            <button
              type="button"
              disabled={checkingConnection}
              onClick={async () => {
                setCheckingConnection(true);
                try {
                  const res = await runSupabaseConnectionCheck();
                  setConnectedProjectUrl(res.projectUrl);
                  setConnectionChecks(res.checks);
                  showToast(
                    res.connected
                      ? 'Checked live connection to your Supabase project.'
                      : 'Running in Local Demo Mode (Supabase not configured).',
                    res.connected ? 'success' : 'info',
                  );
                } catch (err) {
                  showToast(
                    'Could not check the database connection',
                    'error',
                    err instanceof Error ? err.message : 'Please try again.',
                  );
                } finally {
                  setCheckingConnection(false);
                }
              }}
              className="inline-flex min-h-[44px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingConnection ? 'animate-spin' : ''}`} />
              <span>{checkingConnection ? 'Checking...' : 'Check Connection'}</span>
            </button>
          </div>

          {connectionChecks && (
            <div className="space-y-2 border-t border-slate-100 pt-3">
              {connectedProjectUrl && (
                <div className="text-[11px] tabular-nums text-slate-500">
                  Project: {connectedProjectUrl}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {connectionChecks.map((item) => (
                  <div
                    key={item.feature}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{item.feature}</span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                          item.status === 'ready'
                            ? 'text-emerald-700'
                            : item.status === 'needs_setup'
                              ? 'text-amber-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {item.status === 'ready' && <CheckCircle2 className="h-3.5 w-3.5" />}
                        {item.status === 'ready'
                          ? 'Ready'
                          : item.status === 'needs_setup'
                            ? 'Waiting for push'
                            : 'Demo mode'}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600 leading-relaxed">{item.summary}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
        )}

        {/* Currency & FX Buffer Configuration */}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSavingFx(true);
            setFxNotice(null);
            try {
              const cad = Math.max(0.01, Number.parseFloat(cadRateInput) || DEFAULT_FX_RATES.CAD);
              const eur = Math.max(0.01, Number.parseFloat(eurRateInput) || DEFAULT_FX_RATES.EUR);
              const buffer = Math.max(0, Math.min(50, Number.parseFloat(fxBufferInput) || 0));
              await onUpdateOrgCurrency({
                baseCurrency,
                fxBufferPct: Number(buffer.toFixed(2)),
                fxRates: {USD: 1, CAD: Number(cad.toFixed(4)), EUR: Number(eur.toFixed(4))},
                fxUpdatedAt: new Date().toISOString(),
                syncChannelCurrencies: syncChannelsToBase,
              });
              const msg = `Saved ${baseCurrency} currency settings (${buffer.toFixed(2)}% conversion buffer). Market display updated; existing list prices stay stable.`;
              setFxNotice(msg);
              showToast(`Saved ${baseCurrency} store currency settings.`, 'success');
            } catch (err) {
              const message = err instanceof Error ? err.message : 'Please try again.';
              setFxNotice(`Could not save currency settings: ${message}`);
              showToast('Could not save currency settings', 'error', message);
            } finally {
              setSavingFx(false);
            }
          }}
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Store Currency & Exchange Buffer</h2>
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Convert USD-quoted card market prices into your store currency cleanly. Updating exchange rates refreshes market display only; your existing list prices stay unchanged.
              </p>
            </div>
            <button
              type="button"
              disabled={refreshingFx}
              onClick={async () => {
                setRefreshingFx(true);
                setFxNotice(null);
                try {
                  const res = await fetch('/api/currency/rates', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({
                      fallbackRates: {
                        USD: 1,
                        CAD: Number.parseFloat(cadRateInput) || DEFAULT_FX_RATES.CAD,
                        EUR: Number.parseFloat(eurRateInput) || DEFAULT_FX_RATES.EUR,
                      },
                    }),
                  });
                  if (!res.ok) {
                    throw new Error('Public rate feed unavailable');
                  }
                  const data = (await res.json()) as {
                    rates: FxRatesMap;
                    source: string;
                    updatedAt: string;
                  };
                  setCadRateInput(String(data.rates.CAD));
                  setEurRateInput(String(data.rates.EUR));
                  setFxNotice(
                    data.source === 'fallback'
                      ? 'Live rate feed unavailable; kept your saved exchange rates.'
                      : `Updated exchange rates: 1 USD = ${data.rates.CAD} CAD · ${data.rates.EUR} EUR. Click Save Currency Settings to apply.`,
                  );
                } catch {
                  setFxNotice('Live rate feed unavailable; kept your saved exchange rates.');
                } finally {
                  setRefreshingFx(false);
                }
              }}
              className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingFx ? 'animate-spin' : ''}`} />
              <span>{refreshingFx ? 'Refreshing...' : 'Refresh Live Rates'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Base Store Currency
              </label>
              <select
                value={baseCurrency}
                onChange={(e) => setBaseCurrency(e.target.value as SupportedCurrency)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              >
                {SUPPORTED_CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code === 'CAD'
                      ? 'CAD — Canadian Dollar (CA$)'
                      : code === 'EUR'
                        ? 'EUR — Euro (€)'
                        : 'USD — US Dollar ($)'}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Exchange Buffer (%)
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.05"
                min={0}
                max={50}
                value={fxBufferInput}
                onChange={(e) => setFxBufferInput(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-slate-300 px-3 py-2 text-base sm:text-sm tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                Covers card and exchange fees on cross-currency conversions only.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <div className="text-xs font-medium text-slate-500">Live Conversion Preview</div>
              <div className="mt-1 tabular-nums text-sm font-semibold text-slate-900">
                {formatMoney(100, 'USD')} →{' '}
                {formatMoney(
                  convertAmount(
                    100,
                    'USD',
                    baseCurrency,
                    {
                      USD: 1,
                      CAD: Number.parseFloat(cadRateInput) || DEFAULT_FX_RATES.CAD,
                      EUR: Number.parseFloat(eurRateInput) || DEFAULT_FX_RATES.EUR,
                    },
                    Number.parseFloat(fxBufferInput) || 0,
                  ),
                  baseCurrency,
                )}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {workspace.organization.fx_updated_at
                  ? `Updated ${new Date(workspace.organization.fx_updated_at).toLocaleString()}`
                  : 'Using saved shop rates'}
              </div>
            </div>
          </div>

          <div className="space-y-2 md:hidden">
            <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-slate-900">USD → CAD</span>
                <span className="text-xs text-slate-500 tabular-nums">
                  Sample {formatMoney(50, 'USD')}
                </span>
              </div>
              <label className="block text-xs font-medium text-slate-600">
                Reference rate (editable)
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.0001"
                  min={0.01}
                  value={cadRateInput}
                  onChange={(e) => setCadRateInput(e.target.value)}
                  aria-label="USD to CAD exchange rate"
                  className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 tabular-nums text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </label>
              <div className="text-right text-sm font-semibold tabular-nums text-slate-800">
                {formatMoney(
                  convertAmount(
                    50,
                    'USD',
                    'CAD',
                    {USD: 1, CAD: Number.parseFloat(cadRateInput) || DEFAULT_FX_RATES.CAD, EUR: 0.92},
                    Number.parseFloat(fxBufferInput) || 0,
                  ),
                  'CAD',
                )}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-slate-900">USD → EUR</span>
                <span className="text-xs text-slate-500 tabular-nums">
                  Sample {formatMoney(50, 'USD')}
                </span>
              </div>
              <label className="block text-xs font-medium text-slate-600">
                Reference rate (editable)
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.0001"
                  min={0.01}
                  value={eurRateInput}
                  onChange={(e) => setEurRateInput(e.target.value)}
                  aria-label="USD to EUR exchange rate"
                  className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 tabular-nums text-base sm:text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </label>
              <div className="text-right text-sm font-semibold tabular-nums text-slate-800">
                {formatMoney(
                  convertAmount(
                    50,
                    'USD',
                    'EUR',
                    {USD: 1, CAD: 1.38, EUR: Number.parseFloat(eurRateInput) || DEFAULT_FX_RATES.EUR},
                    Number.parseFloat(fxBufferInput) || 0,
                  ),
                  'EUR',
                )}
              </div>
            </div>
          </div>

          <div className="hidden md:block rounded-lg border border-slate-200 overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Currency Pair</th>
                  <th className="px-4 py-2.5 font-medium">Reference Rate (Editable)</th>
                  <th className="px-4 py-2.5 text-right font-medium">Sample $50.00 USD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="px-4 py-2.5 font-medium text-slate-900">USD → CAD</td>
                  <td className="px-4 py-2.5">
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.0001"
                      min={0.01}
                      value={cadRateInput}
                      onChange={(e) => setCadRateInput(e.target.value)}
                      aria-label="USD to CAD exchange rate"
                      className="w-28 rounded-md border border-slate-300 px-2.5 py-1 tabular-nums text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">
                    {formatMoney(
                      convertAmount(
                        50,
                        'USD',
                        'CAD',
                        {USD: 1, CAD: Number.parseFloat(cadRateInput) || DEFAULT_FX_RATES.CAD, EUR: 0.92},
                        Number.parseFloat(fxBufferInput) || 0,
                      ),
                      'CAD',
                    )}
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-2.5 font-medium text-slate-900">USD → EUR</td>
                  <td className="px-4 py-2.5">
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.0001"
                      min={0.01}
                      value={eurRateInput}
                      onChange={(e) => setEurRateInput(e.target.value)}
                      aria-label="USD to EUR exchange rate"
                      className="w-28 rounded-md border border-slate-300 px-2.5 py-1 tabular-nums text-xs text-slate-900 focus:border-emerald-600 focus:outline-none"
                    />
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">
                    {formatMoney(
                      convertAmount(
                        50,
                        'USD',
                        'EUR',
                        {USD: 1, CAD: 1.38, EUR: Number.parseFloat(eurRateInput) || DEFAULT_FX_RATES.EUR},
                        Number.parseFloat(fxBufferInput) || 0,
                      ),
                      'EUR',
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {fxNotice && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs text-blue-900">
              {fxNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={syncChannelsToBase}
                onChange={(e) => setSyncChannelsToBase(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
              />
              <span>Default all connected sales channels to {baseCurrency}</span>
            </label>
            <button
              type="submit"
              disabled={savingFx}
              className="min-h-[44px] sm:min-h-[36px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
            >
              {savingFx ? 'Saving...' : 'Save Currency Settings'}
            </button>
          </div>
        </form>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Keyboard className="h-4 w-4 text-emerald-600" />
                <span>Keyboard Shortcuts</span>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">
                {FEATURES.buylistEnabled
                  ? 'Enable fast single-key shortcuts on Scanning, Scan & Sift, and Buylist & Trade-In screens. Shortcuts pause automatically whenever you type inside any text box.'
                  : 'Enable fast single-key shortcuts on Scanning and Scan & Sift screens. Shortcuts pause automatically whenever you type inside any text box.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={hotkeysEnabled}
              onClick={() => {
                const next = !hotkeysEnabled;
                setHotkeysEnabled(next);
                showToast(
                  next
                    ? FEATURES.buylistEnabled
                      ? 'Keyboard shortcuts turned on for Scanning, Scan & Sift, and Buylist.'
                      : 'Keyboard shortcuts turned on for Scanning and Scan & Sift.'
                    : 'Keyboard shortcuts turned off.',
                  'info',
                );
              }}
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors duration-150 whitespace-nowrap ${
                hotkeysEnabled
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  hotkeysEnabled ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
              />
              <span>{hotkeysEnabled ? 'Shortcuts: On' : 'Shortcuts: Off'}</span>
            </button>
          </div>
          <p className="text-xs text-slate-500">
            Tip: Press <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 tabular-nums text-slate-700">?</kbd> on any intake screen to view its cheat sheet.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Supported Card Games ({categories.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Includes all 14 core TCG and sports categories plus any custom games you carry.
            </p>
          </div>
          <div className="text-sm text-slate-700 leading-relaxed">
            {categories.join(' · ')}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (newCategory.trim()) {
                onAddCustomCategory(newCategory.trim());
                showToast(`Added "${newCategory.trim()}" to supported games.`, 'success');
                setNewCategory('');
              }
            }}
            className="flex gap-3 max-w-md"
          >
            <input
              type="text"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              placeholder="Add custom game (e.g. Sorcery: Contested Realm)"
              className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
            />
            <button
              type="submit"
              className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              Add Game
            </button>
          </form>
        </div>

        {(orgNameInput.trim() !== workspace.organization.name ||
          baseCurrency !== currencyCtx.baseCurrency ||
          fxBufferInput !== String(currencyCtx.fxBufferPct)) && (
          <div className="sticky bottom-[var(--mobile-nav-h)] md:bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-white/95 backdrop-blur px-5 py-3.5 shadow-lg">
            <span className="text-xs font-semibold text-slate-700">
              You have unsaved workspace settings changes.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setOrgNameInput(workspace.organization.name);
                  setBaseCurrency(currencyCtx.baseCurrency);
                  setFxBufferInput(String(currencyCtx.fxBufferPct));
                }}
                className="min-h-[44px] sm:min-h-[36px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Discard
              </button>
              <button
                type="button"
                disabled={savingWorkspaceSettings}
                onClick={async () => {
                  if (savingWorkspaceSettings) return;
                  setSavingWorkspaceSettings(true);
                  try {
                    await onUpdateOrgName(orgNameInput.trim() || workspace.organization.name);
                    if (onUpdateOrgCurrency) {
                      await onUpdateOrgCurrency({
                        baseCurrency,
                        fxBufferPct: Math.max(0, Number.parseFloat(fxBufferInput) || 0),
                        fxRates: {
                          USD: 1,
                          CAD: Number.parseFloat(cadRateInput) || currencyCtx.fxRates.CAD,
                          EUR: Number.parseFloat(eurRateInput) || currencyCtx.fxRates.EUR,
                        },
                        syncChannelCurrencies: syncChannelsToBase,
                      });
                    }
                    showToast('Saved workspace settings.', 'success');
                  } catch (err) {
                    showToast(
                      'Could not save workspace settings',
                      'error',
                      err instanceof Error ? err.message : 'Please try again.',
                    );
                  } finally {
                    setSavingWorkspaceSettings(false);
                  }
                }}
                className="inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {savingWorkspaceSettings && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {savingWorkspaceSettings ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        )}
          </div>
        )}
      </div>
    );
  }

  // Fallback (unused once Settings Hub absorbs Help)
  return null;
}
