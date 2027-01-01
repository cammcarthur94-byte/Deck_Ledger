import {Layers, MapPin, X} from 'lucide-react';
import {useEffect, useMemo, useRef} from 'react';
import {createPortal} from 'react-dom';
import {
  CardThumbnailCell,
  extractCardMetadata,
  FinishBadge,
  RarityBadge,
  resolveInventoryThumbnailUrl,
} from '@/src/components/ui/CardTableCells';
import {CompactInventoryCard} from '@/src/components/ui/CompactInventoryCard';
import {DataTable, type DataTableColumn} from '@/src/components/ui/DataTable';
import {
  formatMoney,
  getDisplayMarketPrice,
  getOrgCurrencyContext,
} from '@/src/lib/currency';
import {groupInventoryItems} from '@/src/lib/inventory/grouping';
import {
  getInventoryCardName,
  getInventoryCollectorNumber,
  stripTrailingSetCode,
} from '@/src/lib/inventory/normalize';
import {
  formatInventorySlotLabel,
  parseSlotPositionFromCode,
} from '@/src/lib/locations/chaosInventory';
import type {InventoryItem, StorageLocation, TenantWorkspace} from '@/src/types/domain';

interface LocationCardsModalProps {
  location: StorageLocation | null;
  workspace: TenantWorkspace;
  onClose: () => void;
}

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
      if (e.key !== 'Tab' || !dialog) return;
      const list = focusables();
      if (list.length === 0) {
        e.preventDefault();
        dialog.focus({preventScroll: true});
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !dialog.contains(active))) {
        e.preventDefault();
        last.focus({preventScroll: true});
      } else if (!e.shiftKey && (active === last || !dialog.contains(active))) {
        e.preventDefault();
        first.focus({preventScroll: true});
      }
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

