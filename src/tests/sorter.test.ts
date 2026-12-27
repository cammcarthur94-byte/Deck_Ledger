import {describe, expect, it} from 'vitest';
import {
  evaluateSorterRouting,
  generateSorterDeviceToken,
  MANUAL_REVIEW_CHUTE_CODE,
  resolveBinChuteCode,
  sha256HexBrowserSafe,
} from '@/src/lib/sorter/bridge';
import type {SiftBin, SiftRule} from '@/src/types/domain';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const NOW = '2026-12-26T16:00:00.000Z';

const BINS: SiftBin[] = [
  {
    id: 'bin-high',
    org_id: ORG_ID,
    rule_set_id: 'rs-1',
    name: 'High-Value Singles',
    bin_code: 'HV-1',
    sorter_bin_code: 'BIN_1',
    destination_location_id: null,
    is_system_locked: false,
    sort_order: 1,
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: 'bin-bulk',
    org_id: ORG_ID,
    rule_set_id: 'rs-1',
    name: 'Bulk / Low Value',
    bin_code: 'BLK-2',
    sorter_bin_code: 'BIN_2',
    destination_location_id: null,
    is_system_locked: false,
    sort_order: 2,
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: 'bin-manual',
    org_id: ORG_ID,
    rule_set_id: 'rs-1',
    name: 'Manual Review',
    bin_code: 'REV',
    sorter_bin_code: 'BIN_MANUAL',
    destination_location_id: null,
    is_system_locked: true,
    sort_order: 99,
    created_at: NOW,
    updated_at: NOW,
  },
];

const RULES: SiftRule[] = [
  {
    id: 'rule-1',
    org_id: ORG_ID,
    rule_set_id: 'rs-1',
    name: 'High Value >= $20',
    priority: 10,
    target_bin_id: 'bin-high',
    category: null,
    min_market_price: 20,
    max_market_price: null,
    condition_in: null,
    is_foil: null,
    action: 'route_to_bin',
    is_active: true,
    conditions: [{field: 'market_price', operator: 'gte', value: 20}],
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: 'rule-2',
    org_id: ORG_ID,
    rule_set_id: 'rs-1',
    name: 'Bulk < $20',
    priority: 20,
    target_bin_id: 'bin-bulk',
    category: null,
    min_market_price: null,
    max_market_price: 19.99,
    condition_in: null,
    is_foil: null,
    action: 'bulk_box',
    is_active: true,
    conditions: [{field: 'market_price', operator: 'lte', value: 19.99}],
    created_at: NOW,
    updated_at: NOW,
  },
];

describe('Physical Sorter & USB Camera Bridge', () => {
  it('generates prefixed device tokens and deterministic SHA-256 hashes', async () => {
    const token = generateSorterDeviceToken();
    expect(token.startsWith('dl_srt_')).toBe(true);
    const hashA = await sha256HexBrowserSafe(token);
    const hashB = await sha256HexBrowserSafe(token);
    expect(hashA).toHaveLength(64);
    expect(hashA).toBe(hashB);
  });

  it('routes high-confidence cards deterministically to BIN_1 / BIN_2', () => {
    const result = evaluateSorterRouting({
      scanItemId: 'scan-1',
      scan: {
        game: 'Magic: The Gathering',
        cardName: 'The One Ring',
        setName: 'Tales of Middle-earth',
        setCode: 'LTR',
        collectorNumber: '246',
        rarity: 'Mythic',
        finish: 'holo',
        conditionEstimate: 'NM',
        imageQuality: 'good',
        confidence: 0.94,
        estimatedPrice: 85,
      },
      rules: RULES,
      bins: BINS,
    });

    expect(result.needsReview).toBe(false);
    expect(result.binCode).toBe('BIN_1');
    expect(result.binName).toBe('High-Value Singles');
  });

  it('always locks uncertain, unknown-finish, or blurry cards to BIN_MANUAL', () => {
    const lowConfidence = evaluateSorterRouting({
      scanItemId: 'scan-low',
      scan: {
        game: 'Pokémon TCG',
        cardName: 'Charizard ex',
        setName: '151',
        setCode: 'MEW',
        collectorNumber: '199/165',
        rarity: 'SIR',
        finish: 'holo',
        conditionEstimate: 'NM',
        imageQuality: 'good',
        confidence: 0.62,
        estimatedPrice: 120,
      },
      rules: RULES,
      bins: BINS,
    });
    expect(lowConfidence.needsReview).toBe(true);
    expect(lowConfidence.binCode).toBe(MANUAL_REVIEW_CHUTE_CODE);

    const unknownFinish = evaluateSorterRouting({
      scanItemId: 'scan-finish',
      scan: {
        game: 'Pokémon TCG',
        cardName: 'Pikachu',
        setName: '151',
        setCode: 'MEW',
        collectorNumber: '025/165',
        rarity: 'Common',
        finish: 'unknown',
        conditionEstimate: 'NM',
        imageQuality: 'good',
        confidence: 0.96,
        estimatedPrice: 2,
      },
      rules: RULES,
      bins: BINS,
    });
    expect(unknownFinish.needsReview).toBe(true);
    expect(unknownFinish.binCode).toBe(MANUAL_REVIEW_CHUTE_CODE);
    expect(resolveBinChuteCode(BINS[2])).toBe(MANUAL_REVIEW_CHUTE_CODE);
  });
});
