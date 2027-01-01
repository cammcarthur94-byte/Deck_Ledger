// @vitest-environment jsdom
import {act, createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {LotBuilderModal} from '@/src/components/lots/LotBuilderModal';
import inventoryLotsHandler from '../../server-api/inventory/lots';
import inventoryLotBreakUpHandler from '../../server-api/inventory/lot-break-up';
import {
  calculateLotPricing,
  generateBalancedLots,
  type LotPoolItem,
} from '@/src/lib/lots/lotGenerator';
import {
  buildLotDescriptionHtml,
  buildLotTitle,
} from '@/src/lib/lots/lotListingFormatter';
import {generateLotCollageBlob} from '@/src/lib/lots/lotCollage';
import {EbayAdapter, ShopifyAdapter} from '@/src/lib/marketplaces/adapters';
import {buildPickListRows} from '@/src/lib/orders/pickList';
import type {
  InventoryItem,
  InventoryLotItem,
  Order,
  OrderItem,
  StorageLocation,
  TenantWorkspace,
} from '@/src/types/domain';

const lotApiState = vi.hoisted(() => ({supabase: null as unknown}));
const collageProxyState = vi.hoisted(() => ({
  outcomes: new Map<string, 'ok' | 'error'>(),
  requested: [] as string[],
}));
vi.mock('@/src/lib/marketplaces/serverClient', () => ({
  getServiceSupabase: () => lotApiState.supabase,
  resolveAuthenticatedOrg: async () => ({ok: true, orgId: 'org-1'}),
}));
vi.mock('@/src/lib/observability/reportError', () => ({reportError: () => {}}));
vi.mock('@/src/lib/supabaseClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/src/lib/supabaseClient')>();
  return {
    ...actual,
    fetchWithAuth: vi.fn(async (input: RequestInfo | URL) => {
      const href =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      collageProxyState.requested.push(href);
      const match = href.match(/[?&]url=([^&]+)/);
      const original = match ? decodeURIComponent(match[1]) : '';
      const outcome = collageProxyState.outcomes.get(original);
      if (outcome === 'ok') {
        return {
          ok: true,
          status: 200,
          body: null,
          blob: async () => new Blob(['proxy-image'], {type: 'image/jpeg'}),
        } as unknown as Response;
      }
      return {
        ok: false,
        status: 404,
        body: null,
        blob: async () => new Blob([]),
      } as unknown as Response;
    }),
  };
});

function poolItem(overrides: Partial<LotPoolItem> & {id: string}): LotPoolItem {
  return {
    title: `Card ${overrides.id}`,
    cardName: `Card ${overrides.id}`,
    game: 'Pokemon',
    category: 'Pokemon',
    setName: 'Surging Sparks',
    condition: 'NM',
    finish: 'holo',
    locationId: 'loc-1',
    marketPrice: 1,
    costBasis: 0.5,
    quantity: 1,
    status: 'in_stock',
    itemType: 'single',
    ...overrides,
  };
}

describe('lot generator and pricing', () => {
  it('balances value across 4 lots with snake-draft round-robin', () => {
    const pool = Array.from({length: 12}, (_, index) =>
      poolItem({id: `c${index + 1}`, marketPrice: 12 - index, costBasis: 1}),
    );
    const result = generateBalancedLots(pool, {
      cardsPerLot: 3,
      maxLots: 4,
      balanceValue: true,
      noDuplicatesPerLot: true,
    });
    expect(result.lots).toHaveLength(4);
    expect(result.totalCardsUsed).toBe(12);
    expect(result.leftoverCards).toBe(0);
    for (const lot of result.lots) {
      expect(lot.totalCards).toBe(3);
    }
    const totals = result.lots.map((lot) => lot.totalMarketValue);
    expect(totals).toEqual([21, 20, 19, 18]);
    expect(Math.max(...totals) - Math.min(...totals)).toBeLessThanOrEqual(3);
    expect(result.lots[0].components.map((c) => c.unitMarketPrice)).toEqual([12, 5, 4]);
    expect(result.lots[3].components.map((c) => c.unitMarketPrice)).toEqual([9, 8, 1]);
  });

  it('enforces noDuplicatesPerLot and reports leftover card counts', () => {
    const pool = [
      poolItem({id: 'a', quantity: 5, marketPrice: 5}),
      poolItem({id: 'b', quantity: 5, marketPrice: 2}),
    ];
    const result = generateBalancedLots(pool, {
      cardsPerLot: 3,
      maxLots: 3,
      noDuplicatesPerLot: true,
      balanceValue: false,
    });
    expect(result.lots).toHaveLength(3);
    for (const lot of result.lots) {
      expect(lot.components.map((c) => c.inventoryItemId).sort()).toEqual(['a', 'b']);
      expect(lot.components.every((c) => c.quantity === 1)).toBe(true);
    }
    expect(result.totalCardsUsed).toBe(6);
    expect(result.leftoverCards).toBe(4);
  });

  it('leaves extra cards after filling maxLots', () => {
    const pool = Array.from({length: 8}, (_, index) =>
      poolItem({id: `card-${index}`, marketPrice: 3}),
    );
    const result = generateBalancedLots(pool, {
      cardsPerLot: 3,
      maxLots: 2,
      balanceValue: true,
    });
    expect(result.lots).toHaveLength(2);
    expect(result.totalCardsUsed).toBe(6);
    expect(result.leftoverCards).toBe(2);
    expect(result.avgMarketValue).toBe(3);
  });

  it('filters out existing lots, zero stock, and mismatched filters', () => {
    const pool = [
      poolItem({id: 'ok', quantity: 2}),
      poolItem({id: 'empty', quantity: 0}),
      poolItem({id: 'lot', itemType: 'lot', quantity: 1}),
      poolItem({id: 'other-game', game: 'Magic', category: 'Magic'}),
    ];
    const result = generateBalancedLots(pool, {
      game: 'Pokemon',
      cardsPerLot: 2,
      maxLots: 2,
    });
    expect(result.totalCardsUsed).toBe(2);
    expect(result.lots[0].components[0].inventoryItemId).toBe('ok');
    expect(result.lots[0].components[0].quantity).toBe(2);
  });

  it('calculates percent_of_market, per_card, and flat pricing with margin', () => {
    const components = [
      {quantity: 4, marketPrice: 10, costBasis: 3},
      {quantity: 2, marketPrice: 5.25, costBasis: 1.5},
    ];
    const percent = calculateLotPricing(components, 'percent_of_market', 80);
    expect(percent.totalCards).toBe(6);
    expect(percent.totalMarketValue).toBe(50.5);
    expect(percent.totalCostBasis).toBe(15);
    expect(percent.computedPrice).toBe(40.4);
    expect(percent.estimatedMargin).toBe(25.4);

    const perCard = calculateLotPricing(components, 'per_card', 2.5);
    expect(perCard.computedPrice).toBe(15);
    expect(perCard.estimatedMargin).toBe(0);

    const flat = calculateLotPricing(components, 'flat', 60);
    expect(flat.computedPrice).toBe(60);
    expect(flat.estimatedMargin).toBe(45);
  });
});

