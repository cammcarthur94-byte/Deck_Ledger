import {describe, expect, it} from 'vitest';
import {escapeCsv} from '../../server-api/scan-corrections/export';
import {computeChannelBreakdown} from '@/src/lib/analytics/metrics';
import {DEFAULT_FX_RATES, type OrgCurrencyContext} from '@/src/lib/currency';
import {computeDashboardKpis} from '@/src/lib/dashboard/metrics';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {
  decodeCsvBytes,
  MAX_CSV_ROWS,
  parseRawCsvTable,
} from '@/src/lib/inventory/csvImporter';
import {
  buildCardmarketInventoryCsv,
  buildTcgplayerInventoryCsv,
} from '@/src/lib/marketplaces/csvExport';

describe('Post-Launch Polish Batch (N-03, F-31, F-36)', () => {
  it('N-03: computeDashboardKpis applies fx_rate_snapshot to openOrdersValue', () => {
    const demo = createDemoWorkspace();
    const openOrder = {
      ...demo.orders[0],
      id: 'ord-open-fx',
      status: 'paid' as const,
      total_amount: 100, // USD
      fx_rate_snapshot: 1.4, // -> 140 CAD
    };
    const kpis = computeDashboardKpis({
      ...demo,
      orders: [openOrder],
    });
    expect(kpis.openOrdersValue).toBe(140);
  });

  it('N-03: computeChannelBreakdown converts foreign-currency activeValue to org baseCurrency', () => {
    const demo = createDemoWorkspace();
    const org = {
      ...demo.organization,
      base_currency: 'CAD' as const,
      fx_rates_json: {...DEFAULT_FX_RATES, CAD: 1.4, USD: 1},
    };
    const activeUsdListing = {
      ...demo.marketplaceListings[0],
      id: 'listing-active-fx',
      platform: 'ebay' as const,
      status: 'active' as const,
      listed_price: 10,
      listed_quantity: 2,
      currency: 'USD' as const,
    };
    const rows = computeChannelBreakdown(
      {
        ...demo,
        organization: org,
        marketplaceListings: [activeUsdListing],
      },
      [],
    );
    const ebayRow = rows.find((r) => r.platformKey === 'ebay');
    // 10 USD * 2 = 20 USD -> 28 CAD at 1.4
    expect(ebayRow?.activeValue).toBe(28);
  });

  it('N-03: marketplace CSV exports convert list_price from CAD baseCurrency to USD / EUR', () => {
    const demo = createDemoWorkspace();
    const cadCtx: OrgCurrencyContext = {
      baseCurrency: 'CAD',
      fxRates: {...DEFAULT_FX_RATES, CAD: 1.4, EUR: 0.9},
      fxBufferPct: 0,
    };
    const item = {
      ...demo.inventoryItems[0],
      quantity: 1,
      list_price: 14.0, // 14.00 CAD = 10.00 USD = 9.00 EUR
    };

    const tcgCsv = buildTcgplayerInventoryCsv([item], {}, cadCtx);
    expect(tcgCsv.split('\n')[1]).toContain(',10.00,');

    const cmCsv = buildCardmarketInventoryCsv([item], {}, cadCtx);
    expect(cmCsv.split('\n')[1]).toContain(',9.00');
  });

  it('F-31: parseRawCsvTable flags truncated=true and totalRowCount when rows exceed MAX_CSV_ROWS', () => {
    const lines = ['Title,Qty'];
    const total = MAX_CSV_ROWS + 5;
    for (let i = 1; i <= total; i += 1) {
      lines.push(`Card ${i},1`);
    }
    const parsed = parseRawCsvTable(lines.join('\n'));
    expect(parsed.rows).toHaveLength(MAX_CSV_ROWS);
    expect(parsed.truncated).toBe(true);
    expect(parsed.totalRowCount).toBe(total);
  });

  it('F-31: decodeCsvBytes falls back to windows-1252 when UTF-8 decoding fails', () => {
    // "Pokémon" encoded in Windows-1252 (0xE9 for 'é', invalid standalone UTF-8 byte)
    const win1252Bytes = new Uint8Array([0x50, 0x6f, 0x6b, 0xe9, 0x6d, 0x6f, 0x6e]);
    expect(decodeCsvBytes(win1252Bytes)).toBe('Pokémon');
  });

  it('F-36: escapeCsv prefixes leading formula-injection characters with single quote', () => {
    expect(escapeCsv('=1+1')).toBe("'=1+1");
    expect(escapeCsv('+SUM(A1)')).toBe("'+SUM(A1)");
    expect(escapeCsv('-10')).toBe("'-10");
    expect(escapeCsv('@cmd')).toBe("'@cmd");
    expect(escapeCsv('\t=cmd')).toBe("'\t=cmd");
    expect(escapeCsv('normal,text')).toBe('"normal,text"');
  });
});
