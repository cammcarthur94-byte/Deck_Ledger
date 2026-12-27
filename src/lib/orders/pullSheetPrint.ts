import {compareLocationSlots, type PickListRow, type PickListSortMode} from '@/src/lib/orders/pickList';
import {getLanguageShortBadge, normalizeLanguage} from '@/src/lib/scanning/language';

export type PullSheetPaperFormat =
  | 'letter'
  | 'thermal_4x6'
  | 'half_letter'
  | 'a4'
  | 'receipt_80mm';

export interface PullSheetFormatConfig {
  id: PullSheetPaperFormat;
  label: string;
  subtitle: string;
  description: string;
  pageSizeCss: string;
  pageMarginCss: string;
  previewAspectClass: string;
}

export const PULL_SHEET_FORMAT_STORAGE_KEY = 'deckledger_pull_sheet_format';
export const PRINT_PAGE_STYLE_ID = 'deckledger-print-page';

export const PULL_SHEET_FORMATS: PullSheetFormatConfig[] = [
  {
    id: 'letter',
    label: '8.5" × 11"',
    subtitle: 'US Letter',
    description: 'Full multi-column pick table sorted by shelf slot.',
    pageSizeCss: '8.5in 11in',
    pageMarginCss: '0.4in',
    previewAspectClass: 'max-w-[680px]',
  },
  {
    id: 'thermal_4x6',
    label: '4" × 6"',
    subtitle: 'Thermal Label',
    description: 'High-contrast blocks for Dymo / Rollo / Zebra printers.',
    pageSizeCss: '4in 6in',
    pageMarginCss: '0.15in',
    previewAspectClass: 'max-w-[360px]',
  },
  {
    id: 'half_letter',
    label: '5.5" × 8.5"',
    subtitle: 'Half-Sheet',
    description: 'Compact packing slip for bubble mailers & team bags.',
    pageSizeCss: '5.5in 8.5in',
    pageMarginCss: '0.25in',
    previewAspectClass: 'max-w-[460px]',
  },
  {
    id: 'a4',
    label: 'A4',
    subtitle: '210mm × 297mm',
    description: 'Full-width table scaled for international A4 paper.',
    pageSizeCss: 'A4',
    pageMarginCss: '10mm',
    previewAspectClass: 'max-w-[660px]',
  },
  {
    id: 'receipt_80mm',
    label: '80mm',
    subtitle: 'Receipt Roll',
    description: 'Narrow single-column pick ticket for POS receipt rolls.',
    pageSizeCss: '80mm auto',
    pageMarginCss: '3mm',
    previewAspectClass: 'max-w-[280px]',
  },
];

export function getPullSheetFormatConfig(format: PullSheetPaperFormat): PullSheetFormatConfig {
  return PULL_SHEET_FORMATS.find((f) => f.id === format) ?? PULL_SHEET_FORMATS[0];
}

export function buildPageRuleCss(format: PullSheetPaperFormat): string {
  const cfg = getPullSheetFormatConfig(format);
  return `@page { size: ${cfg.pageSizeCss}; margin: ${cfg.pageMarginCss}; }`;
}

export function injectPrintPageStyle(format: PullSheetPaperFormat): void {
  if (typeof document === 'undefined') {
    return;
  }
  const css = buildPageRuleCss(format);
  let styleEl = document.getElementById(PRINT_PAGE_STYLE_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = PRINT_PAGE_STYLE_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = css;
}

export function readSavedPullSheetFormat(): PullSheetPaperFormat {
  if (typeof window === 'undefined') {
    return 'letter';
  }
  try {
    const raw = window.localStorage.getItem(PULL_SHEET_FORMAT_STORAGE_KEY);
    if (PULL_SHEET_FORMATS.some((f) => f.id === raw)) {
      return raw as PullSheetPaperFormat;
    }
  } catch {
    // Ignore storage access errors
  }
  return 'letter';
}

export function savePullSheetFormat(format: PullSheetPaperFormat): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(PULL_SHEET_FORMAT_STORAGE_KEY, format);
  } catch {
    // Ignore storage access errors
  }
}

export function sortPickListRowsForPrint(
  rows: PickListRow[],
  sortMode: PickListSortMode,
): PickListRow[] {
  return [...rows].sort((a, b) => {
    if (sortMode === 'by_location') {
      const slotCmp = compareLocationSlots(a.locationSlot, b.locationSlot);
      if (slotCmp !== 0) {
        return slotCmp;
      }
      return a.externalOrderId.localeCompare(b.externalOrderId);
    }
    const orderCmp = a.externalOrderId.localeCompare(b.externalOrderId);
    if (orderCmp !== 0) {
      return orderCmp;
    }
    return compareLocationSlots(a.locationSlot, b.locationSlot);
  });
}