describe('lot listing formatter', () => {
  it('builds a marketplace title of at most 80 chars without mid-word cuts', () => {
    const components = [
      {
        cardName: 'Pikachu ex Illustration Rare Supercalifragilisticexpialidocious Edition',
        setName: 'Surging Sparks',
        condition: 'NM',
        finish: 'holo',
        quantity: 1,
        marketPrice: 120,
      },
      {
        cardName: 'Charizard ex Special Illustration Rare',
        setName: '151',
        condition: 'LP',
        finish: 'holo',
        quantity: 24,
        marketPrice: 4,
      },
    ];
    const title = buildLotTitle(
      {game: 'Pokemon', setName: 'Surging Sparks', conditionSummary: 'NM/LP', lot_card_count: 25},
      components,
      80,
    );
    expect(title.length).toBeLessThanOrEqual(80);
    expect(title.length).toBeGreaterThan(10);
    expect(title).not.toMatch(/\bSupercalifragilistic\b/);
    expect(title).not.toMatch(/Supercalifragilistic\w*$/i);
    expect(title).not.toMatch(/\s$/);
  });

  it('formats generated titles with natural em-dash and plus separators', () => {
    const title = buildLotTitle(
      {
        game: 'Pokemon',
        setName: 'Surging Sparks',
        conditionSummary: 'NM',
        lot_card_count: 4,
      },
      [
        {
          cardName: 'Woobat',
          setName: 'Surging Sparks',
          condition: 'NM',
          quantity: 1,
          marketPrice: 5,
        },
        {
          cardName: 'Basic Energy',
          setName: 'Surging Sparks',
          condition: 'NM',
          quantity: 3,
          marketPrice: 1,
        },
      ],
      80,
    );
    expect(title).toBe('4x Pokemon Surging Sparks Lot NM — Woobat + 3 More');
    expect(title.length).toBeLessThanOrEqual(80);
  });

  it('does not leave a dangling + or separator when truncating at a boundary', () => {
    const base = '4x Pokemon Surging Sparks Lot NM — Woobat';
    const title = buildLotTitle(
      {
        game: 'Pokemon',
        setName: 'Surging Sparks',
        conditionSummary: 'NM',
        lot_card_count: 4,
      },
      [
        {
          cardName: 'Woobat',
          setName: 'Surging Sparks',
          condition: 'NM',
          quantity: 1,
          marketPrice: 5,
        },
        {
          cardName: 'Basic Energy',
          setName: 'Surging Sparks',
          condition: 'NM',
          quantity: 3,
          marketPrice: 1,
        },
      ],
      base.length + 2,
    );
    expect(title).toBe(base);
    expect(title.length).toBeLessThanOrEqual(base.length + 2);
    expect(title).not.toMatch(/[\s\-—–|/,;:+·]$/);
  });

  it('renders a full manifest for <= 50 unique cards', () => {
    const components = Array.from({length: 8}, (_, index) => ({
      cardName: `Manifest Card ${index + 1}`,
      setName: 'Base Set',
      condition: 'NM',
      quantity: 1,
      marketPrice: 2,
    }));
    const html = buildLotDescriptionHtml(
      {title: '8x Pokemon Lot', game: 'Pokemon', lot_card_count: 8},
      components,
    );
    expect((html.match(/<li>/g) ?? []).length).toBe(8);
    expect(html).toContain('Manifest Card 1');
    expect(html).not.toContain('additional cards');
  });

  it('renders top 15 highlights plus additional count for > 50 unique cards', () => {
    const components = Array.from({length: 60}, (_, index) => ({
      cardName: `Card ${String(index + 1).padStart(2, '0')}`,
      setName: 'Bulk Set',
      condition: 'NM',
      quantity: 1,
      marketPrice: index + 1,
    }));
    const html = buildLotDescriptionHtml(
      {title: '60x Pokemon Lot', game: 'Pokemon', lot_card_count: 60},
      components,
    );
    expect((html.match(/<li>/g) ?? []).length).toBe(15);
    expect(html).toContain('Card 60');
    expect(html).not.toContain('Card 01');
    expect(html).toContain('+ 45 additional cards');
  });
});

