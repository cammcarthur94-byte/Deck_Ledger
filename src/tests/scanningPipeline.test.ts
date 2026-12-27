import {describe, expect, it} from 'vitest';
import {
  postProcessGeminiScanResult,
  runWithConcurrencyAndBackoff,
} from '@/src/lib/gemini/server';
import {normalizeGameClassification} from '@/src/lib/scanning/classification';
import {
  getAllowedFinishes,
  normalizeFinish,
  resolveFinishLock,
} from '@/src/lib/scanning/foil-detection';
import {
  MAX_SINGLE_CROP_BYTES,
  validateScanPayload,
} from '@/src/lib/scanning/requestValidation';

describe('Stage 2 Crossover Classification, Foil Rules, Validation & Rate-Limit Backoff', () => {
  it('routes MTG Universes Beyond crossovers to Magic: The Gathering', () => {
    expect(
      normalizeGameClassification({
        rawGame: 'Lord of the Rings',
        cardName: 'The One Ring',
        setName: 'Tales of Middle-earth Universes Beyond',
        copyrightLine: '™ & © 2023 Wizards of the Coast',
      }),
    ).toBe('Magic: The Gathering');

    expect(
      normalizeGameClassification({
        rawGame: 'Doctor Who',
        setName: 'Universes Beyond: Doctor Who',
      }),
    ).toBe('Magic: The Gathering');
  });

  it('enforces per-game allowed finishes, catalog overrides, and single-finish auto-lock', () => {
    expect(getAllowedFinishes({game: 'Pokémon', rarity: 'Common'})).toEqual([
      'normal',
      'reverse_holo',
    ]);
    expect(getAllowedFinishes({game: 'Pokémon', rarity: 'Illustration Rare'})).toEqual([
      'holo',
    ]);
    expect(getAllowedFinishes({game: 'Magic: The Gathering', rarity: 'Rare'})).not.toContain(
      'reverse_holo',
    );
    expect(
      getAllowedFinishes({
        game: 'Pokémon',
        rarity: 'Rare',
        catalogFinishes: ['etched'],
      }),
    ).toEqual(['etched']);

    // Auto-locks single-finish cards without second pass
    const autoLocked = resolveFinishLock({
      game: 'Pokémon',
      rarity: 'Illustration Rare',
      rawFinish: 'unknown',
      imageQuality: 'glare',
    });
    expect(autoLocked.finish).toBe('holo');
    expect(autoLocked.autoLocked).toBe(true);
    expect(autoLocked.needsFinishReview).toBe(false);

    // Never defaults silently to normal when multi-finish & glare/unknown
    const flagged = resolveFinishLock({
      game: 'Pokémon',
      rarity: 'Common',
      rawFinish: 'normal',
      imageQuality: 'heavy glare over border',
    });
    expect(flagged.finish).toBe('unknown');
    expect(flagged.needsFinishReview).toBe(true);
    expect(normalizeFinish('PokeBall Pattern')).toBe('reverse_holo');
  });

  it('validates scan payloads with 400 on bad input and 413 on oversized crops', () => {
    expect(validateScanPayload(null)).toEqual({
      ok: false,
      status: 400,
      error: 'Request body must be a JSON object.',
    });

    const badRegionResult = validateScanPayload({
      mode: 'full_corners',
      crops: [{region: 'invalidRegion', mimeType: 'image/webp', base64Data: 'AAAA'}],
    });
    expect(badRegionResult.ok).toBe(false);
    if (!badRegionResult.ok) {
      expect(badRegionResult.status).toBe(400);
    }

    const oversizedBase64 = 'A'.repeat(Math.ceil(((MAX_SINGLE_CROP_BYTES + 1000) * 4) / 3));
    const oversizedResult = validateScanPayload({
      mode: 'full_corners',
      crops: [{region: 'full', mimeType: 'image/webp', base64Data: oversizedBase64}],
    });
    expect(oversizedResult.ok).toBe(false);
    if (!oversizedResult.ok) {
      expect(oversizedResult.status).toBe(413);
    }
  });

  it('caps concurrent execution and retries HTTP 429 with exponential backoff', async () => {
    let active = 0;
    let maxObserved = 0;
    let attemptsForFirst = 0;
    const delays: number[] = [];

    const tasks = [0, 1, 2, 3, 4].map((idx) =>
      runWithConcurrencyAndBackoff(
        async () => {
          active += 1;
          maxObserved = Math.max(maxObserved, active);
          try {
            await new Promise((r) => setTimeout(r, 10));
            if (idx === 0 && attemptsForFirst < 2) {
              attemptsForFirst += 1;
              throw Object.assign(new Error('429 RESOURCE_EXHAUSTED'), {status: 429});
            }
            return idx;
          } finally {
            active -= 1;
          }
        },
        {
          maxConcurrency: 3,
          maxRetries: 3,
          baseDelayMs: 100,
          sleepFn: async (ms) => {
            delays.push(ms);
          },
        },
      ),
    );

    const results = await Promise.all(tasks);
    expect(results).toEqual([0, 1, 2, 3, 4]);
    expect(maxObserved).toBeLessThanOrEqual(3);
    expect(delays.length).toBe(2);
    expect(delays[0]).toBeGreaterThanOrEqual(100);
    expect(delays[1]).toBeGreaterThanOrEqual(200);
  });

  it('preserves null fields and identifiersRead in post-processed Gemini output', () => {
    const processed = postProcessGeminiScanResult({
      game: 'Pokémon',
      cardName: 'Charizard ex',
      setName: '151',
      setCode: 'MEW',
      collectorNumber: '199/165',
      rarity: 'Special Illustration Rare',
      year: null,
      finish: 'etched',
      language: 'EN',
      conditionEstimate: 'NM',
      imageQuality: 'glare on bottomRight copyright',
      confidence: 0.91,
      diagnosticReason: 'Copyright year obscured by sleeve glare in bottomRight crop.',
      identifiersRead: {
        setSymbolDescription: 'MEW set box in bottomLeft',
        setCodeLocation: 'bottomLeft',
        rarityIndicatorDescription: 'Double gold star in bottomLeft',
        copyrightLine: null,
        foilCueDescription: 'Diagonal holo sheen with fingerprint etching',
      },
    });

    expect(processed.year).toBeNull();
    expect(processed.identifiersRead.copyrightLine).toBeNull();
    expect(processed.finish).toBe('unknown');
    expect(processed.needsFinishReview).toBe(true);
  });

  it('clears "Needs review" when re-selecting an already-populated finish in FinishPicker', async () => {
    (globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
    const React = await import('react');
    const {createRoot} = await import('react-dom/client');
    const {act} = await import('react');
    const {FinishPicker} = await import('@/src/components/views/ScanningView');

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    function Harness() {
      const [finish, setFinish] = React.useState<'normal' | 'holo' | 'reverse_holo' | 'etched' | 'unknown'>('normal');
      const [needsReview, setNeedsReview] = React.useState(true);
      return React.createElement(FinishPicker, {
        value: finish,
        allowedFinishes: ['normal', 'reverse_holo'],
        autoLocked: false,
        needsFinishReview: needsReview,
        onSelect: (next) => {
          setFinish(next);
          setNeedsReview(next === 'unknown');
        },
      });
    }

    await act(async () => {
      root.render(React.createElement(Harness));
    });
    expect(container.textContent).toContain('Needs review');

    const trigger = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    await act(async () => {
      trigger.click();
    });

    const normalOption = Array.from(container.querySelectorAll('button[role="option"]')).find((el) =>
      el.textContent?.includes('Normal'),
    ) as HTMLButtonElement;
    expect(normalOption).toBeTruthy();

    await act(async () => {
      normalOption.click();
    });

    expect(container.textContent).not.toContain('Needs review');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});

