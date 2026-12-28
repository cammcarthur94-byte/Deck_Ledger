import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {runSideBySideVisualChoicePass2} from '@/src/lib/gemini/server';
import {
  findDbsSetByCode,
  formatDbsRarityPill,
  getDbsReferenceCandidates,
  loadDbsReferenceBase64,
  shouldAttachDbsReferencesInPass2,
} from '@/src/lib/scanning/dbsReferences';

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

describe('Dragon Ball Super Local References & Pass 2 Matching', () => {
  it('resolves Masters, Fusion World, and Starter Deck prefixes via findDbsSetByCode', () => {
    const bt1 = findDbsSetByCode('BT1-001');
    expect(bt1?.set_code).toBe('BT1');
    expect(bt1?.set_name).toBe('Galactic Battle');
    expect(bt1?.era).toBe('Masters');

    const fb01 = findDbsSetByCode('FB01-001');
    expect(fb01?.set_code).toBe('FB01');
    expect(fb01?.set_name).toBe('Awakened Pulse');
    expect(fb01?.era).toBe('Fusion World');

    const sd = findDbsSetByCode('SD1-001');
    expect(sd?.set_code).toBe('SD');

    const fs01 = findDbsSetByCode('FS01-001');
    expect(fs01?.set_code).toBe('FS01');
    expect(fs01?.era).toBe('Fusion World');
  });

  it('normalizes OCR lookalikes (O/0, I/1/l, S/5, B/8) in card codes', () => {
    expect(findDbsSetByCode('BTI-001')?.set_code).toBe('BT1');
    expect(findDbsSetByCode('BTl-001')?.set_code).toBe('BT1');
    expect(findDbsSetByCode('8T1-001')?.set_code).toBe('BT1');
    expect(findDbsSetByCode('FBO1-OO1')?.normalizedCardCode).toBe('FB01-001');
    expect(findDbsSetByCode('F801-001')?.set_code).toBe('FB01');
    expect(findDbsSetByCode('F501-001')?.set_code).toBe('FS01');
    expect(findDbsSetByCode('5D-001')?.set_code).toBe('SD');
  });

  it('handles empty references/ folder gracefully without throwing', async () => {
    const emptyRefs = await getDbsReferenceCandidates(['Alternate Art', 'SPR']);
    expect(emptyRefs).toEqual([]);

    const missing = await loadDbsReferenceBase64('does_not_exist.png');
    expect(missing).toBeNull();
  });

  it('formats DBS rarity and parallel pills cleanly', () => {
    expect(
      formatDbsRarityPill({rarity: 'SR', finish: 'foil', hintText: 'Alternate Art ★'}),
    ).toBe('Alt-Art • SR');
    expect(formatDbsRarityPill({rarity: 'SCR', finish: 'foil'})).toBe('SCR');
    expect(
      formatDbsRarityPill({rarity: 'R', finish: 'foil', hintText: 'Box Topper'}),
    ).toBe('Parallel • Box Topper • R');
  });

  it('short-circuits Pass 2 on exact high-confidence matches and attaches <= 5 refs when uncertain', async () => {
    expect(
      shouldAttachDbsReferencesInPass2({
        confidence: 0.94,
        rarity: 'SR',
        finish: 'normal',
        needsFinishReview: false,
        candidateRarities: ['SR'],
        candidateFinishes: ['normal'],
      }),
    ).toBe(false);

    expect(
      shouldAttachDbsReferencesInPass2({
        confidence: 0.72,
        rarity: 'SR',
        finish: 'unknown',
        needsFinishReview: true,
        sanityCheckReason: 'Uncertain Alt-Art vs Standard',
      }),
    ).toBe(true);

    let invokerCalled = false;
    const shortCircuited = await runSideBySideVisualChoicePass2({
      scanCrops: [
        {region: 'full', mimeType: 'image/webp', base64Data: 'AAAA', byteLength: 4},
      ],
      game: 'Dragon Ball Super',
      cardName: 'Son Goku',
      pass1Confidence: 0.95,
      pass1Rarity: 'SR',
      pass1Finish: 'normal',
      needsFinishReview: false,
      candidates: [
        {
          cardName: 'Son Goku',
          setCode: 'FB01-001',
          setName: 'Awakened Pulse',
          collectorNumber: 'FB01-001',
          rarity: 'SR',
          finish: 'normal',
          marketPrice: null,
          source: 'catalog',
          language: 'EN',
          year: 2024,
        },
      ],
      invoker: async () => {
        invokerCalled = true;
        return {
          rawJson: {selectedCandidateIndex: 1, confidence: 0.95, reason: 'ok'},
          usageMetadata: {promptTokenCount: 1, candidatesTokenCount: 1, thoughtsTokenCount: 0},
        };
      },
    });
    expect(shortCircuited.skippedPass2).toBe(true);
    expect(shortCircuited.selectedIndex).toBe(1);
    expect(invokerCalled).toBe(false);

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dbs-refs-'));
    const refsDir = path.join(tmpRoot, 'references');
    await fs.mkdir(refsDir, {recursive: true});
    await fs.copyFile(
      path.join(process.cwd(), 'public', 'assets', 'dbs-references', 'references_index.csv'),
      path.join(tmpRoot, 'references_index.csv'),
    );
    for (const file of [
      'standard.png',
      'alternate_art.png',
      'spr.png',
      'scr.png',
      'foil_parallel.png',
    ]) {
      await fs.writeFile(path.join(refsDir, file), TINY_PNG_BYTES);
    }

    try {
      let capturedLabels: string[] = [];
      let capturedPrompt = '';
      await runSideBySideVisualChoicePass2({
        scanCrops: [
          {region: 'full', mimeType: 'image/webp', base64Data: 'AAAA', byteLength: 4},
        ],
        game: 'Dragon Ball Super',
        cardName: 'Son Goku',
        pass1Confidence: 0.68,
        pass1Rarity: 'SR',
        pass1Finish: 'unknown',
        needsFinishReview: true,
        sanityCheckReason: 'Uncertain Alt-Art vs Standard',
        dbsReferencesDir: refsDir,
        candidates: [
          {
            cardName: 'Son Goku',
            setCode: 'FB01-001',
            setName: 'Awakened Pulse',
            collectorNumber: 'FB01-001',
            rarity: 'SR',
            finish: 'normal',
            marketPrice: null,
            source: 'catalog',
            language: 'EN',
            year: 2024,
          },
          {
            cardName: 'Son Goku (Alternate Art)',
            setCode: 'FB01-001',
            setName: 'Awakened Pulse',
            collectorNumber: 'FB01-001',
            rarity: 'SR',
            finish: 'foil',
            marketPrice: null,
            source: 'catalog',
            language: 'EN',
            year: 2024,
          },
        ],
        invoker: async (req) => {
          capturedLabels = req.parts.map((p) => p.label ?? '');
          capturedPrompt = req.userPrompt;
          return {
            rawJson: {
              selectedCandidateIndex: 2,
              confidence: 0.91,
              reason: 'Matched Alternate Art star cue',
            },
            usageMetadata: {promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 0},
          };
        },
      });

      const dbsRefLabels = capturedLabels.filter((l) => l.startsWith('DBS_REF_'));
      expect(dbsRefLabels.length).toBeGreaterThan(0);
      expect(dbsRefLabels.length).toBeLessThanOrEqual(5);
      expect(capturedPrompt).toContain('printed card ID');
      expect(capturedPrompt).toContain('rarity code');
    } finally {
      await fs.rm(tmpRoot, {recursive: true, force: true});
    }
  });
});