function makeLotInventoryItem(
  id: string,
  overrides: Partial<InventoryItem> = {},
): InventoryItem {
  return {
    id,
    org_id: 'org-1',
    sku: `SKU-${id}`,
    category: 'Pokemon',
    title: `Card ${id}`,
    card_name: `Card ${id}`,
    set_name: 'Surging Sparks',
    card_number: '001',
    condition: 'NM',
    finish: 'holo',
    quantity: 2,
    is_bulk: false,
    cost_basis: 1,
    market_price: 5,
    list_price: 6,
    location_id: 'loc-1',
    location_slot: null,
    image_url: null,
    scan_image_url: null,
    catalog_image_url: null,
    watermarked_image_url: null,
    grading_company: null,
    grade_value: null,
    status: 'in_stock',
    notes: '',
    item_type: 'single',
    created_at: '2027-01-01T00:00:00.000Z',
    updated_at: '2027-01-01T00:00:00.000Z',
    deleted_at: null,
    ...overrides,
  } as InventoryItem;
}

describe('LotBuilderModal 3-step wizard', () => {
  function findButton(label: string): HTMLButtonElement | undefined {
    return Array.from(document.body.querySelectorAll('button')).find((button) =>
      button.textContent?.replace(/\s+/g, ' ').trim().includes(label),
    );
  }

  it('progresses from Build Lot to Pricing & Photo to Review & Save', async () => {
    const workspace = {
      organization: {
        id: 'org-1',
        name: 'Test Org',
        base_currency: 'CAD',
        currency: 'CAD',
        settings: {},
      },
      inventoryItems: [
        makeLotInventoryItem('a', {
          card_name: 'Woobat',
          title: 'Woobat',
          catalog_image_url: 'https://cdn.example.com/woobat.webp',
        }),
        makeLotInventoryItem('b', {card_name: 'Energy', title: 'Energy'}),
      ],
      storageLocations: [
        {id: 'loc-1', org_id: 'org-1', name: 'Bin A'},
      ],
      marketplaceListings: [],
    } as unknown as TenantWorkspace;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(LotBuilderModal, {
          open: true,
          workspace,
          initialSelectedIds: ['a', 'b'],
          onClose: () => {},
          onSave: async () => {},
        }),
      );
    });

    const stepText = document.body.textContent ?? '';
    expect(stepText).toContain('Selected cards (2)');
    const stepsNav = document.body.querySelector('nav[aria-label="Lot builder steps"]');
    const stepsText = stepsNav?.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(stepsText).toContain('Build Lot');
    expect(stepsText).toContain('Pricing & Photo');
    expect(stepsText).toContain('Review & Save');
    expect(stepsText).not.toMatch(/1\.\s*Build Lot/);
    expect(stepsText).not.toMatch(/2\.\s*Pricing & Photo/);
    expect(stepsText).not.toMatch(/3\.\s*Review & Save/);
    expect(document.body.querySelectorAll('img').length).toBeGreaterThan(0);
    expect(
      document.body.querySelector('[data-testid="card-thumbnail-placeholder"]'),
    ).not.toBeNull();

    const nextPricing = findButton('Next: Pricing & Photo');
    expect(nextPricing).toBeTruthy();
    expect(nextPricing?.disabled).toBe(false);
    await act(async () => {
      nextPricing?.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    });
    expect(document.body.textContent).toContain('Photo & Collage');
    expect(document.body.textContent).toContain('Next: Review');
    expect(document.body.textContent).toContain('CA$8.50');

    const preset80 = findButton('80%');
    expect(preset80).toBeTruthy();
    await act(async () => {
      preset80?.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    });
    expect(document.body.textContent).toContain('CA$8.00');
    expect(document.body.textContent).not.toContain('CA$8.50');

    const nextReview = findButton('Next: Review');
    expect(nextReview?.disabled).toBe(false);
    await act(async () => {
      nextReview?.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    });
    expect(document.body.textContent).toContain('Manifest preview');
    expect(findButton('Save Lot(s)')).toBeTruthy();
    expect(findButton('Save & List Now')).toBeTruthy();
    expect(findButton('Save Lot(s)')?.disabled).toBe(false);
    expect(findButton('Save & List Now')?.disabled).toBe(false);

    const backToBuild = findButton('Build Lot');
    expect(backToBuild?.disabled).toBe(false);
    await act(async () => {
      backToBuild?.dispatchEvent(new MouseEvent('click', {bubbles: true}));
    });
    expect(document.body.textContent).toContain('Selected cards (2)');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});

