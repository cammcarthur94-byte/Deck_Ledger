import {describe, expect, it} from 'vitest';
import {
  calculateBuylistOffer,
  commitBuylistSessionToInventory,
  computeBuylistSessionRollup,
  DEFAULT_CONDITION_MULTIPLIERS,
  exportBuylistReceiptCsv,
  matchBuylistRule,
  recalculateBuylistItems,
  resolvePerUnitPurchaseCost,
} from '@/src/lib/buylist/payouts';
import type {
  BuylistItem,
  BuylistPayoutRule,
  BuylistSession,
  InventoryItem,
  StorageLocation,
} from '@/src/types/domain';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const NOW = '2026-12-26T16:00:00.000Z';

function makeRule(overrides: Partial<BuylistPayoutRule> = {}): BuylistPayoutRule {
  return {
    id: overrides.id ?? 'rule-global',
    org_id: ORG_ID,
    name: overrides.name ?? 'Default Global Rule',
    priority: overrides.priority ?? 100,
    game: overrides.game ?? null,
    min_market_price: overrides.min_market_price ?? null,
    max_market_price: overrides.max_market_price ?? null,
    cash_pct: overrides.cash_pct ?? 50,
    credit_pct: overrides.credit_pct ?? 65,
    condition_multipliers: overrides.condition_multipliers ?? {...DEFAULT_CONDITION_MULTIPLIERS},
    min_payout: overrides.min_payout ?? 0,
    is_active: overrides.is_active ?? true,
    created_at: NOW,
    updated_at: NOW,
  };
}

function makeItem(overrides: Partial<BuylistItem> = {}): BuylistItem {
  return {
    id: overrides.id ?? 'bli-1',
    org_id: ORG_ID,
    session_id: overrides.session_id ?? 'bls-1',
    game: overrides.game ?? 'Magic: The Gathering',
    card_name: overrides.card_name ?? 'Sheoldred, the Apocalypse',
    set_name: overrides.set_name ?? 'Dominaria United',
    set_code: overrides.set_code ?? 'DMU',
    collector_number: overrides.collector_number ?? '107',
    rarity: overrides.rarity ?? 'Mythic Rare',
    finish: overrides.finish ?? 'Regular',
    condition: overrides.condition ?? 'NM',
    quantity: overrides.quantity ?? 1,
    market_price: overrides.market_price !== undefined ? overrides.market_price : 100,
    cash_offer: overrides.cash_offer !== undefined ? overrides.cash_offer : 50,
    credit_offer: overrides.credit_offer !== undefined ? overrides.credit_offer : 65,
    manual_offer_override: overrides.manual_offer_override ?? false,
    status: overrides.status ?? 'accepted',
    scan_item_id: overrides.scan_item_id ?? null,
    inventory_item_id: overrides.inventory_item_id ?? null,
    created_at: NOW,
    updated_at: NOW,
  };
}

function makeSession(overrides: Partial<BuylistSession> = {}): BuylistSession {
  return {
    id: overrides.id ?? 'bls-1',
    org_id: ORG_ID,
    reference_code: overrides.reference_code ?? 'BL-1042',
    customer_name: overrides.customer_name ?? 'Jordan Park',
    customer_email: overrides.customer_email ?? 'jordan@example.com',
    payout_type: overrides.payout_type ?? 'cash',
    status: overrides.status ?? 'quoted',
    total_market_value: overrides.total_market_value ?? 0,
    total_cash_offer: overrides.total_cash_offer ?? 0,
    total_credit_offer: overrides.total_credit_offer ?? 0,
    final_payout_amount: overrides.final_payout_amount ?? 0,
    split_cash_amount: overrides.split_cash_amount !== undefined ? overrides.split_cash_amount : null,
    notes: overrides.notes ?? '',
    accepted_at: overrides.accepted_at ?? null,
    created_at: NOW,
    updated_at: NOW,
  };
}

function makeLocation(overrides: Partial<StorageLocation> = {}): StorageLocation {
  return {
    id: overrides.id ?? 'loc-binder',
    org_id: ORG_ID,
    name: overrides.name ?? 'Counter Trade-In Binder',
    zone: overrides.zone ?? 'Front Desk',
    prefix: overrides.prefix ?? 'TB',
    last_sequence_num: overrides.last_sequence_num ?? 4,
    max_capacity: overrides.max_capacity ?? 200,
    next_prefix: overrides.next_prefix ?? null,
    is_active: overrides.is_active ?? true,
    created_at: NOW,
    updated_at: NOW,
  };
}

