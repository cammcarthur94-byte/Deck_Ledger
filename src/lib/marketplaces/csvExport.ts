import {
  convertAmount,
  DEFAULT_FX_RATES,
  type OrgCurrencyContext,
} from '@/src/lib/currency';
import {sanitizeCsvExportCell} from '@/src/lib/inventory/csvImporter';
import type {
  CardmarketChannelSettings,
  TcgplayerChannelSettings,
} from '@/src/lib/marketplaces/settings';
import type {InventoryItem} from '@/src/types/domain';

export function buildTcgplayerInventoryCsv(
  items: InventoryItem[],
  settings?: Partial<TcgplayerChannelSettings>,
  currencyCtx?: OrgCurrencyContext,
): string {
  const header = [
    'SKU',
    'Product Line',
    'Set Name',
    'Product Name',
    'Number',
    'Condition',
    'Finish',
    'Add to Quantity',
    'TCG Marketplace Price',
    'Direct Eligible',
  ];
  const markup = 1 + Number(settings?.markupPercent ?? 0) / 100;
  const rows = items
    .filter((i) => i.quantity > 0)
    .map((item) => {
      const rawBasePrice = item.list_price > 0 ? item.list_price : (item.market_price ?? 0.99);
      const basePrice =
        currencyCtx && currencyCtx.baseCurrency !== 'USD' && item.list_price > 0
          ? (convertAmount(
              rawBasePrice,
              currencyCtx.baseCurrency,
              'USD',
              currencyCtx.fxRates ?? DEFAULT_FX_RATES,
            ) ?? rawBasePrice)
          : rawBasePrice;
      const finalPrice = Math.max(0.01, basePrice * markup).toFixed(2);
      return [
        item.sku,
        item.category,
        item.set_name,
        item.title,
        item.card_number,
        item.condition,
        item.finish,
        item.quantity,
        finalPrice,
        settings?.directEligibleDefault ? 'Yes' : 'No',
      ]
        .map(sanitizeCsvExportCell)
        .join(',');
    });
  return [header.join(','), ...rows].join('\n');
}

export function buildCardmarketInventoryCsv(
  items: InventoryItem[],
  settings?: Partial<CardmarketChannelSettings>,
  currencyCtx?: OrgCurrencyContext,
): string {
  const header = [
    'SKU',
    'Game',
    'Set',
    'Name',
    'Number',
    'Language',
    'Condition',
    'Foil',
    'Signed',
    'Altered',
    'Quantity',
    'Price (EUR)',
  ];
  const cmCondMap: Record<string, string> = {
    NM: 'NM',
    LP: 'EX',
    MP: 'GD',
    HP: 'LP',
    DMG: 'PO',
    Graded: 'MT',
  };
  const rows = items
    .filter((i) => i.quantity > 0)
    .map((item) => {
      const rawBasePrice = item.list_price > 0 ? item.list_price : (item.market_price ?? 0.5);
      const basePrice =
        currencyCtx && currencyCtx.baseCurrency !== 'EUR' && item.list_price > 0
          ? (convertAmount(
              rawBasePrice,
              currencyCtx.baseCurrency,
              'EUR',
              currencyCtx.fxRates ?? DEFAULT_FX_RATES,
            ) ?? rawBasePrice)
          : rawBasePrice;
      const condition =
        settings?.conditionMapping === 'tcg_to_cm'
          ? (cmCondMap[item.condition] ?? item.condition)
          : item.condition;
      const isFoil =
        settings?.defaultFoil || /foil|holo/i.test(item.finish || '') ? 'Yes' : 'No';
      return [
        item.sku,
        item.category,
        item.set_name,
        item.title,
        item.card_number,
        settings?.defaultLanguage ?? 'English',
        condition,
        isFoil,
        settings?.defaultSigned ? 'Yes' : 'No',
        settings?.defaultAltered ? 'Yes' : 'No',
        item.quantity,
        Math.max(0.02, basePrice).toFixed(2),
      ]
        .map(sanitizeCsvExportCell)
        .join(',');
    });
  return [header.join(','), ...rows].join('\n');
}

export function downloadCsvFile(filename: string, content: string): void {
  if (typeof window === 'undefined') return;
  const blob = new Blob([content], {type: 'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
