import {describe, expect, it} from 'vitest';
import type {PickListRow} from '@/src/lib/orders/pickList';
import {
  buildPageRuleCss,
  buildPrintablePullSheetHtml,
  injectPrintPageStyle,
  PRINT_PAGE_STYLE_ID,
  PULL_SHEET_FORMATS,
  sortPickListRowsForPrint,
} from '@/src/lib/orders/pullSheetPrint';

const SAMPLE_ROWS: PickListRow[] = [
  {
    rowId: 'r1',
    orderId: 'o1',
    externalOrderId: 'EB-1002',
    platform: 'ebay',
    orderStatus: 'paid',
    buyerName: 'Alex',
    orderedAt: '2026-12-26T10:00:00Z',
    inventoryItemId: 'inv-1',
    sku: 'PKM-PRE-161',
    title: 'Umbreon ex SIR',
    category: 'Pokémon',
    setName: 'Prismatic Evolutions',
    condition: 'NM',
    finish: 'holo',
    language: 'JP',
    quantity: 1,
    unitPrice: 450,
    locationName: 'Singles Cabinet A',
    locationSlot: 'A-049',
  },
  {
    rowId: 'r2',
    orderId: 'o2',
    externalOrderId: 'SH-1001',
    platform: 'shopify',
    orderStatus: 'pending',
    buyerName: 'Sam',
    orderedAt: '2026-12-26T11:00:00Z',
    inventoryItemId: 'inv-2',
    sku: 'MTG-MH3-224',
    title: 'Ulamog, the Defiler',
    category: 'Magic: The Gathering',
    setName: 'Modern Horizons 3',
    condition: 'LP',
    finish: 'normal',
    language: 'EN',
    quantity: 2,
    unitPrice: 42.5,
    locationName: 'Singles Cabinet A',
    locationSlot: 'A-012',
  },
];

describe('Pull Sheet Print Formats & HTML Fallback', () => {
  it('generates exact @page size rules for all 5 paper formats', () => {
    expect(PULL_SHEET_FORMATS.map((f) => f.id)).toEqual([
      'letter',
      'thermal_4x6',
      'half_letter',
      'a4',
      'receipt_80mm',
    ]);
    expect(buildPageRuleCss('letter')).toContain('size: 8.5in 11in');
    expect(buildPageRuleCss('thermal_4x6')).toContain('size: 4in 6in');
    expect(buildPageRuleCss('half_letter')).toContain('size: 5.5in 8.5in');
    expect(buildPageRuleCss('a4')).toContain('size: A4');
    expect(buildPageRuleCss('receipt_80mm')).toContain('size: 80mm auto');
  });

  it('injects and updates a single <style id="deckledger-print-page"> tag', () => {
    injectPrintPageStyle('letter');
    injectPrintPageStyle('thermal_4x6');

    const matches = document.querySelectorAll(`#${PRINT_PAGE_STYLE_ID}`);
    expect(matches.length).toBe(1);
    expect(matches[0].textContent).toContain('size: 4in 6in');
  });

  it('sorts rows by shelf slot or order number', () => {
    const bySlot = sortPickListRowsForPrint(SAMPLE_ROWS, 'by_location');
    expect(bySlot.map((r) => r.locationSlot)).toEqual(['A-012', 'A-049']);

    const byOrder = sortPickListRowsForPrint(SAMPLE_ROWS, 'by_order');
    expect(byOrder.map((r) => r.externalOrderId)).toEqual(['EB-1002', 'SH-1001']);
  });

  it('builds standalone printable HTML with safety badges and break-inside:avoid', () => {
    const html = buildPrintablePullSheetHtml({
      rows: SAMPLE_ROWS,
      format: 'thermal_4x6',
      sortMode: 'by_location',
      storeName: 'DeckLedger Demo Shop',
      printedAtLabel: 'Dec 26, 2026',
    });

    expect(html).toContain('@page { size: 4in 6in; margin: 0.15in; }');
    expect(html).toContain('break-inside:avoid');
    expect(html).toContain('JP');
    expect(html).toContain('Holo / Foil');
    expect(html).toContain('NM');
    expect(html).toContain('A-049');
  });
});