export function formatFinishLabel(finish: string): string {
  const f = finish.trim().toLowerCase();
  switch (f) {
    case 'normal':
      return 'Normal';
    case 'holo':
    case 'foil':
      return 'Holo / Foil';
    case 'reverse_holo':
      return 'Reverse Holo';
    case 'etched':
      return 'Etched';
    case 'alt_art':
      return 'Alt Art';
    case 'unknown':
      return 'Needs Check';
    default:
      return finish || 'Normal';
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildPrintablePullSheetHtml(params: {
  rows: PickListRow[];
  format: PullSheetPaperFormat;
  sortMode: PickListSortMode;
  storeName: string;
  printedAtLabel: string;
}): string {
  const sorted = sortPickListRowsForPrint(params.rows, params.sortMode);
  const cfg = getPullSheetFormatConfig(params.format);
  const totalCards = sorted.reduce((sum, r) => sum + r.quantity, 0);
  const totalOrders = new Set(sorted.map((r) => r.orderId)).size;
  const pageRule = buildPageRuleCss(params.format);

  const renderBadge = (text: string, strong = false) =>
    `<span style="display:inline-block;padding:1px 5px;border:${strong ? '1.5px solid #000' : '1px solid #475569'};border-radius:4px;font-size:10px;font-weight:${strong ? '700' : '600'};background:#fff;color:#000;margin-right:4px;">${escapeHtml(text)}</span>`;

  let bodyMarkup = '';

  if (params.format === 'letter' || params.format === 'a4' || params.format === 'half_letter') {
    const compact = params.format === 'half_letter';
    const rowsHtml = sorted
      .map((row) => {
        const lang = normalizeLanguage(row.language);
        const isNonEn = lang !== 'EN';
        const langMarkup = isNonEn
          ? renderBadge(getLanguageShortBadge(row.language), true)
          : `<span style="font-size:10px;font-weight:600;color:#64748b;">EN</span>`;
        const gameSku = [row.category, row.sku].filter(Boolean).join(' · ') || '—';
        return `
          <tr style="break-inside:avoid;page-break-inside:avoid;">
            <td style="width:32px;text-align:center;vertical-align:top;padding:7px 4px;border-bottom:1px solid #cbd5e1;">
              <span style="display:inline-block;width:13px;height:13px;border:1.5px solid #000;border-radius:2px;"></span>
            </td>
            <td style="font-weight:700;font-variant-numeric:tabular-nums;vertical-align:top;padding:7px 6px;border-bottom:1px solid #cbd5e1;white-space:nowrap;">
              ${escapeHtml(row.locationSlot)}
              <div style="font-size:9px;font-weight:400;color:#475569;">${escapeHtml(row.locationName)}</div>
            </td>
            <td style="vertical-align:top;padding:7px 6px;border-bottom:1px solid #cbd5e1;">
              <div style="font-weight:700;color:#000;">${escapeHtml(row.title)}</div>
              <div style="font-size:10px;color:#475569;font-variant-numeric:tabular-nums;">${escapeHtml(gameSku)}</div>
            </td>
            <td style="vertical-align:top;padding:7px 6px;border-bottom:1px solid #cbd5e1;white-space:nowrap;">
              ${langMarkup}
            </td>
            <td style="vertical-align:top;padding:7px 6px;border-bottom:1px solid #cbd5e1;white-space:nowrap;">
              ${renderBadge(formatFinishLabel(row.finish), false)}
            </td>
            <td style="vertical-align:top;padding:7px 6px;border-bottom:1px solid #cbd5e1;font-weight:700;white-space:nowrap;">
              ${escapeHtml(row.condition)}
            </td>
            <td style="vertical-align:top;padding:7px 6px;border-bottom:1px solid #cbd5e1;text-align:right;font-weight:700;font-variant-numeric:tabular-nums;">
              ${row.quantity}
            </td>
            <td style="vertical-align:top;padding:7px 6px;border-bottom:1px solid #cbd5e1;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;">
              #${escapeHtml(row.externalOrderId)}
            </td>
          </tr>
        `;
      })
      .join('');

    bodyMarkup = `
      <table style="width:100%;max-width:100%;border-collapse:collapse;font-size:${compact ? '10px' : '11px'};">
        <thead>
          <tr style="border-bottom:2px solid #0f172a;text-align:left;">
            <th style="padding:6px 4px;width:32px;text-align:center;">Pick</th>
            <th style="padding:6px 6px;">Location / Slot</th>
            <th style="padding:6px 6px;">Card Name</th>
            <th style="padding:6px 6px;">Lang</th>
            <th style="padding:6px 6px;">Finish</th>
            <th style="padding:6px 6px;">Cond</th>
            <th style="padding:6px 6px;text-align:right;">Qty</th>
            <th style="padding:6px 6px;text-align:right;white-space:nowrap;">Order #</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
  } else if (params.format === 'thermal_4x6') {
    bodyMarkup = sorted
      .map((row) => {
        const lang = normalizeLanguage(row.language);
        const langBadge =
          lang !== 'EN' ? renderBadge(getLanguageShortBadge(row.language), true) : '';
        return `
          <div style="border:1.5px solid #000;border-radius:6px;padding:8px 10px;margin-bottom:8px;break-inside:avoid;page-break-inside:avoid;">
            <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px dashed #64748b;padding-bottom:4px;margin-bottom:5px;">
              <div style="font-size:15px;font-weight:800;font-variant-numeric:tabular-nums;">
                SLOT: ${escapeHtml(row.locationSlot)}
              </div>
              <div style="font-size:15px;font-weight:800;font-variant-numeric:tabular-nums;">
                QTY: ${row.quantity}
              </div>
            </div>
            <div style="display:flex;align-items:flex-start;gap:8px;">
              <span style="display:inline-block;width:15px;height:15px;border:1.5px solid #000;border-radius:2px;margin-top:2px;flex-shrink:0;"></span>
              <div style="flex:1;">
                <div style="font-size:13px;font-weight:700;color:#000;">${escapeHtml(row.title)}</div>
                <div style="font-size:10px;color:#334155;margin-top:2px;">
                  ${escapeHtml([row.category, row.setName, `#${row.externalOrderId}`].filter(Boolean).join(' · '))}
                </div>
                <div style="margin-top:5px;">
                  ${langBadge}
                  ${renderBadge(formatFinishLabel(row.finish), false)}
                  ${renderBadge(row.condition, true)}
                </div>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  } else {
    // 80mm receipt roll
    bodyMarkup = sorted
      .map((row) => {
        const lang = normalizeLanguage(row.language);
        const langText = lang !== 'EN' ? `[${getLanguageShortBadge(row.language)}] ` : '';
        return `
          <div style="border-bottom:1px dashed #000;padding:6px 0;break-inside:avoid;page-break-inside:avoid;font-size:11px;">
            <div style="display:flex;justify-content:space-between;font-weight:700;">
              <span>[ ] ${row.quantity}x ${escapeHtml(row.title)}</span>
            </div>
            <div style="font-size:10px;margin-top:2px;">
              ${escapeHtml(langText)}[${escapeHtml(formatFinishLabel(row.finish))} · ${escapeHtml(row.condition)}]
            </div>
            <div style="display:flex;justify-content:space-between;font-size:10px;font-weight:700;font-variant-numeric:tabular-nums;margin-top:2px;">
              <span>Slot: ${escapeHtml(row.locationSlot)}</span>
              <span>#${escapeHtml(row.externalOrderId)}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Pull Sheet — ${escapeHtml(params.storeName)}</title>
  <style>
    ${pageRule}
    body {
      font-family: 'Open Sans', system-ui, -apple-system, sans-serif;
      color: #000;
      background: #fff;
      margin: 0;
      padding: 0;
    }
    .header {
      border-bottom: 2px solid #000;
      padding-bottom: 8px;
      margin-bottom: 10px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;">
      <strong style="font-size:15px;">${escapeHtml(params.storeName)} — Pull Sheet</strong>
      <span style="font-size:10px;font-variant-numeric:tabular-nums;">${escapeHtml(cfg.label)} (${escapeHtml(cfg.subtitle)})</span>
    </div>
    <div style="font-size:10px;margin-top:3px;font-variant-numeric:tabular-nums;">
      Printed: ${escapeHtml(params.printedAtLabel)} · Orders: ${totalOrders} · Total Cards: ${totalCards}
    </div>
  </div>
  ${bodyMarkup}
</body>
</html>`;
}
