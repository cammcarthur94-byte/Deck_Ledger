import {
  ArrowRight,
  Check,
  ChevronDown,
  Layers,
  Menu,
  Play,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import {FEATURES} from '@/src/config/features';
import {AppMediaFrame} from '@/src/components/landing/AppMediaFrame';
import {
  BuylistDeskPreview,
  HeroDashboardPreview,
  LocationsPullsheetPreview,
  MarketplacesSyncPreview,
  ScanningSiftPreview,
} from '@/src/components/landing/LiveAppPreviews';
import {RevealOnScroll} from '@/src/components/landing/RevealOnScroll';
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

const SUPPORTED_GAMES = [
  'Magic: The Gathering',
  'Pokémon',
  'Pokémon Japan',
  'Yu-Gi-Oh!',
  'One Piece',
  'Disney Lorcana',
  'Flesh and Blood',
  'Digimon',
  'Star Wars: Unlimited',
  'Dragon Ball Super',
  'Union Arena',
  'Gundam',
  'Riftbound',
  'Naruto',
];

const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    title: 'Scan & Sift',
    description:
      'Snap stacks with your webcam or paired phone QR camera. Auto-sort hits and bulk into Scan & Sift bins.',
  },
  {
    step: '02',
    title: 'Price & Store',
    description:
      'Pull daily market prices across 358,000+ catalog records and assign exact box, binder, or cabinet slots.',
  },
  {
    step: '03',
    title: 'Sync & Sell',
    description:
      'Publish to eBay, Shopify, Square, and Wix with automated repricing, pull sheets, and oversell protection.',
  },
];

const PERSONA_CARDS = [
  {
    title: 'Solo Sellers',
    subtitle: 'Turn binders and collection lots into listed inventory in minutes.',
    bullets: [
      'Batch scan singles and multi-copy stacks fast',
      'Track exact purchase cost and net margin per card',
      'Export or sync listings without double-selling',
    ],
  },
  {
    title: 'Local Game Stores',
    subtitle: 'Run your shelf slots, pull sheets, and online store from one desk.',
    bullets: [
      ...(FEATURES.buylistEnabled
        ? ['Quote Cash, Store Credit, or Split payouts in seconds']
        : ['Organize binders, cabinets, and numbered shelf slots']),
      'Print 4x6 / Letter pull sheets sorted by walking order',
      'Keep in-store Square POS and online channels in sync',
    ],
  },
  {
    title: 'High-Volume Vendors',
    subtitle: 'Move thousands of cards across shows and marketplaces without chaos.',
    bullets: [
      'Rule-based Scan & Sift bins sort value tiers automatically',
      'Multi-seat team permissions with full activity logs',
      'Daily USD/CAD repricing rules protect your profit floor',
    ],
  },
];

const FAQ_ITEMS = [
  {
    q: 'Which trading card games are supported?',
    a: 'DeckLedger syncs daily catalog and pricing data across 14 TCGs: Magic: The Gathering, Pokémon, Pokémon Japan, Yu-Gi-Oh!, One Piece, Disney Lorcana, Flesh and Blood, Digimon, Star Wars: Unlimited, Dragon Ball Super, Union Arena, Gundam, Riftbound, and Naruto.',
  },
  {
    q: 'How accurate is AI card scanning for foils and multi-copy stacks?',
    a: 'Our progressive recognition pipeline verifies set symbols, collector numbers, language, and foil finishes against 358,000+ catalog records. You can batch scan multiple copies at once and confirm or adjust any printing before committing to stock.',
  },
  {
    q: 'How often are card prices updated?',
    a: 'Catalog prices sync daily from live market feeds with full USD and CAD currency handling. Repricing rules let you set floor prices, fee buffers, and channel-specific markups.',
  },
  {
    q: 'Can I scan cards with my phone?',
    a: 'Yes. QR mobile scanning is included on every DeckLedger plan—pair any phone in seconds to stream live captures straight into your desktop scanning queue with no extra app install required.',
  },
  {
    q: 'Can I cancel or change my plan anytime?',
    a: 'Yes. All plans are month-to-month or annual with no long-term contracts. You can upgrade, downgrade, add rollover Scan Packs, or cancel directly from your billing portal anytime.',
  },
];

