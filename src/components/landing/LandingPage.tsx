import {
  ArrowRight,
  BarChart3,
  Boxes,
  Camera,
  Check,
  ChevronDown,
  Clock,
  Layers,
  Menu,
  Minus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import {BookDemoSection} from '@/src/components/landing/BookDemoSection';
import {RevealOnScroll} from '@/src/components/landing/RevealOnScroll';
import {MarketplaceLogo} from '@/src/components/ui/MarketplaceLogo';
import {
  ScreenshotFrame,
  type ScreenshotHotspot,
} from '@/src/components/landing/ScreenshotFrame';
import {InteractivePlayground} from '@/src/components/landing/InteractivePlayground';
import {
  EXTRA_SEAT_MONTHLY_PRICE_USD,
  PAID_SUBSCRIPTION_PLANS,
  SCAN_PACK_ADDONS,
  type BillingInterval,
} from '@/src/lib/billing/plans';
import type {PlanTier} from '@/src/types/domain';

interface LandingPageProps {
  runtimeMode: 'demo' | 'supabase';
  onSignIn: () => void;
  onGetStarted: (planTier?: PlanTier) => void;
  onEnterDemo?: () => void;
}

const SUPPORTED_MARKETPLACES = [
  {name: 'Shopify', platform: 'shopify'},
  {name: 'eBay', platform: 'ebay'},
  {name: 'TCGplayer', platform: 'tcgplayer'},
  {name: 'Cardmarket', platform: 'cardmarket'},
  {name: 'Mana Pool', platform: 'mana_pool'},
  {name: 'Square', platform: 'square'},
  {name: 'Wix', platform: 'wix'},
  {name: 'WooCommerce', platform: 'woocommerce'},
] as const;

const SUPPORTED_GAMES = [
  'Magic: The Gathering',
  'Pokémon',
  'Pokémon Japan',
  'Yu-Gi-Oh!',
  'Disney Lorcana',
  'One Piece',
  'Star Wars: Unlimited',
  'Flesh and Blood',
  'Digimon',
  'Dragon Ball Super',
  'Union Arena',
  'Gundam Card Game',
  'Grand Archive',
  'Final Fantasy TCG',
  'Riftbound',
  'Naruto',
  'Sports Cards',
];

interface ShowcaseTab {
  id: 'scan' | 'inventory' | 'repricing' | 'analytics';
  label: string;
  shortLabel: string;
  title: string;
  description: string;
  src: string;
  alt: string;
  caption: string;
  icon: typeof Camera;
  highlights: string[];
  hotspots: ScreenshotHotspot[];
}

const SHOWCASE_TABS: ShowcaseTab[] = [
  {
    id: 'scan',
    label: 'Scan & Identify',
    shortLabel: 'Scan',
    title: 'Progressive Vision AI + Catalog Verification',
    description:
      'Pair a phone via QR, upload desktop batches, or connect a USB camera/sorter. Set codes, collector numbers, foil finishes, and rarities normalize automatically.',
    src: '/images/landing/scanning.png',
    alt: 'DeckLedger Scanning Station workspace',
    caption: 'app.deckledger.com/scanning',
    icon: Camera,
    highlights: [
      'Mobile QR streaming, computer batch upload, and USB sorter bridge',
      'Set canonicalization, collector # cleanup, and foil finish verification',
      'Default Price Rule auto-applied on intake so cards never pile up unpriced',
    ],
    hotspots: [
      {
        id: 'scan-methods',
        xPct: 42,
        yPct: 29,
        label: '3 Intake Modes',
        detail: 'Switch seamlessly between computer batch upload, live mobile QR streaming, and USB camera sorters.',
      },
      {
        id: 'scan-verify',
        xPct: 69,
        yPct: 29,
        label: 'Catalog Verification',
        detail: 'Every scan cross-checks set symbols, collector numbers, and rarity against 358,000+ cached records.',
      },
      {
        id: 'scan-resume',
        xPct: 92,
        yPct: 54,
        label: 'Resume & Review',
        detail: 'Pause and resume active stacks anytime without losing partially scanned batches.',
      },
    ],
  },
  {
    id: 'inventory',
    label: 'Chaos Inventory & Pick Lists',
    shortLabel: 'Inventory',
    title: 'Exact Bin/Slot Tracking & Walk-Order Picking',
    description:
      'Assign numbered box and binder slots (A-#011) automatically, Shift+Click bulk edit dozens of rows in seconds, and pull paid orders in walking order.',
    src: '/images/landing/inventory.png',
    alt: 'DeckLedger Shop Inventory table with bin slots and pricing',
    caption: 'app.deckledger.com/inventory',
    icon: Boxes,
    highlights: [
      'Auto-incrementing bin & slot codes with automatic box rollover',
      'Shift+Click range selection for instant bulk price, condition, or slot edits',
      'Walk-order pull sheets sorted by cabinet and slot sequence',
    ],
    hotspots: [
      {
        id: 'inv-filters',
        xPct: 29,
        yPct: 27,
        label: 'Instant Sidebar Filters',
        detail: 'Isolate Needs Price, Unlisted, Aging, or specific games in a single click.',
      },
      {
        id: 'inv-slots',
        xPct: 83,
        yPct: 27,
        label: 'Chaos Slot Codes',
        detail: 'Every copy maps to an exact bin/slot like A-#011 so you never hunt through longboxes.',
      },
      {
        id: 'inv-prices',
        xPct: 57,
        yPct: 11,
        label: 'Live Market vs. List Price',
        detail: 'Spot price variance outliers immediately with inline editing and lock controls.',
      },
    ],
  },
  {
    id: 'repricing',
    label: 'Automated Repricing & Guardrails',
    shortLabel: 'Repricing',
    title: 'Aging Markdowns & Market-Shift Rules With Safety Locks',
    description:
      'Run 30/60-day slow-mover markdowns and market-drop reactions backed by hard price floors, min margin %, cooldowns, dry-run previews, and an approval queue.',
    src: '/images/landing/price-rules.png',
    alt: 'DeckLedger Automated Repricing Rules and Guardrails',
    caption: 'app.deckledger.com/price-rules',
    icon: SlidersHorizontal,
    highlights: [
      'Tiered aging markdowns (highest matching tier only, never stacked)',
      'Circuit breaker forces Queue for Approval if a drop exceeds your max %',
      'Dry-Run Preview + Pending Price Changes queue with 1-click Undo',
    ],
    hotspots: [
      {
        id: 'rep-tiers',
        xPct: 27,
        yPct: 44,
        label: 'Unified Rules Table',
        detail: 'Manage channel markups, aging markdowns, and market-change rules with strict priority order.',
      },
      {
        id: 'rep-guardrails',
        xPct: 82,
        yPct: 40,
        label: 'Profit Guardrails',
        detail: 'Enforce min price floors, min margin over cost basis, cooldown days, and bulk exclusions.',
      },
      {
        id: 'rep-preview',
        xPct: 81,
        yPct: 10,
        label: 'Dry-Run & Approval Queue',
        detail: 'Preview every proposed change before applying, or route updates to Action Center for review.',
      },
    ],
  },
  {
    id: 'analytics',
    label: 'True Net Profit Analytics',
    shortLabel: 'Analytics',
    title: 'Real Take-Home Profit After Fees, Shipping & FX',
    description:
      'Stop guessing margins from gross revenue. Track net take-home profit across USD, CAD, and EUR with order-level shipping costs and channel fees included.',
    src: '/images/landing/analytics.png',
    alt: 'DeckLedger Shop Analytics and Net Profit Breakdown',
    caption: 'app.deckledger.com/analytics',
    icon: BarChart3,
    highlights: [
      'Order-level shipping cost tracking (API actual, rule estimate, or manual)',
      'Automatic FX rate snapshots for cross-border USD/CAD/EUR sales',
      'Revenue & net profit broken down by storefront, game, and stock age',
    ],
    hotspots: [
      {
        id: 'ana-kpis',
        xPct: 56,
        yPct: 25,
        label: 'True Net Margin KPIs',
        detail: 'See Gross Sales vs. Take-Home Profit after marketplace fees, shipping, and card cost.',
      },
      {
        id: 'ana-trend',
        xPct: 66,
        yPct: 41,
        label: 'Sales & Profit Trend',
        detail: 'Compare gross revenue against net profit over 7D, 30D, 90D, YTD, or All Time.',
      },
      {
        id: 'ana-channels',
        xPct: 96,
        yPct: 41,
        label: 'Channel Revenue Split',
        detail: 'Pinpoint which marketplaces drive the highest take-home margin, not just volume.',
      },
    ],
  },
];

const WORKFLOW_STEPS = [
  {
    step: '1',
    title: 'Scan from Phone, Desktop, or Sorter',
    description:
      'Snap stacks via mobile QR camera, drag-and-drop batches, or stream from a USB camera bridge with instant catalog matching.',
  },
  {
    step: '2',
    title: 'Auto-Price with Safety Guardrails',
    description:
      'Apply your default Price Rule on intake and let floor, margin, and max-drop guardrails protect every single card.',
  },
  {
    step: '3',
    title: 'Publish & Sync Stock Everywhere',
    description:
      'Push listings across up to 8 storefronts with shared slot tracking and automatic oversell protection when orders arrive.',
  },
];

interface ComparisonRow {
  feature: string;
  deckledger: true | string;
  spreadsheets: false | string;
  singleChannel: false | string;
}

const COMPARISON_ROWS: ComparisonRow[] = [
  {
    feature: 'Multi-game AI + catalog verification (16+ games)',
    deckledger: true,
    spreadsheets: false,
    singleChannel: '1–2 games max',
  },
  {
    feature: 'Chaos bin/slot inventory & walk-order pick lists',
    deckledger: true,
    spreadsheets: 'Manual typing',
    singleChannel: false,
  },
  {
    feature: 'Aging & market-shift repricing with approval queue',
    deckledger: true,
    spreadsheets: false,
    singleChannel: 'Auto-only risk',
  },
  {
    feature: 'True net profit (channel fees + order shipping + FX)',
    deckledger: true,
    spreadsheets: 'Broken formulas',
    singleChannel: false,
  },
  {
    feature: 'Multi-channel sync & oversell protection (8 channels)',
    deckledger: true,
    spreadsheets: false,
    singleChannel: 'Single storefront',
  },
];

const FAQ_ITEMS = [
  {
    q: 'Which trading card and sports card games are supported?',
    a: 'DeckLedger supports 16+ games including Magic: The Gathering, Pokémon, Pokémon Japan, Yu-Gi-Oh!, Disney Lorcana, One Piece, Star Wars: Unlimited, Flesh and Blood, Digimon, Dragon Ball Super, Union Arena, Gundam Card Game, Grand Archive, Final Fantasy TCG, Riftbound, Naruto, and Sports Cards.',
  },
  {
    q: 'How does mobile QR, desktop, and USB sorter scanning work?',
    a: 'Open a scan session on your desktop and scan the QR code with any phone to stream card photos straight into your batch—no app store install required. You can also drag-and-drop desktop folders or connect a USB camera / physical sorter bridge.',
  },
  {
    q: 'Can automated repricing ever accidentally tank a card’s price?',
    a: 'No. Every rule enforces a minimum price floor, minimum margin % over cost basis, cooldown days, and a max single-drop circuit breaker that forces any unusually large drop into your Pending Price Changes approval queue—plus you can Dry-Run preview every rule first.',
  },
  {
    q: 'How does DeckLedger handle CAD, USD, and EUR multi-currency pricing?',
    a: 'Catalog market prices normalize from USD into your shop’s base currency using daily FX rates, marketplace fee configs convert fixed fees per channel, and every order snapshots its FX rate so Take-Home Profit stays accurate.',
  },
  {
    q: 'Can I migrate existing inventory from TCGplayer, Mana Pool, or spreadsheets?',
    a: 'Yes. CSV Hub includes auto-detected presets for TCGplayer, Mana Pool, Cardmarket, and custom spreadsheets, with Windows-1252/UTF-8 encoding support, duplicate merge controls, and 1-click import rollback.',
  },
  {
    q: 'What happens when a card sells on one marketplace?',
    a: 'Verified webhooks and order sync immediately decrement available inventory in that bin/slot and queue quantity updates across your other connected storefronts to prevent overselling.',
  },
];

export function LandingPage({
  runtimeMode,
  onSignIn,
  onGetStarted,
  onEnterDemo,
}: LandingPageProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeShowcaseId, setActiveShowcaseId] = useState<ShowcaseTab['id']>('scan');
  const [lightboxMedia, setLightboxMedia] = useState<{
    label: string;
    src: string;
    alt: string;
    caption: string;
  } | null>(null);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>('monthly');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | 'support' | null>(null);

  const activeShowcase =
    SHOWCASE_TABS.find((t) => t.id === activeShowcaseId) ?? SHOWCASE_TABS[0];

  useEffect(() => {
    if (!lightboxMedia && !legalModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxMedia(null);
        setLegalModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxMedia, legalModal]);

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 font-['Inter',system-ui,-apple-system,sans-serif] leading-[1.6] selection:bg-emerald-100 selection:text-emerald-900">
      {/* 1. Sticky Minimal Header */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 h-16">
          <a
            href="#top"
            className="flex items-center gap-2.5 text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded-lg"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
              <Layers className="h-4 w-4" />
            </span>
            <span className="font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-base font-bold tracking-tight">
              DeckLedger
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => scrollToSection('how-it-works')}
              className="hover:text-slate-900 motion-safe:transition-colors"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('features')}
              className="hover:text-slate-900 motion-safe:transition-colors"
            >
              Features
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('compare')}
              className="hover:text-slate-900 motion-safe:transition-colors"
            >
              Compare
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('pricing')}
              className="hover:text-slate-900 motion-safe:transition-colors"
            >
              Pricing
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('book-demo')}
              className="hover:text-slate-900 motion-safe:transition-colors"
            >
              Book a Demo
            </button>
          </nav>

          <div className="hidden md:flex items-center gap-3">
            <button
              type="button"
              onClick={onSignIn}
              className="rounded-xl px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 motion-safe:transition-colors"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => onGetStarted()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 motion-safe:transition-colors"
            >
              <span>Start Free</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-2">
            <button
              type="button"
              onClick={() => scrollToSection('how-it-works')}
              className="block w-full rounded-xl px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('features')}
              className="block w-full rounded-xl px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Features
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('compare')}
              className="block w-full rounded-xl px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Compare
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('pricing')}
              className="block w-full rounded-xl px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Pricing
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('book-demo')}
              className="block w-full rounded-xl px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Book a Demo
            </button>
            <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onSignIn();
                }}
                className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700"
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onGetStarted();
                }}
                className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white"
              >
                Start Free
              </button>
            </div>
          </div>
        )}
      </header>

      <main id="top">
        {/* 2. Strong Outcome-Driven Hero (Above the Fold — instant render) */}
        <section className="relative overflow-hidden bg-gradient-to-b from-slate-50/70 via-white to-white pt-12 pb-16 sm:pt-16 sm:pb-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto max-w-3xl text-center">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50/80 px-3.5 py-1 text-xs font-semibold text-emerald-800">
                <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                <span>Built for TCG &amp; Sports Card Sellers · 16+ Games Supported</span>
              </div>

              <h1 className="mt-5 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-3xl sm:text-5xl lg:text-[52px] font-extrabold tracking-tight text-slate-900 leading-[1.1]">
                Scan, Price, and List Singles Across Every Channel —{' '}
                <span className="text-emerald-600">Without Spreadsheets.</span>
              </h1>

              <p className="mx-auto mt-5 max-w-[65ch] text-base sm:text-lg text-slate-600 leading-[1.6]">
                Turn unsorted stacks into catalog-verified, auto-priced inventory synced across
                Shopify, eBay, TCGplayer, Cardmarket, Mana Pool, Square, Wix, and WooCommerce.
              </p>

              <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => onGetStarted()}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 motion-safe:transition-colors"
                >
                  <span>Start 7-Day Free Trial</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onEnterDemo) {
                      onEnterDemo();
                    } else {
                      scrollToSection('features');
                    }
                  }}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-50 motion-safe:transition-colors"
                >
                  <span>Explore Interactive Demo</span>
                </button>
              </div>

              <p className="mt-4 text-xs font-medium text-slate-500">
                7-day free trial · No credit card required · Free starter scans included
              </p>
            </div>

            {/* Hero Visual */}
            <div className="relative mx-auto mt-10 sm:mt-12 max-w-6xl space-y-4">
              <ScreenshotFrame
                src="/images/landing/dashboard.png"
                alt="DeckLedger Dashboard showing KPIs, Action Queue, and Sales Trend"
                caption="app.deckledger.com/dashboard"
                priority
                onZoom={() =>
                  setLightboxMedia({
                    label: 'Shop Dashboard',
                    src: '/images/landing/dashboard.png',
                    alt: 'DeckLedger Dashboard showing KPIs, Action Queue, and Sales Trend',
                    caption: 'app.deckledger.com/dashboard',
                  })
                }
              />

              {/* Crisp 3-item highlight strip beneath the browser frame */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 shadow-2xs">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  <span>Real-time Market Sync</span>
                </div>
                <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 shadow-2xs">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Auto-Applied Price Rules</span>
                </div>
                <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 shadow-2xs">
                  <Layers className="h-3.5 w-3.5 text-emerald-600" />
                  <span>8 Connected Channels</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Immediate Trust & Ecosystem Strip */}
        <section className="border-y border-slate-200/80 bg-slate-50/70 py-8">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center gap-3 md:gap-6">
              <span className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                8 Sales Channels
              </span>
              <div className="grid flex-1 grid-cols-2 sm:grid-cols-4 gap-2.5">
                {SUPPORTED_MARKETPLACES.map((mp) => (
                  <span
                    key={mp.platform}
                    className="inline-flex items-center justify-center sm:justify-start gap-2.5 rounded-xl border border-slate-200/90 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-800 shadow-2xs"
                  >
                    <MarketplaceLogo
                      platform={mp.platform}
                      size="sm"
                      className="border-0 bg-transparent p-0"
                    />
                    <span>{mp.name}</span>
                  </span>
                ))}
              </div>
            </div>

            <div className="flex flex-col md:flex-row md:items-center gap-3 md:gap-6">
              <span className="shrink-0 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                16+ Card Games
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {SUPPORTED_GAMES.map((game) => (
                  <span
                    key={game}
                    className="rounded-full border border-slate-200/80 bg-white/80 px-2.5 py-0.5 text-xs font-medium text-slate-600"
                  >
                    {game}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 4. Interactive Product Showcase ("See the Real Workspace") */}
        <section id="features" className="py-16 sm:py-20 scroll-mt-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <RevealOnScroll>
              <div className="mx-auto max-w-2xl text-center">
                <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                  See the Real Workspace
                </span>
                <h2 className="mt-3 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-[1.15]">
                  Every workflow from raw stack to shipped order.
                </h2>
                <p className="mx-auto mt-3 max-w-[65ch] text-sm sm:text-base text-slate-600 leading-[1.6]">
                  Click through the four core views and tap any hotspot pin to inspect how DeckLedger replaces spreadsheets.
                </p>
              </div>
            </RevealOnScroll>

            {/* Tabbed Switcher */}
            <div className="mt-8 flex justify-center">
              <div
                role="tablist"
                aria-label="Workspace feature showcase"
                className="inline-flex flex-wrap justify-center gap-1.5 rounded-2xl border border-slate-200 bg-slate-100/80 p-1.5"
              >
                {SHOWCASE_TABS.map((tab) => {
                  const active = tab.id === activeShowcase.id;
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveShowcaseId(tab.id)}
                      className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-semibold motion-safe:transition-all motion-safe:duration-200 ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 ${active ? 'text-emerald-600' : 'text-slate-500'}`}
                      />
                      <span className="hidden sm:inline">{tab.label}</span>
                      <span className="sm:hidden">{tab.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active Showcase Content */}
            <div
              key={activeShowcase.id}
              className="mt-8 space-y-6 animate-page-enter"
            >
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start rounded-2xl border border-slate-200/80 bg-slate-50/70 p-6">
                <div className="lg:col-span-6 space-y-3">
                  <h3 className="font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-2xl font-bold tracking-tight text-slate-900 leading-[1.2]">
                    {activeShowcase.title}
                  </h3>
                  <p className="max-w-[65ch] text-sm sm:text-base text-slate-600 leading-[1.6]">
                    {activeShowcase.description}
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => onGetStarted()}
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 motion-safe:transition-colors"
                    >
                      <span>Try {activeShowcase.shortLabel} Free</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <ul className="lg:col-span-6 space-y-3 lg:pt-1">
                  {activeShowcase.highlights.map((item) => (
                    <li key={item} className="flex items-start gap-2.5 text-sm text-slate-700">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                        <Check className="h-3 w-3" />
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mx-auto w-full">
                <ScreenshotFrame
                  src={activeShowcase.src}
                  alt={activeShowcase.alt}
                  caption={activeShowcase.caption}
                  hotspots={activeShowcase.hotspots}
                  onZoom={() =>
                    setLightboxMedia({
                      label: activeShowcase.label,
                      src: activeShowcase.src,
                      alt: activeShowcase.alt,
                      caption: activeShowcase.caption,
                    })
                  }
                />
              </div>
            </div>
          </div>
        </section>

        {/* 5. Interactive 4-Tab Playground */}
        <section className="bg-slate-50/70 py-14 sm:py-16 border-y border-slate-200/70">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <RevealOnScroll>
              <InteractivePlayground onStartSaving={(planTier) => onGetStarted(planTier)} />
            </RevealOnScroll>
          </div>
        </section>

        {/* 6. 3-Step Workflow Strip */}
        <section id="how-it-works" className="py-16 sm:py-20 scroll-mt-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <RevealOnScroll>
              <div className="mx-auto max-w-2xl text-center">
                <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700">
                  Simple 3-Step Intake
                </span>
                <h2 className="mt-3 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-[1.15]">
                  From Unsorted Stack to Listed in 3 Steps
                </h2>
              </div>
            </RevealOnScroll>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6">
              {WORKFLOW_STEPS.map((item, idx) => (
                <RevealOnScroll key={item.step} delayMs={idx * 75}>
                  <div className="h-full rounded-2xl border border-slate-200 bg-white p-6 shadow-xs hover:border-emerald-300 hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-safe:transition-all motion-safe:duration-200">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-sm font-bold text-white tabular-nums">
                      {item.step}
                    </div>
                    <h3 className="mt-4 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-lg font-bold text-slate-900 leading-snug">
                      {item.title}
                    </h3>
                    <p className="mt-2 text-sm text-slate-600 leading-[1.6]">
                      {item.description}
                    </p>
                  </div>
                </RevealOnScroll>
              ))}
            </div>
          </div>
        </section>

        {/* 7. "What Sets DeckLedger Apart" Comparison Table */}
        <section id="compare" className="bg-slate-50/70 py-16 sm:py-20 border-y border-slate-200/70 scroll-mt-16">
          <div className="mx-auto max-w-5xl px-4 sm:px-6">
            <RevealOnScroll>
              <div className="mx-auto max-w-2xl text-center">
                <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                  Why Switch
                </span>
                <h2 className="mt-3 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-[1.15]">
                  What Sets DeckLedger Apart
                </h2>
                <p className="mx-auto mt-3 max-w-[65ch] text-sm sm:text-base text-slate-600 leading-[1.6]">
                  Built specifically for multichannel trading card operations—not repurposed general retail tools.
                </p>
              </div>
            </RevealOnScroll>

            <RevealOnScroll delayMs={80}>
              <div className="mt-10 overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">
                <table className="w-full min-w-[580px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80">
                      <th className="px-5 py-4 font-semibold text-slate-700">Capability</th>
                      <th className="px-5 py-4 text-center font-bold text-emerald-700 bg-emerald-50/60">
                        DeckLedger
                      </th>
                      <th className="px-5 py-4 text-center font-semibold text-slate-600">
                        Spreadsheets
                      </th>
                      <th className="px-5 py-4 text-center font-semibold text-slate-600">
                        Single-Channel Tools
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {COMPARISON_ROWS.map((row) => (
                      <tr key={row.feature} className="hover:bg-slate-50/50">
                        <td className="px-5 py-4 font-medium text-slate-900">{row.feature}</td>
                        <td className="px-5 py-4 text-center bg-emerald-50/30">
                          {row.deckledger === true ? (
                            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-white">
                              <Check className="h-3.5 w-3.5" />
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-emerald-700">
                              {row.deckledger}
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-4 text-center">
                          {row.spreadsheets === false ? (
                            <span className="inline-flex items-center justify-center text-slate-400" aria-label="Not supported">
                              <Minus className="h-4 w-4" />
                            </span>
                          ) : (
                            <span className="text-xs text-slate-500">{row.spreadsheets}</span>
                          )}
                        </td>
                        <td className="px-5 py-4 text-center">
                          {row.singleChannel === false ? (
                            <span className="inline-flex items-center justify-center text-slate-400" aria-label="Not supported">
                              <Minus className="h-4 w-4" />
                            </span>
                          ) : (
                            <span className="text-xs text-slate-500">{row.singleChannel}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </RevealOnScroll>
          </div>
        </section>

        {/* 8. Transparent Pricing Section */}
        <section id="pricing" className="py-16 sm:py-20 scroll-mt-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <RevealOnScroll>
              <div className="mx-auto max-w-2xl text-center">
                <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                  Simple, Predictable Pricing
                </span>
                <h2 className="mt-3 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-[1.15]">
                  Start with a 7-Day Free Trial. Scale when you grow.
                </h2>
                <p className="mx-auto mt-3 max-w-[65ch] text-sm sm:text-base text-slate-600 leading-[1.6]">
                  Every plan includes all 16+ games, catalog price sync, and repricing guardrails.
                </p>

                {/* Monthly / Annual Toggle */}
                <div className="mt-6 inline-flex items-center rounded-full border border-slate-200 bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setBillingInterval('monthly')}
                    className={`rounded-full px-4 py-1.5 text-xs font-semibold motion-safe:transition-colors ${
                      billingInterval === 'monthly'
                        ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillingInterval('annual')}
                    className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold motion-safe:transition-colors ${
                      billingInterval === 'annual'
                        ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>Annual</span>
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                      Save 20%
                    </span>
                  </button>
                </div>
              </div>
            </RevealOnScroll>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch">
              {PAID_SUBSCRIPTION_PLANS.map((plan) => {
                const price =
                  billingInterval === 'annual'
                    ? plan.annualMonthlyPriceUsd
                    : plan.monthlyPriceUsd;
                const isPopular = Boolean(plan.popular);
                return (
                  <div
                    key={plan.id}
                    className={`flex flex-col rounded-2xl border bg-white p-6 motion-safe:transition-all motion-safe:duration-200 hover:shadow-md ${
                      isPopular
                        ? 'border-2 border-emerald-600 shadow-sm ring-4 ring-emerald-50'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-lg font-bold text-slate-900">
                        {plan.name}
                      </h3>
                      {isPopular && (
                        <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                          Most Popular
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs text-slate-600 min-h-[36px]">{plan.tagline}</p>

                    <div className="mt-4 flex items-baseline gap-1">
                      <span className="font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-3xl font-extrabold tabular-nums text-slate-900">
                        ${price}
                      </span>
                      <span className="text-xs font-medium text-slate-500">/ month</span>
                    </div>
                    {billingInterval === 'annual' && (
                      <p className="mt-0.5 text-[11px] font-medium text-emerald-700 tabular-nums">
                        Billed ${plan.annualBilledUsd}/yr
                      </p>
                    )}

                    <div className="mt-4 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700 space-y-0.5 tabular-nums">
                      <div className="font-semibold text-slate-900">
                        {plan.monthlyScanCap.toLocaleString('en-US')} AI scans / mo
                      </div>
                      <div>
                        {plan.activeCardsCap
                          ? `Up to ${plan.activeCardsCap.toLocaleString('en-US')} cards`
                          : 'Unlimited active cards'}{' '}
                        · {plan.channelsLabel}
                      </div>
                    </div>

                    <ul className="mt-5 flex-1 space-y-2.5 text-xs text-slate-700">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                      {plan.comingSoonFeatures?.map((feat) => (
                        <li key={feat} className="flex items-start gap-2 text-slate-500">
                          <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400 mt-0.5" />
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span>{feat}</span>
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              Coming Soon
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>

                    <button
                      type="button"
                      onClick={() => onGetStarted(plan.legacyTier)}
                      className={`mt-6 inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold motion-safe:transition-colors ${
                        isPopular
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'border border-slate-200 bg-white text-slate-800 hover:border-emerald-300 hover:bg-emerald-50/40'
                      }`}
                    >
                      <span>Start Free Trial</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            <p className="mt-6 text-center text-xs text-slate-500">
              Need extra AI scans? Top up anytime with{' '}
              {SCAN_PACK_ADDONS.map((p, idx) => (
                <span key={p.id}>
                  {idx > 0 ? ' or ' : ''}
                  <span className="font-semibold text-slate-700">
                    {p.bonusScans.toLocaleString('en-US')} scans (${p.priceUsd})
                  </span>
                </span>
              ))}
              . Extra team seats are ${EXTRA_SEAT_MONTHLY_PRICE_USD}/mo.
            </p>
          </div>
        </section>

        {/* 9. Focused FAQ Accordion */}
        <section className="bg-slate-50/70 py-16 sm:py-20 border-y border-slate-200/70">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <div className="text-center">
              <h2 className="font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Frequently Asked Questions
              </h2>
              <p className="mt-2 text-sm text-slate-600">
                Everything sellers ask before moving off spreadsheets.
              </p>
            </div>

            <div className="mt-8 divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaqIdx === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-slate-900 hover:bg-slate-50/70 motion-safe:transition-colors"
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-slate-500 motion-safe:transition-transform motion-safe:duration-200 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-sm text-slate-600 leading-[1.6] max-w-[65ch]">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 10. Book A Demo Section */}
        <section id="book-demo" className="py-16 sm:py-20 scroll-mt-16">
          <div className="px-4 sm:px-6">
            <RevealOnScroll>
              <BookDemoSection />
            </RevealOnScroll>
          </div>
        </section>

        {/* 11. Final Conversion Banner */}
        <section className="pb-16 sm:pb-20">
          <div className="mx-auto max-w-5xl px-4 sm:px-6">
            <RevealOnScroll>
              <div className="rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-emerald-50/60 px-6 py-12 sm:px-12 text-center shadow-xs">
                <h2 className="mx-auto max-w-2xl font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-2xl sm:text-4xl font-extrabold tracking-tight text-slate-900 leading-[1.15]">
                  Ready to scan, price, and list without spreadsheets?
                </h2>
                <p className="mx-auto mt-3 max-w-[55ch] text-sm sm:text-base text-slate-600 leading-[1.6]">
                  Create your shop workspace in 30 seconds and get 50 free starter AI scans across all 16+ games.
                </p>
                <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => onGetStarted()}
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 motion-safe:transition-colors"
                  >
                    <span>Start Free</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollToSection('book-demo')}
                    className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-50 motion-safe:transition-colors"
                  >
                    <span>Book a Demo</span>
                  </button>
                </div>
              </div>
            </RevealOnScroll>
          </div>
        </section>
      </main>

      {/* Clean Footer */}
      <footer className="border-t border-slate-200 bg-white py-8">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-center justify-between gap-4 px-4 sm:px-6 text-xs text-slate-500">
          <div className="flex items-center gap-2 text-slate-700 font-semibold">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-600 text-white">
              <Layers className="h-3.5 w-3.5" />
            </span>
            <span>DeckLedger</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => setLegalModal('privacy')}
              className="hover:text-slate-900"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => setLegalModal('terms')}
              className="hover:text-slate-900"
            >
              Terms
            </button>
            <button
              type="button"
              onClick={() => setLegalModal('support')}
              className="hover:text-slate-900"
            >
              Support
            </button>
            <button
              type="button"
              onClick={onSignIn}
              className="font-semibold text-slate-700 hover:text-emerald-700"
            >
              Sign In
            </button>
          </div>
        </div>
      </footer>

      {/* Screenshot Lightbox Modal */}
      {lightboxMedia && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${lightboxMedia.label} screenshot preview`}
          onClick={() => setLightboxMedia(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-7xl space-y-3"
          >
            <div className="flex items-center justify-between text-white">
              <span className="text-sm font-semibold">{lightboxMedia.label}</span>
              <button
                type="button"
                onClick={() => setLightboxMedia(null)}
                aria-label="Close screenshot lightbox"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ScreenshotFrame
              src={lightboxMedia.src}
              alt={lightboxMedia.alt}
              caption={lightboxMedia.caption}
            />
          </div>
        </div>
      )}

      {/* Minimal Legal / Support Modal */}
      {legalModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={legalModal}
          onClick={() => setLegalModal(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 capitalize">{legalModal}</h3>
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                aria-label="Close dialog"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-sm text-slate-600 leading-[1.6]">
              {legalModal === 'privacy' &&
                'DeckLedger stores only your organization inventory, pricing rules, and encrypted marketplace OAuth tokens—isolated per workspace via Row Level Security.'}
              {legalModal === 'terms' &&
                'Subscriptions include a 7-day free trial and can be canceled anytime from Settings → Billing.'}
              {legalModal === 'support' &&
                'Need help migrating inventory or connecting a storefront? Reach us at support@deckledger.com.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