describe('lot collage', () => {
  const originalCreateElement = document.createElement.bind(document);

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mockCanvasEnvironment(
    urlOutcomes: Record<string, 'ok' | 'error'>,
    imageOutcome: 'ok' | 'error' = 'ok',
  ) {
    collageProxyState.outcomes.clear();
    collageProxyState.requested.length = 0;
    for (const [url, outcome] of Object.entries(urlOutcomes)) {
      collageProxyState.outcomes.set(url, outcome);
    }
    class FakeImage {
      crossOrigin = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 100;
      naturalHeight = 140;
      width = 100;
      height = 140;
      private _src = '';
      set src(value: string) {
        this._src = value;
        queueMicrotask(() => {
          if (imageOutcome === 'ok' && value.startsWith('blob:')) {
            this.onload?.();
          } else {
            this.onerror?.();
          }
        });
      }
      get src() {
        return this._src;
      }
    }
    vi.stubGlobal('Image', FakeImage);
    let objectUrlSeq = 0;
    const createObjectURL = vi.fn((_blob: Blob) => `blob:mock-${++objectUrlSeq}`);
    const revokeObjectURL = vi.fn((_url: string) => {});
    const OriginalURL = globalThis.URL;
    class MockURL extends OriginalURL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    }
    vi.stubGlobal('URL', MockURL);
    const drawImage = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: '',
        textBaseline: '',
        fillRect: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        quadraticCurveTo: vi.fn(),
        closePath: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        clip: vi.fn(),
        drawImage,
        measureText: () => ({width: 80}),
        fillText: vi.fn(),
      }),
      toBlob: (callback: (blob: Blob | null) => void, type?: string) => {
        callback(new Blob(['collage'], {type: type ?? 'image/webp'}));
      },
    };
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') return fakeCanvas as unknown as HTMLCanvasElement;
      return originalCreateElement(tagName);
    });
    return {createObjectURL, revokeObjectURL, drawImage};
  }

  it('returns null when CORS-blocked or broken images leave fewer than 2 loads', async () => {
    mockCanvasEnvironment({
      'https://ok.example/1.jpg': 'ok',
      'https://cors.example/2.jpg': 'error',
      'https://broken.example/3.jpg': 'error',
    });
    const result = await generateLotCollageBlob(
      [
        {url: 'https://ok.example/1.jpg', marketPrice: 10},
        {url: 'https://cors.example/2.jpg', marketPrice: 9},
        {url: 'https://broken.example/3.jpg', marketPrice: 8},
      ],
      '3 Cards',
    );
    expect(result).toBeNull();
  });

  it('returns null for a single image and produces a webp blob for 2+ valid images via proxy', async () => {
    expect(
      await generateLotCollageBlob([{url: 'https://ok.example/1.jpg', marketPrice: 10}]),
    ).toBeNull();

    const mocks = mockCanvasEnvironment({
      'https://ok.example/1.jpg': 'ok',
      'https://ok.example/2.jpg': 'ok',
      'https://cors.example/3.jpg': 'error',
    });
    const result = await generateLotCollageBlob(
      [
        {url: 'https://ok.example/1.jpg', marketPrice: 10},
        {url: 'https://ok.example/2.jpg', marketPrice: 8},
        {url: 'https://cors.example/3.jpg', marketPrice: 12},
      ],
      '3 Cards',
    );
    expect(result).toBeInstanceOf(Blob);
    expect(result?.type).toBe('image/webp');
    expect(
      collageProxyState.requested.some((href) =>
        href.includes(
          '/api/inventory/lots/image-proxy?url=' +
            encodeURIComponent('https://ok.example/1.jpg'),
        ),
      ),
    ).toBe(true);
    expect(mocks.createObjectURL).toHaveBeenCalledTimes(2);
    expect(mocks.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(mocks.revokeObjectURL.mock.calls.map(([url]) => url).sort()).toEqual(
      mocks.createObjectURL.mock.results.map((result) => result.value).sort(),
    );
  });

  it('centers the third card horizontally on row 2 for a 3-card collage', async () => {
    const {drawImage} = mockCanvasEnvironment({
      'https://ok.example/1.jpg': 'ok',
      'https://ok.example/2.jpg': 'ok',
      'https://ok.example/3.jpg': 'ok',
    });
    const result = await generateLotCollageBlob(
      [
        {url: 'https://ok.example/1.jpg', marketPrice: 10},
        {url: 'https://ok.example/2.jpg', marketPrice: 8},
        {url: 'https://ok.example/3.jpg', marketPrice: 6},
      ],
      '3 Cards',
    );
    expect(result).toBeInstanceOf(Blob);
    expect(drawImage).toHaveBeenCalledTimes(3);
    const placements = drawImage.mock.calls.map((call) => {
      const dx = call[1] as number;
      const dy = call[2] as number;
      const drawWidth = call[3] as number;
      return {centerX: dx + drawWidth / 2, centerY: dy + (call[4] as number) / 2};
    });
    expect(placements[0].centerX).toBeCloseTo(52 + 475 / 2, 5);
    expect(placements[1].centerX).toBeCloseTo(52 + 475 + 26 + 475 / 2, 5);
    expect(placements[2].centerX).toBeCloseTo((placements[0].centerX + placements[1].centerX) / 2, 5);
    expect(placements[2].centerX).toBeCloseTo(540, 5);
    expect(placements[0].centerY).toBeCloseTo(52 + 475 / 2, 5);
    expect(placements[2].centerY).toBeCloseTo(52 + 475 + 26 + 475 / 2, 5);
  });

  it('revokes object URLs when the proxied image fails to decode', async () => {
    const mocks = mockCanvasEnvironment(
      {
        'https://ok.example/1.jpg': 'ok',
        'https://ok.example/2.jpg': 'ok',
      },
      'error',
    );
    const result = await generateLotCollageBlob(
      [
        {url: 'https://ok.example/1.jpg', marketPrice: 10},
        {url: 'https://ok.example/2.jpg', marketPrice: 8},
      ],
      '2 Cards',
    );
    expect(result).toBeNull();
    expect(mocks.createObjectURL).toHaveBeenCalledTimes(2);
    expect(mocks.revokeObjectURL).toHaveBeenCalledTimes(2);
  });
});

