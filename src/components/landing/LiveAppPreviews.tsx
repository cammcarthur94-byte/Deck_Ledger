import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Coins,
  Layers,
  MapPin,
  Printer,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

/**
 * Code-rendered live preview fallbacks for each real app screenshot slot.
 * Each component renders realistic DeckLedger UI using our Tailwind design tokens
 * until the corresponding real capture is placed in public/landing/.
 */

export function HeroDashboardPreview() {
  // TODO: replace with /landing/hero-dashboard.webp (or /landing/hero-demo.mp4) screenshot
  const recentScans = [
    {
      name: 'Charizard ex (SIR)',
      set: 'Paldean Fates · #234/091',
      game: 'Pokémon',
      condition: 'NM',
      bin: 'Bin A · Binder 02',
      price: '$142.50',
      status: 'Synced',
    },
    {
      name: 'The One Ring (Borderless)',
      set: 'LTR · #0451 · Foil',
      game: 'MTG',
      condition: 'NM',
      bin: 'Bin A · Case 01',
      price: '$98.40',
      status: 'Synced',
    },
    {
      name: 'Monkey.D.Luffy (Alt Art)',
      set: 'OP-05 · Awakening',
      game: 'One Piece',
      condition: 'NM',
      bin: 'Bin B · Row 14',
      price: '$64.00',
      status: 'Queued',
    },
    {
      name: 'Elsa - Spirit of Winter',
      set: 'The First Chapter · #042',
      game: 'Lorcana',
      condition: 'LP',
      bin: 'Bin B · Box 04',
      price: '$31.80',
      status: 'Synced',
    },
  ];

  return (
    <div className="bg-slate-50 p-4 sm:p-5 text-left">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-4">
        <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5">
          <p className="text-[11px] font-medium text-slate-500">Session Scanned</p>
          <p className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">148 cards</p>
        </div>
        <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5">
          <p className="text-[11px] font-medium text-slate-500">Catalog Value</p>
          <p className="mt-0.5 text-lg font-bold text-emerald-700 tabular-nums">$2,418.90</p>
        </div>
        <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5">
          <p className="text-[11px] font-medium text-slate-500">Auto-Matched</p>
          <p className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">98.6%</p>
        </div>
        <div className="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5">
          <p className="text-[11px] font-medium text-slate-500">Channels Live</p>
          <p className="mt-0.5 text-lg font-bold text-slate-900 tabular-nums">4 / 4</p>
        </div>
      </div>

      {/* Split Workspace: Camera Capture + Recognized Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Camera className="h-3.5 w-3.5 text-emerald-600" />
              Live Batch Scanner
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
              Multi-copy x3
            </span>
          </div>

          <div className="relative rounded-lg border border-dashed border-emerald-300 bg-slate-900 px-4 py-6 text-center text-white">
            <div className="mx-auto max-w-[180px] rounded-lg border border-emerald-400/70 bg-slate-800/90 p-3 shadow-sm">
              <p className="text-[11px] font-semibold text-emerald-300">Card Detected</p>
              <p className="mt-0.5 text-xs font-bold text-white">Charizard ex · #234</p>
              <p className="mt-1 text-[11px] text-slate-300 tabular-nums">Market: $142.50 · NM</p>
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <QrCode className="h-3.5 w-3.5 text-slate-400" />
              Mobile QR paired
            </span>
            <span className="font-semibold text-emerald-700">Auto-assigned → Bin A</span>
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2.5">
            <span className="text-xs font-semibold text-slate-800">Recognized Inventory Queue</span>
            <span className="text-[11px] font-medium text-slate-500">Daily price sync active</span>
          </div>
          <div className="divide-y divide-slate-100">
            {recentScans.map((card) => (
              <div
                key={card.name}
                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{card.name}</p>
                  <p className="text-[11px] text-slate-500">
                    {card.game} · {card.set} · {card.condition}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="hidden sm:inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                    <MapPin className="h-3 w-3 text-slate-400" />
                    {card.bin}
                  </span>
                  <span className="font-mono-tabular font-bold text-slate-900">{card.price}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      card.status === 'Synced'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {card.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ScanningSiftPreview() {
  // TODO: replace with /landing/scanning-sift.webp (or .mp4) screenshot
  const bins = [
    {bin: 'Bin A · High Value ($25+)', rule: 'Market >= $25.00', count: 14, action: 'List eBay + Shopify'},
    {bin: 'Bin B · Mid Tier ($5–$25)', rule: '$5.00 – $24.99', count: 42, action: 'Binder Slot Auto'},
    {bin: 'Bin C · Playables & Bulk', rule: 'Market < $5.00', count: 92, action: 'Store Box 12'},
  ];

  return (
    <div className="bg-slate-50 p-4 sm:p-5 text-left space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-600" />
          <span className="text-xs font-semibold text-slate-900">
            Scan &amp; Sift · Progressive Batch #409
          </span>
        </div>
        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 tabular-nums">
          148 / 148 Recognized
        </span>
      </div>

      <div className="space-y-2">
        {bins.map((b) => (
          <div
            key={b.bin}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-3"
          >
            <div>
              <p className="text-xs font-semibold text-slate-900">{b.bin}</p>
              <p className="text-[11px] text-slate-500">Rule: {b.rule}</p>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-bold text-slate-900 tabular-nums">{b.count} cards</span>
              <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                {b.action}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function BuylistDeskPreview() {
  // TODO: replace with /landing/buylist-desk.webp screenshot
  const quoteLines = [
    {card: 'Umbreon VMAX (Alt Art)', game: 'Pokémon', qty: '1x', market: '$890.00', payout: '$578.50'},
    {card: 'Ragavan, Nimble Pilferer', game: 'MTG', qty: '2x', market: '$42.00', payout: '$54.60'},
    {card: 'Blue-Eyes White Dragon', game: 'Yu-Gi-Oh!', qty: '1x', market: '$28.50', payout: '$18.53'},
  ];

  return (
    <div className="bg-slate-50 p-4 sm:p-5 text-left space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
        <div>
          <p className="text-xs font-semibold text-slate-900">Walk-In Quote #BL-1042</p>
          <p className="text-[11px] text-slate-500">Split Payout: 50% Cash · 50% Store Credit (+15%)</p>
        </div>
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold">
          <span className="px-2 py-1 text-slate-500">Cash</span>
          <span className="px-2 py-1 text-slate-500">Credit</span>
          <span className="rounded-md bg-white px-2 py-1 text-emerald-700 shadow-xs">Split</span>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
        {quoteLines.map((line) => (
          <div key={line.card} className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
            <div>
              <p className="font-semibold text-slate-900">
                {line.qty} {line.card}
              </p>
              <p className="text-[11px] text-slate-500">
                {line.game} · Market {line.market}
              </p>
            </div>
            <span className="font-mono-tabular font-bold text-emerald-700">{line.payout}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5">
        <div className="flex items-center gap-2 text-xs">
          <Coins className="h-4 w-4 text-emerald-600" />
          <span className="font-semibold text-slate-900 tabular-nums">
            Total: $325.82 Cash + $374.69 Credit
          </span>
        </div>
        <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Approve &amp; Add to Stock
        </span>
      </div>
    </div>
  );
}

export function LocationsPullsheetPreview() {
  // TODO: replace with /landing/locations-pullsheet.webp screenshot
  const slots = [
    {slot: 'Cabinet A · Drawer 01 · Slot 14', title: 'Dockside Extortionist', qty: 'Pick 2', game: 'MTG'},
    {slot: 'Binder 03 · Page 04 · Pocket 2', title: 'Pikachu ex (Special Art)', qty: 'Pick 1', game: 'Pokémon'},
    {slot: 'Longbox 07 · Row B · Div 09', title: 'Roronoa Zoro (Leader)', qty: 'Pick 4', game: 'One Piece'},
  ];

  return (
    <div className="bg-slate-50 p-4 sm:p-5 text-left space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-emerald-600" />
          <span className="text-xs font-semibold text-slate-900">
            Pull Sheet · 7 Open Orders (Sorted by Slot)
          </span>
        </div>
        <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
          <Printer className="h-3.5 w-3.5" />
          Print 4x6 / Letter
        </span>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
        {slots.map((item) => (
          <div key={item.slot} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
            <div>
              <p className="font-mono-tabular text-[11px] font-semibold text-emerald-700">
                {item.slot}
              </p>
              <p className="font-semibold text-slate-900">
                {item.title} <span className="font-normal text-slate-500">· {item.game}</span>
              </p>
            </div>
            <span className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white tabular-nums">
              {item.qty}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MarketplacesSyncPreview() {
  // TODO: replace with /landing/marketplaces-sync.webp screenshot
  const channels = [
    {name: 'eBay Storefront', currency: 'USD', listings: '4,120', margin: '+14.2%', status: 'Connected'},
    {name: 'Shopify Online', currency: 'CAD / USD', listings: '6,840', margin: '+18.5%', status: 'Connected'},
    {name: 'Square POS', currency: 'CAD', listings: '6,840', margin: 'In-Store', status: 'Synced 2m ago'},
    {name: 'Wix & TCGplayer CSV', currency: 'USD', listings: '2,910', margin: '+12.0%', status: 'Auto-Repriced'},
  ];

  return (
    <div className="bg-slate-50 p-4 sm:p-5 text-left space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <RefreshCw className="h-4 w-4 text-emerald-600" />
          <span className="text-xs font-semibold text-slate-900">
            Multi-Channel Sync &amp; Oversell Guard
          </span>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
          <ShieldCheck className="h-3.5 w-3.5" />
          358k+ Catalog Synced Daily
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {channels.map((ch) => (
          <div
            key={ch.name}
            className="rounded-xl border border-slate-200 bg-white p-3 flex flex-col justify-between gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">{ch.name}</span>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                {ch.status}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
              <span>{ch.listings} active</span>
              <span className="font-semibold text-slate-800">
                {ch.currency} · {ch.margin}
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[11px] text-slate-600">
        <span>Order sold on eBay → decrements Shopify &amp; Square instantly</span>
        <ArrowRight className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
      </div>
    </div>
  );
}