describe('Buylist & Trade-In Payout Engine', () => {
  it('matches payout rules by priority with game-specific rules beating global fallbacks', () => {
    const globalHighPriority = makeRule({
      id: 'rule-global',
      name: 'Global Standard',
      priority: 10,
      game: null,
      cash_pct: 50,
      credit_pct: 65,
    });
    const pokemonSpecific = makeRule({
      id: 'rule-pkmn-chase',
      name: 'Pokémon $50+ Chase',
      priority: 25,
      game: 'Pokémon TCG',
      min_market_price: 50,
      max_market_price: null,
      cash_pct: 60,
      credit_pct: 75,
    });
    const inactivePokemon = makeRule({
      id: 'rule-pkmn-inactive',
      name: 'Inactive Pokémon Rule',
      priority: 1,
      game: 'Pokémon TCG',
      cash_pct: 80,
      credit_pct: 90,
      is_active: false,
    });

    const matchedPkmn = matchBuylistRule('Pokémon TCG', 120, [
      globalHighPriority,
      pokemonSpecific,
      inactivePokemon,
    ]);
    expect(matchedPkmn?.id).toBe('rule-pkmn-chase');

    const matchedMtg = matchBuylistRule('Magic: The Gathering', 120, [
      globalHighPriority,
      pokemonSpecific,
      inactivePokemon,
    ]);
    expect(matchedMtg?.id).toBe('rule-global');
  });

  it('applies condition multipliers accurately (NM, LP, MP, HP, DMG) with clean two-decimal rounding', () => {
    const rule = makeRule({
      id: 'rule-std',
      cash_pct: 50,
      credit_pct: 65,
      condition_multipliers: {NM: 1.0, LP: 0.85, MP: 0.7, HP: 0.5, DMG: 0.25},
    });

    const nm = calculateBuylistOffer(
      {game: 'Magic: The Gathering', marketPrice: 33.33, condition: 'NM'},
      [rule],
    );
    const lp = calculateBuylistOffer(
      {game: 'Magic: The Gathering', marketPrice: 33.33, condition: 'LP'},
      [rule],
    );
    const mp = calculateBuylistOffer(
      {game: 'Magic: The Gathering', marketPrice: 33.33, condition: 'MP'},
      [rule],
    );
    const hp = calculateBuylistOffer(
      {game: 'Magic: The Gathering', marketPrice: 33.33, condition: 'HP'},
      [rule],
    );
    const dmg = calculateBuylistOffer(
      {game: 'Magic: The Gathering', marketPrice: 33.33, condition: 'DMG'},
      [rule],
    );

    expect(nm.unitCashOffer).toBe(16.67);
    expect(nm.unitCreditOffer).toBe(21.66);
    expect(lp.unitCashOffer).toBe(14.17);
    expect(lp.unitCreditOffer).toBe(18.41);
    expect(mp.unitCashOffer).toBe(11.67);
    expect(mp.unitCreditOffer).toBe(15.17);
    expect(hp.unitCashOffer).toBe(8.33);
    expect(hp.unitCreditOffer).toBe(10.83);
    expect(dmg.unitCashOffer).toBe(4.17);
    expect(dmg.unitCreditOffer).toBe(5.42);
  });

  it('returns null offers and needsManualPrice when marketPrice is null or 0 (never $0.00)', () => {
    const rule = makeRule();
    const missing = calculateBuylistOffer(
      {game: 'Pokémon TCG', marketPrice: null, condition: 'NM'},
      [rule],
    );
    expect(missing.unitCashOffer).toBeNull();
    expect(missing.unitCreditOffer).toBeNull();
    expect(missing.needsManualPrice).toBe(true);

    const zero = calculateBuylistOffer(
      {game: 'Pokémon TCG', marketPrice: 0, condition: 'LP'},
      [rule],
    );
    expect(zero.unitCashOffer).toBeNull();
    expect(zero.unitCreditOffer).toBeNull();
    expect(zero.needsManualPrice).toBe(true);
  });

  it('protects hand-edited offers when manual_offer_override is true during rule recalculation', () => {
    const updatedRules = [makeRule({cash_pct: 40, credit_pct: 55})];
    const autoItem = makeItem({
      id: 'bli-auto',
      market_price: 100,
      cash_offer: 50,
      credit_offer: 65,
      manual_offer_override: false,
    });
    const lockedItem = makeItem({
      id: 'bli-locked',
      market_price: 100,
      cash_offer: 72.5,
      credit_offer: 85.0,
      manual_offer_override: true,
    });

    const recalced = recalculateBuylistItems([autoItem, lockedItem], updatedRules);
    expect(recalced[0].cash_offer).toBe(40);
    expect(recalced[0].credit_offer).toBe(55);
    expect(recalced[1].cash_offer).toBe(72.5);
    expect(recalced[1].credit_offer).toBe(85.0);
    expect(recalced[1].manual_offer_override).toBe(true);
  });

  it('commits accepted items with exact per-unit purchase_cost (including split weighted blend), skips declined items, and blocks double-commit', () => {
    const location = makeLocation();
    const acceptedA = makeItem({
      id: 'bli-acc-1',
      card_name: 'Umbreon VMAX',
      set_name: 'Evolving Skies',
      set_code: 'EVS',
      collector_number: '215',
      quantity: 2,
      market_price: 100,
      cash_offer: 50,
      credit_offer: 70,
      status: 'accepted',
    });
    const declinedB = makeItem({
      id: 'bli-dec-2',
      card_name: 'Damaged Bulk Common',
      quantity: 1,
      market_price: 1,
      cash_offer: 0.25,
      credit_offer: 0.35,
      status: 'declined',
    });

    // Split session: total cash = 100 (2 * 50), split_cash_amount = 40 -> 40% cash / 60% credit
    // Per-unit blended purchase cost = 50 * 0.4 + 70 * 0.6 = 20 + 42 = 62.00
    const session = makeSession({
      payout_type: 'split',
      split_cash_amount: 40,
      status: 'quoted',
    });

    const rollup = computeBuylistSessionRollup([acceptedA, declinedB], 'split', 40);
    expect(rollup.splitCashShare).toBeCloseTo(0.4, 4);
    expect(rollup.finalPayoutAmount).toBe(124); // 40 cash + 0.6 * 140 credit = 124
    expect(resolvePerUnitPurchaseCost(acceptedA, 'split', rollup.splitCashShare)).toBe(62);

    const existingInv: InventoryItem[] = [];
    const committed = commitBuylistSessionToInventory({
      session,
      sessionItems: [acceptedA, declinedB],
      inventoryItems: existingInv,
      storageLocations: [location],
      orgId: ORG_ID,
      actorLabel: 'Counter Staff',
      locationMode: 'chosen_location',
      targetLocationId: location.id,
      nowIso: NOW,
    });

    expect(committed.committedLineCount).toBe(1);
    expect(committed.committedUnitCount).toBe(2);
    expect(committed.upsertedInventoryItems).toHaveLength(1);
    expect(committed.upsertedInventoryItems[0].title).toBe('Umbreon VMAX');
    expect(committed.upsertedInventoryItems[0].purchase_cost).toBe(62);
    expect(committed.upsertedInventoryItems[0].cost_basis).toBe(62);
    expect(committed.upsertedInventoryItems[0].location_id).toBe(location.id);
    expect(committed.upsertedInventoryItems[0].location_slot).toBe('TB-BIN');
    expect(committed.updatedSession.status).toBe('accepted');
    expect(committed.updatedSession.accepted_at).toBe(NOW);
    expect(committed.activityEntry.summary).toContain('BL-1042');

    // Verify auto_slot mode allocates next sequential cabinet slot (TB-005)
    const autoSlotCommitted = commitBuylistSessionToInventory({
      session: makeSession({id: 'bls-2', reference_code: 'BL-1043', payout_type: 'cash'}),
      sessionItems: [makeItem({id: 'bli-auto-slot', session_id: 'bls-2', status: 'accepted'})],
      inventoryItems: [],
      storageLocations: [location],
      orgId: ORG_ID,
      actorLabel: 'Counter Staff',
      locationMode: 'auto_slot',
      targetLocationId: location.id,
      nowIso: NOW,
    });
    expect(autoSlotCommitted.upsertedInventoryItems[0].location_slot).toBe('TB-005');

    // Declined item must never get an inventory_item_id
    const declinedAfter = committed.updatedSessionItems.find((i) => i.id === 'bli-dec-2');
    expect(declinedAfter?.inventory_item_id).toBeNull();

    // CSV receipt export stays clean and formula-safe
    const csv = exportBuylistReceiptCsv(committed.updatedSession, committed.updatedSessionItems);
    expect(csv).toContain('BL-1042');
    expect(csv).toContain('Umbreon VMAX');
    expect(csv).toContain(',accepted');
    expect(csv).toContain(',declined');

    // Blocking double-commit on already-accepted session
    expect(() =>
      commitBuylistSessionToInventory({
        session: committed.updatedSession,
        sessionItems: committed.updatedSessionItems,
        inventoryItems: committed.upsertedInventoryItems,
        storageLocations: committed.updatedLocations,
        orgId: ORG_ID,
        actorLabel: 'Counter Staff',
        locationMode: 'chosen_location',
        targetLocationId: location.id,
        nowIso: NOW,
      }),
    ).toThrow(/already been completed/i);
  });
});