function shopifyGraphqlMock() {
  const productInputs: Array<Record<string, unknown>> = [];
  const mediaInputs: unknown[] = [];
  const metafieldBodies: string[] = [];
  let productSeq = 0;
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = String(init?.body ?? '');
    const parsed = JSON.parse(body) as {query?: string; variables?: Record<string, unknown>};
    const op = parsed.query?.match(/(?:query|mutation)\s+([A-Za-z0-9_]+)/)?.[1] ?? '';
    const variables = parsed.variables ?? {};
    const json = (data: unknown) => ({ok: true, status: 200, json: async () => ({data})});
    if (op === 'FindProductBySku') {
      return json({products: {nodes: []}});
    }
    if (op === 'ProductCreate') {
      productSeq += 1;
      productInputs.push(variables.product as Record<string, unknown>);
      mediaInputs.push(variables.media);
      return json({
        productCreate: {
          product: {
            id: `gid://shopify/Product/${productSeq}`,
            variants: {
              nodes: [
                {
                  id: `gid://shopify/ProductVariant/${productSeq}`,
                  inventoryItem: {id: `gid://shopify/InventoryItem/${productSeq}`},
                },
              ],
            },
          },
          userErrors: [],
        },
      });
    }
    if (op === 'SetDeckLedgerMetafields' || op === 'SetShopifyCategoryMetafields') {
      metafieldBodies.push(body);
      return json({metafieldsSet: {userErrors: []}});
    }
    if (op === 'ProductVariant') {
      return json({
        product: {
          variants: {
            nodes: [
              {
                id: `gid://shopify/ProductVariant/${productSeq}`,
                inventoryItem: {id: `gid://shopify/InventoryItem/${productSeq}`},
              },
            ],
          },
        },
      });
    }
    if (op === 'VariantUpdate' || op === 'ProductVariantsBulkUpdate') {
      return json({
        productVariantsBulkUpdate: {
          productVariants: [
            {
              id: `gid://shopify/ProductVariant/${productSeq}`,
              inventoryItem: {id: `gid://shopify/InventoryItem/${productSeq}`},
            },
          ],
          userErrors: [],
        },
      });
    }
    if (op === 'Locations') {
      return json({locations: {nodes: [{id: 'gid://shopify/Location/1'}]}});
    }
    if (op === 'InventorySetQuantities') {
      return json({
        inventorySetQuantities: {
          inventoryAdjustmentGroup: {createdAt: '2027-01-01T00:00:00Z'},
          userErrors: [],
        },
      });
    }
    if (op === 'Publications') {
      return json({
        publications: {
          nodes: [{id: 'gid://shopify/Publication/1', name: 'Online Store', channels: {nodes: []}}],
        },
      });
    }
    if (op === 'PublishProduct') {
      return json({publishablePublish: {userErrors: []}});
    }
    if (op === 'UpsertShopifyMetaobject') {
      return json({
        metaobjectUpsert: {
          metaobject: {id: 'gid://shopify/Metaobject/1', handle: 'test', type: 'test'},
          userErrors: [],
        },
      });
    }
    throw new Error(`Unexpected Shopify operation: ${op}`);
  });
  return {fetchMock, productInputs, mediaInputs, metafieldBodies};
}

