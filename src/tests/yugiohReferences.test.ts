import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {runSideBySideVisualChoicePass2} from '@/src/lib/gemini/server';
import {
  findYugiohSetByCode,
  formatYugiohRarityEditionPill,
  getYugiohRarityReferenceCandidates,
  loadYugiohReferenceBase64,
  shouldAttachYugiohReferencesInPass2,
} from '@/src/lib/scanning/yugiohReferences';

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

describe('Yu-Gi-Oh! Local References & Pass 2 Foil/Edition Matching', () => {
  it('1. resolves set prefix from full card codes and normalizes OCR lookalikes', () => {
    const lob = findYugiohSetByCode('LOB-EN005');
    expect(lob?.set_code).toBe('LOB');
    expect(lob?.set_name).toMatch(/Legend of Blue Eyes White Dragon/i);

    const ocrLob = findYugiohSetByCode('L0B-EN005');
    expect(ocrLob?.set_code).toBe('LOB');
    expect(ocrLob?.set_name).toBe(lob?.set_name);

    const ocrSdy = findYugiohSetByCode('5DY-046');
    expect(ocrSdy?.set_code).toBe('SDY');
  });

  it('2. formats crisp rarity/edition pills (e.g., 1st Ed • Ultra)', () => {
    expect(
      formatYugiohRarityEditionPill({
        rarity: 'Ultra Rare',
        edition: '1st Edition',
      }),
    ).toBe('1st Ed • Ultra');

    expect(
      formatYugiohRarityEditionPill({
        rarity: 'Quarter Century Secret Rare',
        hintText: 'Limited Edition stamp detected',
      }),
    ).toBe('Limited Ed • QCR');
  });

  it('3. handles empty references/ folder gracefully without failing', async () => {
    const emptyRefs = await getYugiohRarityReferenceCandidates(['Ultra Rare']);
    expect(emptyRefs).toEqual([]);

    const missing = await loadYugiohReferenceBase64('does_not_exist.png');
    expect(missing).toBeNull();
  });

  it('4. skips reference attachments on high-confidence Pass 1 and attaches <= 5 on foil ties', async () => {
    expect(
      shouldAttachYugiohReferencesInPass2({
        confidence: 0.94,
        rarity: 'Ultra Rare',
        sanityCheckReason: null,
        candidateRarities: ['Ultra Rare'],
      }),
    ).toBe(false);

    expect(
      shouldAttachYugiohReferencesInPass2({
        confidence: 0.68,
        rarity: 'Super Rare',
        sanityCheckReason: 'Low confidence between Super Rare and Ultra Rare foil',
        candidateRarities: ['Super Rare', 'Ultra Rare'],
      }),
    ).toBe(true);

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ygo-refs-'));
    const refsDir = path.join(tmpRoot, 'references');
    await fs.mkdir(refsDir, {recursive: true});
    await fs.copyFile(
      path.join(process.cwd(), 'public', 'assets', 'yugioh-references', 'references_index.csv'),
      path.join(tmpRoot, 'references_index.csv'),
    );
    for (const file of [
      'super_rare.png',
      'ultra_rare.png',
      'secret_rare.png',
      'qcr_starlight_rare.png',
      'ghost_rare.png',
      'edition_1st.png',
    ]) {
      await fs.writeFile(path.join(refsDir, file), TINY_PNG_BYTES);
    }

    try {
      let capturedLabelsConfident: string[] = [];
      await runSideBySideVisualChoicePass2({
        scanCrops: [
          {
            region: 'full',
            mimeType: 'image/webp',
            base64Data: 'AAAA',
            byteLength: 4,
          },
        ],
        game: 'Yu-Gi-Oh!',
        cardName: 'Blue-Eyes White Dragon',
        pass1Confidence: 0.95,
        pass1Rarity: 'Ultra Rare',
        yugiohReferencesDir: refsDir,
        candidates: [
          {
            cardName: 'Blue-Eyes White Dragon',
            setCode: 'LOB-EN001',
            setName: 'Legend of Blue Eyes White Dragon',
            collectorNumber: 'LOB-EN001',
            rarity: 'Ultra Rare',
            finish: 'holo',
            marketPrice: null,
            source: 'catalog',
            language: 'EN',
            year: 2002,
          },
        ],
        invoker: async (req) => {
          capturedLabelsConfident = req.parts.map((p) => p.label ?? '');
          return {
            rawJson: {
              selectedCandidateIndex: 1,
              confidence: 0.96,
              reason: 'Matched LOB-EN001',
            },
            usageMetadata: {promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 0},
          };
        },
      });
      expect(capturedLabelsConfident.some((l) => l.endsWith('_REFERENCE'))).toBe(false);

      let capturedLabelsTie: string[] = [];
      await runSideBySideVisualChoicePass2({
        scanCrops: [
          {
            region: 'full',
            mimeType: 'image/webp',
            base64Data: 'AAAA',
            byteLength: 4,
          },
        ],
        game: 'Yu-Gi-Oh!',
        cardName: 'Dark Magician',
        pass1Confidence: 0.65,
        pass1Rarity: 'Super Rare',
        sanityCheckReason: 'Tie between Super Rare and Ultra Rare foil',
        yugiohReferencesDir: refsDir,
        candidates: [
          {
            cardName: 'Dark Magician',
            setCode: 'SDY-006',
            setName: 'Starter Deck: Yugi',
            collectorNumber: 'SDY-006',
            rarity: 'Ultra Rare',
            finish: 'holo',
            marketPrice: null,
            source: 'catalog',
            language: 'EN',
            year: 2002,
          },
          {
            cardName: 'Dark Magician',
            setCode: 'SDY-006',
            setName: 'Starter Deck: Yugi',
            collectorNumber: 'SDY-006',
            rarity: 'Super Rare',
            finish: 'holo',
            marketPrice: null,
            source: 'catalog',
            language: 'EN',
            year: 2002,
          },
        ],
        invoker: async (req) => {
          capturedLabelsTie = req.parts.map((p) => p.label ?? '');
          return {
            rawJson: {
              selectedCandidateIndex: 1,
              confidence: 0.9,
              reason: 'Gold foil name confirms Ultra Rare',
            },
            usageMetadata: {promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 0},
          };
        },
      });
      const refLabels = capturedLabelsTie.filter((l) => l.endsWith('_REFERENCE'));
      expect(refLabels.length).toBeGreaterThan(0);
      expect(refLabels.length).toBeLessThanOrEqual(5);
    } finally {
      await fs.rm(tmpRoot, {recursive: true, force: true});
    }
  });
});