export function LocationCardsModal({
  location,
  workspace,
  onClose,
}: LocationCardsModalProps) {
  const dialogRef = useDialogA11y(Boolean(location), onClose);

  const currencyCtx = useMemo(
    () => getOrgCurrencyContext(workspace.organization),
    [workspace.organization],
  );
  const currency = currencyCtx.baseCurrency;

  const locationItems = useMemo(() => {
    if (!location) return [];
    const matching = workspace.inventoryItems.filter(
      (item) =>
        !item.deleted_at &&
        item.location_id === location.id &&
        item.status !== 'archived' &&
        item.status !== 'sold_out' &&
        item.quantity > 0,
    );
    return groupInventoryItems(matching).groupedInventory;
  }, [location, workspace.inventoryItems]);

  const totalCopies = useMemo(
    () => locationItems.reduce((sum, item) => sum + Math.max(0, item.quantity), 0),
    [locationItems],
  );

  const columns: DataTableColumn<InventoryItem>[] = useMemo(
    () => [
      {
        id: 'image',
        header: 'Image',
        sortable: false,
        className: '!px-2 w-[52px]',
        headerClassName: '!px-2 w-[52px]',
        render: (item) => (
          <CardThumbnailCell
            src={resolveInventoryThumbnailUrl(item)}
            title={getInventoryCardName(item)}
            category={item.category}
            density="compact"
          />
        ),
      },
      {
        id: 'name',
        header: 'Card',
        hideable: false,
        accessor: (item) =>
          `${getInventoryCardName(item)} ${item.set_name} ${getInventoryCollectorNumber(item)} ${item.sku}`,
        sortValue: (item) => getInventoryCardName(item),
        render: (item) => {
          const meta = extractCardMetadata(item);
          const displayNum = getInventoryCollectorNumber(item);
          const cleanSet = stripTrailingSetCode(item.set_name) || item.set_name || 'Unknown Set';
          return (
            <div className="min-w-[180px] max-w-[280px] space-y-0.5">
              <div className="font-semibold text-slate-900 leading-snug truncate">
                {getInventoryCardName(item)}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                <span className="truncate">
                  {cleanSet}
                  {meta.setCode ? ` (${meta.setCode})` : ''}
                  {displayNum ? ` · #${displayNum}` : ''}
                </span>
                {meta.rarity && <RarityBadge rarity={meta.rarity} />}
              </div>
            </div>
          );
        },
      },
      {
        id: 'finish',
        header: 'Finish',
        accessor: (item) => item.finish,
        render: (item) => <FinishBadge finish={item.finish} />,
      },
      {
        id: 'condition',
        header: 'Condition',
        accessor: (item) => item.condition,
        render: (item) => (
          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-800">
            {item.condition}
          </span>
        ),
      },
      {
        id: 'quantity',
        header: 'Qty',
        align: 'right',
        sortType: 'number',
        sortValue: (item) => item.quantity,
        render: (item) => (
          <span className="font-semibold tabular-nums text-slate-900">
            {item.quantity}
          </span>
        ),
      },
      {
        id: 'slot',
        header: 'Slot',
        sortType: 'slot',
        accessor: (item) => {
          const pos = item.slot_position ?? parseSlotPositionFromCode(item.location_slot);
          return [
            formatInventorySlotLabel(item, location),
            item.location_slot,
            pos != null ? `#${String(pos).padStart(3, '0')}` : null,
          ]
            .filter(Boolean)
            .join(' ');
        },
        render: (item) => (
          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium tabular-nums text-slate-700 whitespace-nowrap">
            {formatInventorySlotLabel(item, location)}
          </span>
        ),
      },
      {
        id: 'market_price',
        header: 'Market',
        align: 'right',
        sortType: 'number',
        sortValue: (item) => getDisplayMarketPrice(item, currencyCtx).amount ?? -1,
        render: (item) => {
          const market = getDisplayMarketPrice(item, currencyCtx);
          return (
            <span className="tabular-nums text-xs font-medium text-slate-700 whitespace-nowrap">
              {market.amount != null ? formatMoney(market.amount, currency) : '—'}
            </span>
          );
        },
      },
      {
        id: 'list_price',
        header: 'List Price',
        align: 'right',
        sortType: 'number',
        sortValue: (item) => item.list_price,
        render: (item) =>
          item.status === 'listed' || item.list_price > 0 ? (
            <span className="tabular-nums text-xs font-semibold text-slate-900 whitespace-nowrap">
              {formatMoney(item.list_price, currency)}
            </span>
          ) : (
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 whitespace-nowrap">
              Unlisted
            </span>
          ),
      },
    ],
    [currency, currencyCtx, location],
  );

  if (!location) return null;

  const modalContent = (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/25 backdrop-blur-[2px] outline-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="location-cards-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="animate-slide-in-right flex h-[100dvh] w-full max-w-3xl flex-col border-l border-slate-200 bg-white shadow-2xl overflow-hidden overscroll-contain-strict">
        <div className="sticky top-0 z-20 flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700">
              <Layers className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                Location Inventory
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <h2
                  id="location-cards-modal-title"
                  className="truncate text-base font-bold leading-snug text-slate-900"
                >
                  {location.name}
                </h2>
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono-tabular text-xs font-semibold text-slate-700">
                  <MapPin className="h-3 w-3 text-emerald-600" />
                  {location.prefix}
                </span>
                <span className="text-xs text-slate-500 tabular-nums">
                  {locationItems.length} {locationItems.length === 1 ? 'title' : 'titles'} ·{' '}
                  {totalCopies.toLocaleString('en-US')} total{' '}
                  {totalCopies === 1 ? 'copy' : 'copies'}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${location.name} inventory`}
            className="inline-flex h-11 w-11 md:h-9 md:w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto bg-slate-50/50 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <DataTable
            rows={locationItems}
            columns={columns}
            getRowId={(item) => item.id}
            renderMobileCard={(item) => {
              const meta = extractCardMetadata(item);
              return (
                <CompactInventoryCard
                  item={item}
                  location={location}
                  currencyCtx={currencyCtx}
                  thumbnailSrc={resolveInventoryThumbnailUrl(item)}
                  setCode={meta.setCode}
                  cardNumber={getInventoryCollectorNumber(item)}
                  rarity={meta.rarity}
                  listed={item.status === 'listed' || item.list_price > 0}
                />
              );
            }}
            searchPlaceholder="Search cards..."
            initialSort={{columnId: 'slot', direction: 'asc'}}
            defaultDensity="compact"
            defaultPageSize={25}
            hidePagination={locationItems.length <= 25}
            compactToolbar
            emptyTitle={`No cards in ${location.name}`}
            emptyDescription="Assign cards to this box or binder from Shop Inventory or Quick Scan to see them listed here."
            emptySearchTitle="No matching cards in this location"
            emptySearchDescription="Try another card name, set, or slot code."
          />
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent;
}