describe('marketplace adapter lot mapping', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('maps an eBay lot to Mixed Card Lots category with Number of Cards aspect', async () => {
    const captured: {
      inventory: Record<string, unknown> | null;
      offer: Record<string, unknown> | null;
    } = {inventory: null, offer: null};
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('/inventory_item/') && method === 'PUT') {
        captured.inventory = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(null, {status: 204});
      }
      if (url.includes('/sell/inventory/v1/offer?')) {
        return new Response(JSON.stringify({offers: []}), {status: 200});
      }
      if (url.endsWith('/sell/inventory/v1/offer') && method === 'POST') {
        captured.offer = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(JSON.stringify({offerId: 'offer-lot-1'}), {status: 201});
      }
      if (url.includes('/offer/offer-lot-1/publish')) {
        return new Response(JSON.stringify({listingId: 'listing-lot-1'}), {status: 200});
      }
      return new Response('', {status: 404});
    });
    vi.stubGlobal('fetch', fetchMock);
    const adapter = new EbayAdapter({
      accessToken: 'ebay-token',
      externalStoreId: 'store-1',
      settings: {
        fulfillmentPolicyId: 'ful-live-1',
        paymentPolicyId: 'pay-live-1',
        returnPolicyId: 'ret-live-1',
        marketplaceSite: 'ebay.ca',
      } as never,
    });
    const result = await adapter.createListing({
      inventoryItemId: 'lot-1',
      sku: 'LOT-ABC12345',
      title: '25x Pokemon Lot NM/LP - Pikachu ex + 24 More',
      description: '<h3>25x Pokemon Lot</h3><ul><li>25x Pikachu ex</li></ul>',
      price: 42.5,
      quantity: 1,
      condition: 'NM',
      imageUrl: 'https://cdn.example.com/lot.webp',
      itemAttributes: {
        title: '25x Pokemon Lot',
        game: 'Pokemon',
        condition: 'NM',
        itemType: 'lot',
        lotCardCount: 25,
      },
    });
    expect(result.externalListingId).toBe('listing-lot-1');
    const product = (captured.inventory as {product?: {aspects?: Record<string, string[]>}} | null)
      ?.product;
    expect(product?.aspects?.['Number of Cards']).toEqual(['25']);
    expect(captured.offer?.categoryId).toBe('183455');
    expect(String(captured.offer?.listingDescription ?? '')).toContain('Pikachu ex');
  });

  it('maps a Shopify lot to Trading Card Lot productType, CreateMediaInput, and lot_card_count metafield', async () => {
    const {fetchMock, productInputs, mediaInputs, metafieldBodies} = shopifyGraphqlMock();
    vi.stubGlobal('fetch', fetchMock);
    const adapter = new ShopifyAdapter({
      accessToken: 'shpat_test',
      externalStoreId: 'lighthouse-tcg.myshopify.com',
      apiVersion: '2026-10',
      settings: {shopifyTaxonomyEnabled: false} as never,
    });
    const result = await adapter.createListing({
      inventoryItemId: 'lot-2',
      sku: 'LOT-DEF67890',
      title: '25x Pokemon Surging Sparks Holo Lot NM/LP',
      description: '<h3>25x Pokemon Lot</h3><ul><li>25x Pikachu ex</li></ul>',
      price: 55,
      quantity: 1,
      condition: 'NM',
      imageUrl: 'https://cdn.example.com/lot-collage.webp',
      itemAttributes: {
        title: '25x Pokemon Lot',
        game: 'Pokemon',
        condition: 'NM',
        itemType: 'lot',
        lotCardCount: 25,
        lotConfig: {manifestHtml: '<ul><li>Pikachu ex</li></ul>'},
      },
    });
    expect(result.externalListingId).toMatch(/^gid:\/\/shopify\/Product\//);
    expect(productInputs[0].productType).toBe('Trading Card Lot');
    expect(mediaInputs[0]).toEqual([
      {
        originalSource: 'https://cdn.example.com/lot-collage.webp',
        mediaContentType: 'IMAGE',
        alt: '25x Pokemon Surging Sparks Holo Lot NM/LP',
      },
    ]);
    expect(metafieldBodies.some((body) => body.includes('lot_card_count'))).toBe(true);
    expect(metafieldBodies.some((body) => body.includes('"25"'))).toBe(true);
  });
});

