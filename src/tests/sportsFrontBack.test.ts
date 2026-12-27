// @vitest-environment jsdom
import {createElement} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import type {Request, Response} from 'express';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {MobilePairPage} from '@/src/components/scanning/MobilePairPage';
import {
  analyzeCardCropsWithGemini,
  type GeminiPassCallRequest,
  type GeminiPassCallResponse,
} from '@/src/lib/gemini/server';
import {
  estimateGeminiCostUsd,
  summarizeBatchScanTelemetry,
  type ScanTelemetryEvent,
} from '@/src/lib/gemini/telemetry';
import {resolveMarketPriceQuote} from '@/src/lib/pricing/router';
import {createPairingSession, resetPairingStoreForTest} from '@/src/lib/scanning/pairingStore';
import type {ValidatedCropInput} from '@/src/lib/scanning/requestValidation';

const mockConsumeOrgScanQuota = vi.fn();
const mockRefundOrgScanQuota = vi.fn();
const mockGetServiceSupabase = vi.fn();

vi.mock('@/src/lib/billing/serverQuota', () => ({
  consumeOrgScanQuota: (...args: unknown[]) => mockConsumeOrgScanQuota(...args),
  refundOrgScanQuota: (...args: unknown[]) => mockRefundOrgScanQuota(...args),
}));

vi.mock('@/src/lib/marketplaces/serverClient', () => ({
  getServiceSupabase: () => mockGetServiceSupabase(),
}));

import uploadHandler from '@/server-api/scans/upload';

const SAMPLE_CROP: ValidatedCropInput = {
  region: 'full',
  mimeType: 'image/webp',
  base64Data: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
  byteLength: 38,
};

function renderPage(initialToken: string): {
  container: HTMLDivElement;
  unmount: () => void;
} {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  root.render(createElement(MobilePairPage, {initialToken}));
  return {
    container,
    unmount: () => {
      root.unmount();
      container.remove();
    },
  };
}

async function waitForCondition(fn: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

function findButton(container: HTMLElement, textPattern: RegExp): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((b) =>
    textPattern.test(b.textContent ?? '') || textPattern.test(b.getAttribute('aria-label') ?? ''),
  );
}
function setupDomCameraMocks() {
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  let urlCounter = 0;

  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: vi.fn(() => {
      urlCounter += 1;
      const url = `blob:deckledger-test/${urlCounter}`;
      createdUrls.push(url);
      return url;
    }),
    revokeObjectURL: vi.fn((url: string) => {
      revokedUrls.push(url);
    }),
  });

  const mockTrack = {
    stop: vi.fn(),
    getCapabilities: () => ({}),
  };
  const mockStream = {
    getTracks: () => [mockTrack],
    getVideoTracks: () => [mockTrack],
  };

  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => mockStream),
    },
  });

  const mockCtx = {
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({
      data: new Uint8ClampedArray(16 * 16 * 4).fill(120),
      width: 16,
      height: 16,
    })),
    putImageData: vi.fn(),
  };

  const origCreateElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
    const el = origCreateElement(tagName);
    if (tagName.toLowerCase() === 'canvas') {
      Object.defineProperty(el, 'getContext', {
        value: () => mockCtx,
      });
      Object.defineProperty(el, 'toDataURL', {
        value: () =>
          'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      });
      Object.defineProperty(el, 'toBlob', {
        value: (cb: (b: Blob | null) => void, mime = 'image/webp') => {
          cb(new Blob(['fake-image-bytes'], {type: mime}));
        },
      });
    }
    if (tagName.toLowerCase() === 'video') {
      Object.defineProperty(el, 'videoWidth', {value: 1080, configurable: true});
      Object.defineProperty(el, 'videoHeight', {value: 1920, configurable: true});
      Object.defineProperty(el, 'clientWidth', {value: 360, configurable: true});
      Object.defineProperty(el, 'clientHeight', {value: 480, configurable: true});
      Object.defineProperty(el, 'play', {
        value: async () => undefined,
        configurable: true,
      });
    }
    return el;
  });

  return {createdUrls, revokedUrls};
}

function createMockUploadFetch() {
  const uploads: Array<Record<string, unknown>> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('/api/scans/pair')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          session: {
            pairing_token: 'tok_sports_test',
            short_code: '654321',
            org_id: 'org-sports',
            batch_id: 'batch-sports',
            status: 'active',
          },
        }),
      } as unknown as globalThis.Response;
    }
    if (url === '/api/scans/upload') {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      uploads.push(parsed);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          item: {
            id: parsed.clientItemId,
            title: 'Victor Wembanyama',
            category: 'Sports Cards',
            set_name: 'Panini Prizm',
            status: 'matched',
          },
        }),
      } as unknown as globalThis.Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({}),
    } as unknown as globalThis.Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return {uploads, fetchMock};
}