export function LandingPage({
  runtimeMode,
  onSignIn,
  onGetStarted,
  onEnterDemo,
}: LandingPageProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>('monthly');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [demoModalOpen, setDemoModalOpen] = useState(false);
  const [demoVideoFailed, setDemoVideoFailed] = useState(false);
  const [infoModal, setInfoModal] = useState<'terms' | 'privacy' | 'support' | null>(null);

  useEffect(() => {
    if (!demoModalOpen && !infoModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDemoModalOpen(false);
        setInfoModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [demoModalOpen, infoModal]);

  return (
    <div className="min-h-screen bg-white text-slate-900">
      {/* 1. Sticky Minimal Header */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 h-16">
          <a href="#" className="flex items-center gap-2.5 shrink-0">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
              <Layers className="h-5 w-5" />
            </span>
            <span className="text-base font-bold tracking-tight text-slate-900">
              DeckLedger
            </span>
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
          >
            <a href="#features" className="hover:text-slate-900 motion-safe:transition-colors">
              Features
            </a>
            <a href="#how-it-works" className="hover:text-slate-900 motion-safe:transition-colors">
              How It Works
            </a>
            <a href="#pricing" className="hover:text-slate-900 motion-safe:transition-colors">
              Pricing
            </a>
            <a href="#faq" className="hover:text-slate-900 motion-safe:transition-colors">
              FAQ
            </a>
          </nav>

          <div className="hidden md:flex items-center gap-3">
            {runtimeMode === 'demo' && onEnterDemo ? (
              <button
                type="button"
                onClick={onEnterDemo}
                className="rounded-xl px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 motion-safe:transition-colors"
              >
                Open Live Demo
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="rounded-xl px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 motion-safe:transition-colors"
              >
                Sign In
              </button>
            )}
            <button
              type="button"
              onClick={() => onGetStarted('pro')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 motion-safe:transition-all motion-safe:hover:scale-[1.02]"
            >
              <span>Start Now</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMobileNavOpen((prev) => !prev)}
            aria-label={mobileNavOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileNavOpen}
            className="inline-flex md:hidden h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            {mobileNavOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-3">
            <div className="flex flex-col space-y-2 text-sm font-medium text-slate-700">
              <a
                href="#features"
                onClick={() => setMobileNavOpen(false)}
                className="rounded-lg px-3 py-2 hover:bg-slate-50"
              >
                Features
              </a>
              <a
                href="#how-it-works"
                onClick={() => setMobileNavOpen(false)}
                className="rounded-lg px-3 py-2 hover:bg-slate-50"
              >
                How It Works
              </a>
              <a
                href="#pricing"
                onClick={() => setMobileNavOpen(false)}
                className="rounded-lg px-3 py-2 hover:bg-slate-50"
              >
                Pricing
              </a>
              <a
                href="#faq"
                onClick={() => setMobileNavOpen(false)}
                className="rounded-lg px-3 py-2 hover:bg-slate-50"
              >
                FAQ
              </a>
            </div>
            <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  if (runtimeMode === 'demo' && onEnterDemo) {
                    onEnterDemo();
                  } else {
                    onSignIn();
                  }
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800"
              >
                {runtimeMode === 'demo' ? 'Open Live Demo' : 'Sign In'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  onGetStarted('pro');
                }}
                className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                Start Now
              </button>
            </div>
          </div>
        )}
      </header>

      <main>
        {/* 2. Hero Section */}
        <section className="relative overflow-hidden bg-gradient-to-b from-slate-50/90 via-white to-white pt-12 pb-16 sm:pt-16 sm:pb-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50/80 px-3.5 py-1 text-xs font-semibold text-emerald-800">
                <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                <span>14 TCGs Supported · 358,000+ Live Catalog Prices</span>
              </div>

              <h1 className="mt-5 text-3xl sm:text-5xl lg:text-[52px] font-bold tracking-tight text-slate-900 leading-[1.12]">
                Scan, price, and list your card inventory in seconds.
              </h1>

              <p className="mt-5 text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl mx-auto">
                {FEATURES.buylistEnabled
                  ? 'Built for collectors, solo sellers, and local game stores to scan stacks, manage walk-in buylists, track shelf slots, and sync stock across every sales channel.'
                  : 'Built for collectors, solo sellers, and local game stores to scan stacks, track shelf slots, and sync stock across every sales channel.'}
              </p>

              <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
                <button
                  type="button"
                  onClick={() => onGetStarted('pro')}
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 hover:shadow-md motion-safe:transition-all motion-safe:hover:scale-[1.02]"
                >
                  <span>Get Started</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDemoModalOpen(true)}
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-800 shadow-xs hover:bg-slate-50 motion-safe:transition-colors"
                >
                  <Play className="h-4 w-4 text-emerald-600 fill-emerald-600" />
                  <span>Watch 60s Demo</span>
                </button>
              </div>
            </div>

            {/* Hero Real App Frame */}
            <div className="mt-12 mx-auto max-w-5xl">
              <AppMediaFrame
                title="DeckLedger Scanning & Inventory Workspace"
                urlPath="/scanning"
                videoSrc="/landing/hero-demo.mp4"
                posterSrc="/landing/hero-dashboard.png"
                imageSrc="/landing/hero-dashboard.png"
                alt="DeckLedger scanning and inventory dashboard showing recognized cards, prices, and shelf bins"
                priority
                fallbackPreview={<HeroDashboardPreview />}
              />
            </div>
          </div>
        </section>

        {/* 3. Supported Games Strip */}
        <section
          aria-label="Supported Trading Card Games"
          className="border-y border-slate-200/80 bg-slate-50/70 py-7"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <p className="text-center text-xs font-semibold uppercase tracking-wider text-slate-500">
              Daily catalog &amp; price sync across 14 trading card games
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {SUPPORTED_GAMES.map((game) => (
                <span
                  key={game}
                  className="rounded-full border border-slate-200/90 bg-white px-3 py-1 text-xs font-medium text-slate-700"
                >
                  {game}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* 4. 3-Step "How It Works" Band */}
        <section id="how-it-works" className="py-16 sm:py-20 bg-white">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <RevealOnScroll className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                How It Works
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                From raw stack to listed inventory in three steps
              </h2>
            </RevealOnScroll>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6 relative">
              {HOW_IT_WORKS_STEPS.map((item, idx) => (
                <RevealOnScroll
                  key={item.step}
                  delayMs={idx * 90}
                  className="relative rounded-2xl border border-slate-200/90 bg-slate-50/60 p-6 motion-safe:transition-all hover:-translate-y-0.5 hover:bg-white hover:shadow-md"
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-xs font-bold text-white tabular-nums">
                      {item.step}
                    </span>
                    {idx < HOW_IT_WORKS_STEPS.length - 1 && (
                      <ArrowRight
                        aria-hidden="true"
                        className="hidden md:block h-4 w-4 text-slate-300"
                      />
                    )}
                  </div>
                  <h3 className="mt-4 text-lg font-bold text-slate-900">{item.title}</h3>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed">{item.description}</p>
                </RevealOnScroll>
              ))}
            </div>
          </div>
        </section>

        {/* 5. Alternating Feature Deep-Dives */}
        <section id="features" className="py-16 sm:py-24 bg-slate-50/60 border-y border-slate-200/80">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-20 sm:space-y-24">
            {/* Row A: AI Card Scanning & Batch Sifting */}
            <RevealOnScroll className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
              <div className="lg:col-span-5 space-y-4">
                <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
                  AI Card Scanning &amp; Batch Sifting
                </span>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  Recognize stacks in seconds and sort straight into bins
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  Scan single cards or multi-copy stacks with progressive recognition. Scan &amp;
                  Sift rules route high-value hits, mid-tier staples, and bulk into their exact
                  destinations automatically.
                </p>
                <ul className="space-y-2.5 text-sm text-slate-700">
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>Multi-copy batch support with set, number, and foil verification</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>Rule-based Scan &amp; Sift bins for instant price-tier sorting</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>Pair your phone via QR code for hands-free live capture</span>
                  </li>
                </ul>
              </div>
              <div className="lg:col-span-7">
                <AppMediaFrame
                  title="AI Card Scanning & Scan & Sift"
                  urlPath="/scanning"
                  imageSrc="/landing/scanning-sift.png"
                  alt="DeckLedger batch scanning and Scan & Sift bin assignment"
                  fallbackPreview={<ScanningSiftPreview />}
                />
              </div>
            </RevealOnScroll>

            {/* Row B: Walk-In Buylist & Trade-In Desk */}
            {FEATURES.buylistEnabled && (
              <RevealOnScroll className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
                <div className="lg:col-span-7 order-2 lg:order-1">
                  <AppMediaFrame
                    title="Walk-In Buylist & Trade-In Desk"
                    urlPath="/buylist"
                    imageSrc="/landing/buylist-desk.png"
                    alt="DeckLedger walk-in buylist desk showing split cash and store credit quote"
                    fallbackPreview={<BuylistDeskPreview />}
                  />
                </div>
                <div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
                  <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
                    Walk-In Buylist &amp; Trade-In Desk
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                    Quote cash, store credit, or split payouts on the spot
                  </h2>
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                    Handle counter trade-ins without spreadsheets. Toggle between Cash, Store Credit,
                    and Split quotes, print customer receipts, and commit everything to live stock in
                    one click.
                  </p>
                  <ul className="space-y-2.5 text-sm text-slate-700">
                    <li className="flex items-start gap-2.5">
                      <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                      <span>Instant Cash, Store Credit, and custom Split payout modes</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                      <span>Printable customer receipts with itemized trade breakdown</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                      <span>One-click Approve &amp; Add to Stock with cost basis recorded</span>
                    </li>
                  </ul>
                </div>
              </RevealOnScroll>
            )}

            {/* Row C: Smart Locations & Pull Sheets */}
            <RevealOnScroll className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
              <div className="lg:col-span-5 space-y-4">
                <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
                  Smart Locations &amp; Pull Sheets
                </span>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  Know the exact binder, box, or cabinet slot for every card
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  Stop digging through longboxes when orders come in. Assign smart storage slots
                  once and print pull sheets sorted in walking order for rapid fulfillment.
                </p>
                <ul className="space-y-2.5 text-sm text-slate-700">
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>Auto-allocate boxes, binders, drawers, and numbered slots</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>Multi-size printable pull sheets (4x6 thermal and US Letter)</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>Track aging stock and transfer slots across counters cleanly</span>
                  </li>
                </ul>
              </div>
              <div className="lg:col-span-7">
                <AppMediaFrame
                  title="Smart Locations & Pull Sheets"
                  urlPath="/locations"
                  imageSrc="/landing/locations-pullsheet.png"
                  alt="DeckLedger smart storage locations and printable order pull sheet"
                  fallbackPreview={<LocationsPullsheetPreview />}
                />
              </div>
            </RevealOnScroll>

            {/* Row D: Multi-Marketplace Sync & Repricing */}
            <RevealOnScroll className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
              <div className="lg:col-span-7 order-2 lg:order-1">
                <AppMediaFrame
                  title="Multi-Marketplace Sync & Repricing"
                  urlPath="/marketplaces"
                  imageSrc="/landing/marketplaces-sync.png"
                  alt="DeckLedger multi-channel marketplace sync and automated repricing"
                  fallbackPreview={<MarketplacesSyncPreview />}
                />
              </div>
              <div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
                <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
                  Multi-Marketplace Sync &amp; Repricing
                </span>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  List everywhere with daily repricing and oversell protection
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  Sync quantities across eBay, Shopify, Square, and Wix from one source of truth.
                  Daily catalog updates, USD/CAD currency conversion, and fee-aware repricing keep
                  every listing profitable.
                </p>
                <ul className="space-y-2.5 text-sm text-slate-700">
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>Daily market sync across 358,000+ records with USD/CAD support</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>Channel fee and profit-floor repricing rules</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                    <span>Automatic cross-channel quantity decrement prevents overselling</span>
                  </li>
                </ul>
              </div>
            </RevealOnScroll>
          </div>
        </section>

        {/* 6. Who It's Built For (3 Rounded Cards) */}
        <section className="py-16 sm:py-20 bg-white">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <RevealOnScroll className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                Who It&apos;s Built For
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Designed for every stage of card selling
              </h2>
            </RevealOnScroll>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6">
              {PERSONA_CARDS.map((card, idx) => (
                <RevealOnScroll
                  key={card.title}
                  delayMs={idx * 90}
                  className="rounded-2xl border border-slate-200/90 bg-slate-50/50 p-6 motion-safe:transition-all hover:-translate-y-0.5 hover:bg-white hover:shadow-md"
                >
                  <h3 className="text-lg font-bold text-slate-900">{card.title}</h3>
                  <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{card.subtitle}</p>
                  <ul className="mt-5 space-y-2.5 text-sm text-slate-700">
                    {card.bullets.map((bullet) => (
                      <li key={bullet} className="flex items-start gap-2.5">
                        <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                </RevealOnScroll>
              ))}
            </div>
          </div>
        </section>

        {/* 7. Transparent Pricing Section (Paid-Only, No Free Tier) */}
        <section id="pricing" className="py-16 sm:py-24 bg-slate-50/70 border-y border-slate-200/80">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <RevealOnScroll className="mx-auto max-w-3xl text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                Pricing
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Simple, transparent pricing across 4 clear plans
              </h2>
              <p className="mt-3 text-sm sm:text-base text-slate-600">
                Paid-only plans with a 7-day / 50-scan trial to start. No long-term contracts—upgrade, add scan packs, or cancel anytime.
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {[
                  'All games included on every plan',
                  'Generous monthly AI scans',
                  'CSV Hub & Scan & Sift included',
                ].map((pill) => (
                  <span
                    key={pill}
                    className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/80 px-3 py-1 text-xs font-semibold text-emerald-800"
                  >
                    <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    <span>{pill}</span>
                  </span>
                ))}
              </div>

              {/* Monthly / Annual Toggle */}
              <div className="mt-6 inline-flex items-center rounded-full border border-slate-200 bg-white p-1 shadow-xs">
                <button
                  type="button"
                  onClick={() => setBillingInterval('monthly')}
                  className={`min-h-[38px] rounded-full px-4 py-1.5 text-xs font-semibold motion-safe:transition-colors ${
                    billingInterval === 'monthly'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setBillingInterval('annual')}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold motion-safe:transition-colors ${
                    billingInterval === 'annual'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>Annual</span>
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                    Save ~20%
                  </span>
                </button>
              </div>
            </RevealOnScroll>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch">
              {PAID_SUBSCRIPTION_PLANS.map((plan, idx) => {
                const displayPrice =
                  billingInterval === 'annual'
                    ? plan.annualMonthlyPriceUsd
                    : plan.monthlyPriceUsd;
                const isPopular = Boolean(plan.popular);

                return (
                  <RevealOnScroll
                    key={plan.id}
                    delayMs={idx * 70}
                    className={`flex flex-col justify-between rounded-2xl border bg-white p-6 motion-safe:transition-all hover:-translate-y-0.5 ${
                      isPopular
                        ? 'border-emerald-600 ring-2 ring-emerald-600/15 shadow-lg'
                        : 'border-slate-200/90 shadow-xs hover:shadow-md'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-lg font-bold text-slate-900">{plan.name}</h3>
                        {isPopular && (
                          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                            Most Popular
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 text-sm text-slate-600">{plan.tagline}</p>

                      <div className="mt-5 flex items-baseline gap-1.5">
                        <span className="text-4xl font-bold tracking-tight text-slate-900 tabular-nums">
                          ${displayPrice}
                        </span>
                        <span className="text-sm text-slate-500">/ month</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 tabular-nums">
                        {billingInterval === 'annual'
                          ? `Billed $${plan.annualBilledUsd.toLocaleString()}/year`
                          : 'Billed monthly · USD'}
                      </p>

                      <div className="mt-5 rounded-xl bg-slate-50 border border-slate-200/70 px-3.5 py-2.5 text-xs font-semibold text-slate-800 tabular-nums space-y-1">
                        <div>
                          {plan.monthlyScanCap.toLocaleString()} AI scans / mo · {plan.seats}{' '}
                          {plan.seats === 1 ? 'seat' : 'seats'}
                        </div>
                        <div className="text-slate-600 font-medium">
                          {plan.activeCardsCap === null
                            ? 'Unlimited inventory'
                            : `Up to ${plan.activeCardsCap.toLocaleString()} items`}{' '}
                          · All games · {plan.channelsLabel}
                        </div>
                      </div>

                      <ul className="mt-5 space-y-2.5 text-sm text-slate-700">
                        {plan.features.map((feat) => (
                          <li key={feat} className="flex items-start gap-2.5">
                            <Check className="h-4 w-4 text-emerald-600 mt-0.5 shrink-0" />
                            <span>{feat}</span>
                          </li>
                        ))}
                        {plan.comingSoonFeatures?.map((feat) => (
                          <li key={feat} className="flex items-center justify-between gap-2 text-xs text-slate-500">
                            <span className="flex items-center gap-2">
                              <Sparkles className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                              <span>{feat}</span>
                            </span>
                            <span className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600 whitespace-nowrap">
                              Coming Soon
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      onClick={() => onGetStarted(plan.legacyTier)}
                      className={`mt-7 w-full min-h-[44px] rounded-xl px-4 py-2.5 text-sm font-semibold motion-safe:transition-all ${
                        isPopular
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs motion-safe:hover:scale-[1.01]'
                          : 'border border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
                      }`}
                    >
                      Start with {plan.name}
                    </button>
                  </RevealOnScroll>
                );
              })}
            </div>

            <p className="mt-5 rounded-xl border border-slate-200/80 bg-white px-4 py-2.5 text-center text-xs text-slate-600 tabular-nums">
              <strong className="font-semibold text-slate-800">
                CSV exports &amp; templates for every marketplace are included on all plans
              </strong>
              , while live automated sync &amp; oversell protection follow the{' '}
              <span className="font-semibold text-slate-800">2 / 4 / All / All + priority</span>{' '}
              limits.
            </p>

            {/* Add-Ons & Enterprise Row */}
            <div className="mt-8 rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4 text-xs text-slate-600">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span>
                    <strong className="font-semibold text-slate-900">7-Day Trial (50 scans)</strong>{' '}
                    included on signup. Need extra team seats?{' '}
                    <span className="font-semibold text-slate-900 tabular-nums">
                      +${EXTRA_SEAT_MONTHLY_PRICE_USD}/mo
                    </span>
                    .
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 tabular-nums">
                  {SCAN_PACK_ADDONS.map((pack) => (
                    <span
                      key={pack.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700"
                    >
                      {pack.name}: ${pack.priceUsd} (+{pack.bonusScans.toLocaleString()} rollover scans)
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3.5">
                <span className="text-slate-700">
                  <strong className="font-semibold text-slate-900">
                    Need multi-branch or custom migration?
                  </strong>{' '}
                  Our onboarding team can import existing catalogs and configure multi-location workflows.
                </span>
                <a
                  href="mailto:sales@deckledger.com?subject=DeckLedger%20Custom%20Migration%20Inquiry"
                  className="inline-flex min-h-[36px] items-center justify-center rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-50"
                >
                  Contact Sales
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* 8. Concise FAQ Accordion */}
        <section id="faq" className="py-16 sm:py-20 bg-white">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <RevealOnScroll className="text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                FAQ
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                Common questions
              </h2>
            </RevealOnScroll>

            <div className="mt-10 divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaqIdx === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-slate-900 hover:bg-slate-50/80 motion-safe:transition-colors"
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={`h-4 w-4 text-slate-500 shrink-0 motion-safe:transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-sm text-slate-600 leading-relaxed">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 9. Final High-Contrast CTA Banner */}
        <section className="bg-slate-900 py-14 sm:py-16 text-white">
          <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 text-center">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Ready to scan, price, and list your cards faster?
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-300 max-w-xl mx-auto">
              {FEATURES.buylistEnabled
                ? 'Start your workspace in under two minutes and keep every binder, buylist, and sales channel in sync.'
                : 'Start your workspace in under two minutes and keep every binder, shelf slot, and sales channel in sync.'}
            </p>
            <div className="mt-7 flex justify-center">
              <button
                type="button"
                onClick={() => onGetStarted('pro')}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-500 motion-safe:transition-all motion-safe:hover:scale-[1.02]"
              >
                <span>Start Now</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Clean Footer */}
      <footer className="border-t border-slate-200 bg-white py-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-600 text-white">
              <Layers className="h-3.5 w-3.5" />
            </span>
            <span className="font-semibold text-slate-800">DeckLedger</span>
            <span>© {new Date().getFullYear()}</span>
          </div>

          <div className="flex flex-wrap items-center gap-5 font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setInfoModal('terms')}
              className="hover:text-slate-900"
            >
              Terms
            </button>
            <button
              type="button"
              onClick={() => setInfoModal('privacy')}
              className="hover:text-slate-900"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => setInfoModal('support')}
              className="hover:text-slate-900"
            >
              Support
            </button>
            <button
              type="button"
              onClick={runtimeMode === 'demo' && onEnterDemo ? onEnterDemo : onSignIn}
              className="text-emerald-700 font-semibold hover:text-emerald-800"
            >
              {runtimeMode === 'demo' ? 'Open Demo' : 'Sign In'}
            </button>
          </div>
        </div>
      </footer>

      {/* Watch 60s Demo Modal */}
      {demoModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="DeckLedger 60-second product walkthrough"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 sm:p-6 backdrop-blur-xs"
          onClick={() => setDemoModalOpen(false)}
        >
          <div
            className="w-full max-w-4xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900">DeckLedger 60s Walkthrough</h3>
                <p className="text-xs text-slate-500">
                  {FEATURES.buylistEnabled
                    ? 'Real scanning, buylist, and multi-channel sync flow'
                    : 'Real scanning, shelf slots, and multi-channel sync flow'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDemoModalOpen(false)}
                aria-label="Close demo"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="bg-slate-50">
              {!demoVideoFailed ? (
                <video
                  controls
                  autoPlay
                  muted
                  playsInline
                  poster="/landing/hero-dashboard.webp"
                  onError={() => setDemoVideoFailed(true)}
                  className="w-full max-h-[72vh] bg-slate-950"
                >
                  <source src="/landing/hero-demo.mp4" type="video/mp4" />
                </video>
              ) : (
                <div className="p-4 sm:p-6 space-y-4">
                  <HeroDashboardPreview />
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
                    <span>
                      Drop <code className="font-mono text-slate-900">public/landing/hero-demo.mp4</code>{' '}
                      to play your live 60s recording here.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDemoModalOpen(false);
                        onGetStarted('pro');
                      }}
                      className="rounded-lg bg-emerald-600 px-3.5 py-2 font-semibold text-white hover:bg-emerald-700"
                    >
                      Get Started
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Terms / Privacy / Support Modal */}
      {infoModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            infoModal === 'terms'
              ? 'Terms of Service'
              : infoModal === 'privacy'
                ? 'Privacy Policy'
                : 'DeckLedger Support'
          }
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setInfoModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {infoModal === 'terms'
                  ? 'Terms of Service'
                  : infoModal === 'privacy'
                    ? 'Privacy Policy'
                    : 'Support'}
              </h3>
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                aria-label="Close modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              {infoModal === 'terms' &&
                'DeckLedger subscriptions are billed monthly or annually via Stripe with no long-term lock-in. You retain full ownership of your inventory, listing, and order records, and may export or cancel anytime.'}
              {infoModal === 'privacy' &&
                'DeckLedger encrypts marketplace credentials at rest, isolates workspace data per organization, and never sells your inventory, pricing, or customer records to third parties.'}
              {infoModal === 'support' &&
                'Need help setting up scanning, marketplace connections, or migrating inventory CSVs? Email support@deckledger.com or sign in and open Settings → Help & Support.'}
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