describe('atomic lot API routes', () => {
  interface ApiInventoryItem {
    id: string;
    title: string;
    quantity: number;
    status: string;
    item_type: 'single' | 'lot';
    market_price?: number;
  }
  interface ApiLotItemRow {
    id: string;
    lot_item_id: string;
    component_item_id: string;
    quantity: number;
  }
  interface ApiListingRow {
    id: string;
    inventory_item_id: string;
    status: string;
  }
  let api: ReturnType<typeof makeLotApi>;

  function makeLotApi() {
    const items = new Map<string, ApiInventoryItem>([
      ['card-a', {id: 'card-a', title: 'Card A', quantity: 2, status: 'in_stock', item_type: 'single', market_price: 10}],
      ['card-b', {id: 'card-b', title: 'Card B', quantity: 3, status: 'in_stock', item_type: 'single', market_price: 20}],
    ]);
    const lots = new Map<string, Record<string, unknown>>();
    const lotItems: ApiLotItemRow[] = [];
    const listings: ApiListingRow[] = [];
    const rpc = async (name: string, params: Record<string, unknown>) => {
      if (name === 'create_inventory_lots') {
        const requestedLots = (params.p_lots ?? []) as Array<Record<string, unknown>>;
        for (const lot of requestedLots) {
          const components = (lot.components ?? []) as Array<{inventoryItemId: string; quantity: number}>;
          for (const component of components) {
            const item = items.get(component.inventoryItemId);
            if (!item) {
              return {data: null, error: {message: `LOT_ERROR:404:One or more component cards in "${String(lot.title)}" were not found.`}};
            }
            if (item.item_type === 'lot') {
              return {data: null, error: {message: `LOT_ERROR:400:Component "${item.title}" is already a lot.`}};
            }
            if (item.quantity < component.quantity) {
              return {
                data: null,
                error: {
                  message: `LOT_ERROR:409:Not enough stock for "${item.title}" (need ${component.quantity}, have ${item.quantity}).`,
                },
              };
            }
          }
        }
        const createdLots: Array<Record<string, unknown>> = [];
        const createdItems: ApiLotItemRow[] = [];
        for (const lot of requestedLots) {
          const components = (lot.components ?? []) as Array<{inventoryItemId: string; quantity: number}>;
          const lotId = String(lot.clientId);
          let cardCount = 0;
          for (const component of components) {
            const item = items.get(component.inventoryItemId)!;
            item.quantity -= component.quantity;
            if (item.quantity === 0) item.status = 'sold_out';
            cardCount += component.quantity;
            const row: ApiLotItemRow = {
              id: crypto.randomUUID(),
              lot_item_id: lotId,
              component_item_id: item.id,
              quantity: component.quantity,
            };
            lotItems.push(row);
            createdItems.push(row);
          }
          const lotRow = {
            id: lotId,
            org_id: params.p_org_id,
            title: lot.title,
            item_type: 'lot',
            quantity: 1,
            status: 'in_stock',
            lot_card_count: components.length > 0 ? cardCount : lot.uncataloguedCardCount,
            lot_pricing_mode: lot.pricingMode,
          };
          lots.set(lotId, lotRow);
          createdLots.push(lotRow);
        }
        return {data: {lots: createdLots, lotItems: createdItems}, error: null};
      }
      if (name === 'break_up_inventory_lot') {
        const lotId = String(params.p_lot_item_id);
        const lot = lots.get(lotId);
        if (!lot) return {data: null, error: {message: 'LOT_ERROR:404:Lot not found.'}};
        if (lot.item_type !== 'lot') return {data: null, error: {message: 'LOT_ERROR:400:This inventory item is not a lot.'}};
        if (listings.some((listing) => listing.inventory_item_id === lotId && ['active', 'pending'].includes(listing.status))) {
          return {
            data: null,
            error: {
              message:
                'LOT_ERROR:409:This lot has an active or pending marketplace listing. End or archive the listing first, then break up the lot.',
            },
          };
        }
        const rows = lotItems.filter((row) => row.lot_item_id === lotId);
        for (const row of rows) {
          const item = items.get(row.component_item_id);
          if (!item) continue;
          item.quantity += row.quantity;
          if (item.quantity > 0 && item.status === 'sold_out') item.status = 'in_stock';
        }
        for (let index = lotItems.length - 1; index >= 0; index -= 1) {
          if (lotItems[index].lot_item_id === lotId) lotItems.splice(index, 1);
        }
        lots.delete(lotId);
        return {
          data: {ok: true, lotItemId: lotId, title: lot.title, restoredComponents: rows.length},
          error: null,
        };
      }
      return {data: null, error: {message: `Unknown RPC ${name}`}};
    };
    return {
      supabase: {rpc},
      items,
      lots,
      lotItems,
      listings,
    };
  }

  function makeRes() {
    let statusCode = 200;
    let body: unknown = null;
    const res = {
      status: (code: number) => {
        statusCode = code;
        return res;
      },
      json: (value: unknown) => {
        body = value;
        return res;
      },
    };
    return {res: res as never, getStatus: () => statusCode, getBody: () => body as Record<string, unknown>};
  }

  async function createLot(body: Record<string, unknown>) {
    const out = makeRes();
    await inventoryLotsHandler({method: 'POST', body} as never, out.res);
    return out;
  }

  async function breakUpLot(lotItemId: string) {
    const out = makeRes();
    await inventoryLotBreakUpHandler(
      {method: 'POST', query: {}, body: {lotItemId}} as never,
      out.res,
    );
    return out;
  }

  beforeEach(() => {
    api = makeLotApi();
    lotApiState.supabase = api.supabase;
  });

  it('creates a component-backed lot, decrements stock, and rejects over-stock requests', async () => {
    const created = await createLot({
      lots: [
        {
          title: 'Two Card Lot',
          pricingMode: 'flat',
          pricingValue: 25,
          listPrice: 25,
          components: [
            {inventoryItemId: 'card-a', quantity: 1},
            {inventoryItemId: 'card-b', quantity: 2},
          ],
        },
      ],
    });
    expect(created.getStatus()).toBe(201);
    expect((created.getBody().lotIds as string[])).toHaveLength(1);
    expect(api.items.get('card-a')?.quantity).toBe(1);
    expect(api.items.get('card-b')?.quantity).toBe(1);
    expect(api.lots.size).toBe(1);
    expect(api.lotItems).toHaveLength(2);

    const rejected = await createLot({
      lots: [
        {
          title: 'Over Stock Lot',
          pricingMode: 'flat',
          pricingValue: 25,
          listPrice: 25,
          components: [{inventoryItemId: 'card-a', quantity: 2}],
        },
      ],
    });
    expect(rejected.getStatus()).toBe(409);
    expect(String(rejected.getBody().error)).toContain('Not enough stock');
    expect(api.items.get('card-a')?.quantity).toBe(1);
    expect(api.lots.size).toBe(1);
  });

  it('creates a quick uncatalogued bulk lot with zero lot component rows', async () => {
    const created = await createLot({
      lots: [
        {
          title: '50 Card Bulk Lot',
          pricingMode: 'flat',
          pricingValue: 15,
          listPrice: 15,
          components: [],
          uncataloguedCardCount: 50,
        },
      ],
    });
    expect(created.getStatus()).toBe(201);
    const lot = Array.from(api.lots.values())[0];
    expect(lot.lot_card_count).toBe(50);
    expect(api.lotItems.filter((row) => row.lot_item_id === lot.id)).toHaveLength(0);
  });

  it.each(['active', 'pending'] as const)(
    'returns 409 and leaves stock untouched when breaking up a lot with a %s listing',
    async (listingStatus) => {
      const created = await createLot({
        lots: [
          {
            title: 'Listed Lot',
            pricingMode: 'flat',
            pricingValue: 20,
            listPrice: 20,
            components: [{inventoryItemId: 'card-a', quantity: 1}],
          },
        ],
      });
      const lotId = (created.getBody().lotIds as string[])[0];
      api.listings.push({id: 'listing-1', inventory_item_id: lotId, status: listingStatus});

      const result = await breakUpLot(lotId);
      expect(result.getStatus()).toBe(409);
      expect(String(result.getBody().error)).toContain('active or pending');
      expect(api.items.get('card-a')?.quantity).toBe(1);
      expect(api.lots.has(lotId)).toBe(true);
      expect(api.lotItems).toHaveLength(1);
    },
  );

  it('breaks up an unlisted lot, restores exact quantities, and removes the lot', async () => {
    const created = await createLot({
      lots: [
        {
          title: 'Unlisted Lot',
          pricingMode: 'flat',
          pricingValue: 20,
          listPrice: 20,
          components: [
            {inventoryItemId: 'card-a', quantity: 1},
            {inventoryItemId: 'card-b', quantity: 2},
          ],
        },
      ],
    });
    const lotId = (created.getBody().lotIds as string[])[0];
    expect(api.items.get('card-a')?.quantity).toBe(1);
    expect(api.items.get('card-b')?.quantity).toBe(1);

    const result = await breakUpLot(lotId);
    expect(result.getStatus()).toBe(200);
    expect(result.getBody().restoredComponents).toBe(2);
    expect(api.items.get('card-a')?.quantity).toBe(2);
    expect(api.items.get('card-b')?.quantity).toBe(3);
    expect(api.lots.has(lotId)).toBe(false);
    expect(api.lotItems).toHaveLength(0);
  });
});