describe('Sports Front + Back 2-Sided Capture Flow', () => {
  beforeEach(() => {
    resetPairingStoreForTest();
    vi.clearAllMocks();
    window.localStorage.clear();
    mockGetServiceSupabase.mockReturnValue(null);
    mockConsumeOrgScanQuota.mockResolvedValue({
      allowed: true,
      source: 'monthly',
      monthly_cap: 1500,
      scans_used: 1,
      bonus_balance: 0,
    });
    mockRefundOrgScanQuota.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('1. 2-Sided off preserves normal 1-capture-per-card behavior untouched', async () => {
    setupDomCameraMocks();
    const {uploads} = createMockUploadFetch();

    const {container, unmount} = renderPage('tok_sports_test');
    try {
      await waitForCondition(() => Boolean(findButton(container, /Capture Card/i)));
      const captureBtn = findButton(container, /Capture Card/i)!;
      const twoSidedBtn = findButton(container, /2-Sided/i)!;
      expect(twoSidedBtn.getAttribute('aria-pressed')).toBe('false');

      captureBtn.click();

      await waitForCondition(() => uploads.length === 1);
      expect(uploads).toHaveLength(1);
      expect(uploads[0].backImage).toBeUndefined();
      expect(uploads[0].backRoiStrip).toBeUndefined();
    } finally {
      unmount();
    }
  });

  it('2. 2-Sided on holds pendingFrontBlob on capture #1, switches to back, and submits 1 paired upload on capture #2 (1 quota credit)', async () => {
    setupDomCameraMocks();
    const {uploads} = createMockUploadFetch();

    const {container, unmount} = renderPage('tok_sports_test');
    try {
      await waitForCondition(() => Boolean(findButton(container, /2-Sided/i)));
      const twoSidedBtn = findButton(container, /2-Sided/i)!;
      twoSidedBtn.click();
      await waitForCondition(() => twoSidedBtn.getAttribute('aria-pressed') === 'true');

      // Capture #1 (Front): no upload yet, switches to Step 2/2: Flip for Back
      const captureBtn = findButton(container, /Capture Card/i)!;
      captureBtn.click();

      await waitForCondition(() =>
        (container.textContent ?? '').includes('Step 2/2: Flip for Back'),
      );
      expect(uploads).toHaveLength(0);

      // Capture #2 (Back): submits 1 paired upload with backImage + backRoiStrip and resets to front
      await waitForCondition(() => Boolean(findButton(container, /Capture Back/i)));
      findButton(container, /Capture Back/i)!.click();

      await waitForCondition(() => uploads.length === 1);
      expect(uploads).toHaveLength(1);
      expect(uploads[0].backImage).toBeDefined();
      expect(uploads[0].backRoiStrip).toBeDefined();
      await waitForCondition(() => Boolean(findButton(container, /Capture Card/i)));

      // Verify server upload endpoint consumes exactly 1 quota credit for a paired upload
      const session = await createPairingSession({
        orgId: 'org-sports-quota',
        batchId: 'batch-sports-quota',
        supabase: null,
      });
      const req = {
        method: 'POST',
        body: {
          ...uploads[0],
          pairingToken: session.pairing_token,
        },
      } as unknown as Request;
      const state: {statusCode: number} = {statusCode: 0};
      const res = {
        status(code: number) {
          state.statusCode = code;
          return res;
        },
        json() {
          return res;
        },
      } as unknown as Response;

      await uploadHandler(req, res);
      expect(mockConsumeOrgScanQuota).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
    }
  });

  it('3. Skip Back submits the front-only upload cleanly and resets to side: front', async () => {
    const {revokedUrls} = setupDomCameraMocks();
    const {uploads} = createMockUploadFetch();

    const {container, unmount} = renderPage('tok_sports_test');
    try {
      await waitForCondition(() => Boolean(findButton(container, /2-Sided/i)));
      findButton(container, /2-Sided/i)!.click();
      await waitForCondition(() => Boolean(findButton(container, /Capture Card/i)));
      findButton(container, /Capture Card/i)!.click();

      await waitForCondition(() => Boolean(findButton(container, /Skip Back/i)));
      findButton(container, /Skip Back/i)!.click();

      await waitForCondition(() => uploads.length === 1);
      expect(uploads).toHaveLength(1);
      expect(uploads[0].backImage).toBeUndefined();
      expect(revokedUrls.length).toBeGreaterThanOrEqual(1);
      await waitForCondition(() => Boolean(findButton(container, /Capture Card/i)));
    } finally {
      unmount();
    }
  });

  it('4. Discard revokes the pending object URL and returns to side: front with zero uploads', async () => {
    const {createdUrls, revokedUrls} = setupDomCameraMocks();
    const {uploads} = createMockUploadFetch();

    const {container, unmount} = renderPage('tok_sports_test');
    try {
      await waitForCondition(() => Boolean(findButton(container, /2-Sided/i)));
      findButton(container, /2-Sided/i)!.click();
      await waitForCondition(() => Boolean(findButton(container, /Capture Card/i)));
      findButton(container, /Capture Card/i)!.click();

      await waitForCondition(() => Boolean(findButton(container, /Discard front capture/i)));
      await waitForCondition(() => createdUrls.length >= 1);

      findButton(container, /Discard front capture/i)!.click();

      await waitForCondition(() => revokedUrls.includes(createdUrls[0]));
      expect(revokedUrls).toContain(createdUrls[0]);
      expect(uploads).toHaveLength(0);
      await waitForCondition(() => Boolean(findButton(container, /Capture Card/i)));
    } finally {
      unmount();
    }
  });

  it('5. logScanTelemetry records sports_front_back and resolveMarketPriceQuote returns null (Needs Pricing) for unmatched Sports cards', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});

    const invokeGeminiPass = vi.fn(
      async (req: GeminiPassCallRequest): Promise<GeminiPassCallResponse> => {
        expect(req.temperature).toBe(0);
        expect(req.crops.map((c) => c.region)).toEqual(['full', 'back', 'backRoiStrip']);
        return {
          rawJson: {
            game: 'Sports Cards',
            cardName: 'Victor Wembanyama',
            player: 'Victor Wembanyama',
            team: 'San Antonio Spurs',
            sport: 'Basketball',
            brand: 'Panini Prizm',
            rookie: true,
            autograph: false,
            serial_number: '12/99',
            setName: '2023-24 Panini Prizm Silver',
            printed_set_code: null,
            printed_card_number: '136',
            printed_copyright_year: '2024',
            setCode: null,
            collectorNumber: '136',
            rarity: 'Silver Prizm',
            year: 2024,
            finish: 'holo',
            language: 'EN',
            languageConfidence: 99,
            conditionEstimate: 'NM',
            imageQuality: 'good',
            confidence: 0.94,
          },
          usageMetadata: {promptTokenCount: 540, candidatesTokenCount: 110},
        };
      },
    );

    const result = await analyzeCardCropsWithGemini({
      crops: [SAMPLE_CROP],
      backImage: {...SAMPLE_CROP, region: 'back'},
      backRoiStrip: {...SAMPLE_CROP, region: 'backRoiStrip'},
      invokeGeminiPass,
      catalogLookup: async () => null,
    });

    expect(invokeGeminiPass).toHaveBeenCalledTimes(1);
    expect(result.game).toBe('Sports Cards');
    expect(result.sportsDetails).toEqual({
      player: 'Victor Wembanyama',
      team: 'San Antonio Spurs',
      sport: 'Basketball',
      brand: 'Panini Prizm',
      rookie: true,
      autograph: false,
      serialNumber: '12/99',
    });

    const telemetryCalls = infoSpy.mock.calls
      .filter((c) => c[0] === '[DeckLedger:ScanTelemetry]')
      .map((c) => c[1] as ScanTelemetryEvent);
    expect(telemetryCalls.length).toBeGreaterThanOrEqual(1);
    expect(telemetryCalls[0].mediaResolution).toBe('sports_front_back');

    // Verify summarizeBatchScanTelemetry tracks 2-sided scans separately from 1-sided scans
    const mixedEvents: ScanTelemetryEvent[] = [
      telemetryCalls[0],
      {
        pass: 'primary',
        scanId: 'one-sided-1',
        model: 'gemini-3.1-flash-lite',
        pass1Model: 'gemini-3.1-flash-lite',
        pass2Model: null,
        promptTokens: 310,
        candidateTokens: 60,
        totalTokens: 370,
        mediaResolution: 'single_crop',
        latencyMs: 400,
        estimatedCostUsd: estimateGeminiCostUsd({
          model: 'gemini-3.1-flash-lite',
          promptTokens: 310,
          candidateTokens: 60,
        }),
        catalogMatched: true,
      },
    ];
    const summary = summarizeBatchScanTelemetry(mixedEvents);
    expect(summary.twoSidedScanCount).toBe(1);
    expect(summary.oneSidedScanCount).toBe(1);
    expect(summary.twoSidedAvgCostUsd).toBe(telemetryCalls[0].estimatedCostUsd);

    // Unmatched Sports card pricing must remain null (Needs Pricing), never $0.00
    const priceRes = await resolveMarketPriceQuote({
      game: 'Sports Cards',
      setCode: null,
      setName: '2023-24 Panini Prizm Silver',
      cardNumber: '136',
      cardName: 'Victor Wembanyama',
      language: 'EN',
      finish: 'holo',
    });
    expect(priceRes.quote).toBeNull();
  });
});
