import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {runSideBySideVisualChoicePass2} from '@/src/lib/gemini/server';
import {
  findDigimonSetByCode,
  formatDigimonRarityAltArtPill,
  getDigimonReferenceCandidates,
  loadDigimonReferenceBase64,
  normalizeDigimonOcrSkeleton,
  shouldAttachDigimonReferencesInPass2,
  shouldShortCircuitDigimonPass2,
} from '@/src/lib/scanning/digimonReferences';

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

describe('Digimon Local References & Pass 2 Alt-Art / Card Number Matching', () => {
  it('1. resolves set prefix from card numbers and normalizes OCR lookalikes (O/0, I/1/l, S/5, B/8)', () => {
    expect(findDigimonSetByCode('BT14-012')?.set_code).toBe('BT14');
    expect(findDigimonSetByCode('BT4-016')?.set_code).toBe('BT4');
    expect(findDigimonSetByCode('EX1-001')?.set_code).toBe('EX1');
    expect(findDigimonSetByCode('ST1-001')?.set_code).toBe('ST1');

    // OCR swaps: 8 -> B, l/I -> 1, 5 -> S, 0 -> O
    expect(normalizeDigimonOcrSkeleton('8Tl4')).toBe('BTI4');
    expect(findDigimonSetByCode('8T14-012')?.set_code).toBe('BT14');
    expect(findDigimonSetByCode('BTl4-012')?.set_code).toBe('BT14');
    expect(findDigimonSetByCode('5T1-001')?.set_code).toBe('ST1');
    expect(findDigimonSetByCode('8D01-02')?.set_code).toBe('BD01');
  });

  it('2. formats crisp rarity & alt-art pills and handles empty references folder gracefully', async () => {
    expect(
      formatDigimonRarityAltArtPill({
        rarity: 'SR',
        finish: 'holo',
        hintText: 'Alternate Art parallel',
      }),
    ).toBe('SR • Alt-Art');

    expect(
      formatDigimonRarityAltArtPill({
        rarity: 'Secret Rare',
        hintText: 'Box Topper promo',
      }),
    ).toBe('SEC • Box Topper');

    const emptyRefs = await getDigimonReferenceCandidates(['Alternate Art']);
    expect(emptyRefs).toEqual([]);

    const missing = await loadDigimonReferenceBase64('missing_ref.png');
    expect(missing).toBeNull();
  });

  it('3. short-circuits Pass 2 on exact high-confidence cardNumber + variant match', async () => {
    const bypass = shouldShortCircuitDigimonPass2({
      pass1Confidence: 0.94,
      pass1CardNumber: 'BT14-012',
      pass1Variant: 'Standard',
      candidates: [
        {
          cardName: 'Agumon',
          setCode: 'BT14',
          setName: 'BT14',
          collectorNumber: 'BT14-012',
          rarity: 'SR',
          finish: 'Standard',
        },
      ],
    });
    expect(bypass.shortCircuit).toBe(true);
    expect(bypass.selectedIndex).toBe(1);

    let invokerCalled = false;
    const res = await runSideBySideVisualChoicePass2({
      scanCrops: [{region: 'full', mimeType: 'image/webp', base64Data: 'AAAA', byteLength: 4}],
      game: 'Digimon',
      cardName: 'Agumon',
      pass1Confidence: 0.95,
      pass1CardNumber: 'BT14-012',
      pass1Variant: 'Standard',
      candidates: [
        {
          cardName: 'Agumon',
          setCode: 'BT14',
          setName: 'BT14',
          collectorNumber: 'BT14-012',
          rarity: 'SR',
          finish: 'Standard',
          marketPrice: null,
          source: 'catalog',
          language: 'EN',
          year: 2023,
        },
      ],
      invoker: async () => {
        invokerCalled = true;
        return {
          rawJson: {selectedCandidateIndex: 1, confidence: 0.95, reason: 'Called'},
          usageMetadata: {promptTokenCount: 1, candidatesTokenCount: 1, thoughtsTokenCount: 0},
        };
      },
    });
    expect(invokerCalled).toBe(false);
    expect(res.skippedPass2).toBe(true);
    expect(res.selectedCandidate?.collectorNumber).toBe('BT14-012');
  });

  it('4. attaches <= 5 reference crops only when Alt-Art vs. Standard is uncertain', async () => {
    expect(
      shouldAttachDigimonReferencesInPass2({
        confidence: 0.92,
        variant: 'Standard',
        candidateVariants: ['Standard'],
      }),
    ).toBe(false);

    expect(
      shouldAttachDigimonReferencesInPass2({
        confidence: 0.72,
        variant: 'Standard',
        sanityCheckReason: 'Uncertain between Standard and Alternate Art',
        candidateVariants: ['Standard', 'Alternate Art'],
      }),
    ).toBe(true);

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'digimon-refs-'));
    const refsDir = path.join(tmpRoot, 'references');
    await fs.mkdir(refsDir, {recursive: true});
    await fs.copyFile(
      path.join(process.cwd(), 'public', 'assets', 'digimon-references', 'references_index.csv'),
      path.join(tmpRoot, 'references_index.csv'),
    );
    for (const file of [
      'standard.png',
      'alternate_art.png',
      'box_topper.png',
      'foil_textured.png',
    ]) {
      await fs.writeFile(path.join(refsDir, file), TINY_PNG_BYTES);
    }

    try {
      let capturedLabels: string[] = [];
      await runSideBySideVisualChoicePass2({
        scanCrops: [{region: 'full', mimeType: 'image/webp', base64Data: 'AAAA', byteLength: 4}],
        game: 'Digimon',
        cardName: 'WarGreymon',
        pass1Confidence: 0.7,
        pass1CardNumber: 'BT14-101',
        pass1Variant: 'Standard',
        sanityCheckReason: 'Uncertain between Standard and Alternate Art',
        digimonReferencesDir: refsDir,
        candidates: [
          {
            cardName: 'WarGreymon',
            setCode: 'BT14',
            setName: 'BT14',
            collectorNumber: 'BT14-101',
            rarity: 'SEC',
            finish: 'Standard',
            marketPrice: null,
            source: 'catalog',
            language: 'EN',
            year: 2023,
          },
          {
            cardName: 'WarGreymon (Alt Art)',
            setCode: 'BT14',
            setName: 'BT14',
            collectorNumber: 'BT14-101',
            rarity: 'SEC',
            finish: 'Alternate Art',
            marketPrice: null,
            source: 'catalog',
            language: 'EN',
            year: 2023,
          },
        ],
        invoker: async (req) => {
          capturedLabels = req.parts.map((p) => p.label ?? '');
          return {
            rawJson: {selectedCandidateIndex: 2, confidence: 0.91, reason: 'Matched Alt-Art'},
            usageMetadata: {promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 0},
          };
        },
      });
      const digimonRefLabels = capturedLabels.filter((l) => l.startsWith('DIGIMON_REF_'));
      expect(digimonRefLabels.length).toBeGreaterThan(0);
      expect(digimonRefLabels.length).toBeLessThanOrEqual(5);
    } finally {
      await fs.rm(tmpRoot, {recursive: true, force: true});
    }
  });
});