describe('pull sheet lot expansion', () => {
  it('expands lot order lines into component rows sorted by location pick sequence', () => {
    const now = '2027-01-01T00:00:00.000Z';
    const lotItem = {
      id: 'lot-1',
      org_id: 'org-1',
      sku: 'LOT-1',
      category: 'Pokemon',
      title: '2 Card Lot',
      set_name: 'Mixed Lot',
      card_number: 'LOT',
      condition: 'NM',
      finish: 'Mixed',
      quantity: 1,
      is_bulk: true,
      cost_basis: 1,
      market_price: 10,
      list_price: 10,
      location_id: null,
      location_slot: null,
      image_url: null,
      status: 'in_stock',
      notes: '',
      item_type: 'lot',
      lot_card_count: 2,
      grading_company: null,
      grade_value: null,
      created_at: now,
      updated_at: now,
    } as InventoryItem;
    const cardA = {
      ...lotItem,
      id: 'card-a',
      sku: 'A',
      title: 'Card A',
      card_name: 'Card A',
      quantity: 0,
      status: 'sold_out',
      item_type: 'single',
      location_id: 'loc-b',
      location_slot: 'B-2',
    } as InventoryItem;
    const cardB = {
      ...lotItem,
      id: 'card-b',
      sku: 'B',
      title: 'Card B',
      card_name: 'Card B',
      quantity: 0,
      status: 'sold_out',
      item_type: 'single',
      location_id: 'loc-a',
      location_slot: 'A-1',
    } as InventoryItem;
    const locations = [
      {id: 'loc-a', name: 'Bin A', pick_sequence: 1, zone: 'pick_face'} as StorageLocation,
      {id: 'loc-b', name: 'Bin B', pick_sequence: 2, zone: 'pick_face'} as StorageLocation,
    ];
    const lotComponents: InventoryLotItem[] = [
      {
        id: 'row-1',
        org_id: 'org-1',
        lot_item_id: 'lot-1',
        component_item_id: 'card-a',
        quantity: 1,
        unit_market_price_snapshot: 5,
        unit_cost_snapshot: 1,
        card_name_snapshot: 'Card A',
        set_name_snapshot: 'Set',
        condition_snapshot: 'NM',
        created_at: now,
      },
      {
        id: 'row-2',
        org_id: 'org-1',
        lot_item_id: 'lot-1',
        component_item_id: 'card-b',
        quantity: 2,
        unit_market_price_snapshot: 3,
        unit_cost_snapshot: 1,
        card_name_snapshot: 'Card B',
        set_name_snapshot: 'Set',
        condition_snapshot: 'NM',
        created_at: now,
      },
    ];
    const order = {
      id: 'order-1',
      org_id: 'org-1',
      external_order_id: '1001',
      platform: 'ebay',
      status: 'paid',
      buyer_name: 'Buyer',
      ordered_at: now,
      subtotal: 10,
      shipping_amount: 0,
      fee_amount: 0,
      total_amount: 10,
      currency: 'USD',
    } as Order;
    const orderItem = {
      id: 'line-1',
      order_id: 'order-1',
      org_id: 'org-1',
      inventory_item_id: 'lot-1',
      sku: 'LOT-1',
      title: '2 Card Lot',
      quantity: 1,
      unit_price: 10,
    } as OrderItem;
    const rows = buildPickListRows({
      orders: [order],
      orderItems: [orderItem],
      inventoryItems: [lotItem, cardA, cardB],
      inventoryLotItems: lotComponents,
      storageLocations: locations,
      sortMode: 'by_location',
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.inventoryItemId)).toEqual(['card-b', 'card-a']);
    expect(rows.map((row) => row.quantity)).toEqual([2, 1]);
    expect(rows.every((row) => row.isLotComponent)).toBe(true);
    expect(rows.map((row) => row.locationName)).toEqual(['Bin A', 'Bin B']);
  });
});
