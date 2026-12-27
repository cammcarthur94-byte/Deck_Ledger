import {describe, expect, it} from 'vitest';
import {createDemoWorkspace} from '@/src/lib/demoData';
import {
  buildSlotPreview,
  computeLocationsSummary,
  getExistingRoomSuggestions,
  getLocationStatus,
  getNextOpenSlotDisplay,
  planDeleteLocationWithReassignment,
  sanitizeSlotPrefix,
  validateLocationDraft,
} from '@/src/lib/locations/helpers';

describe('Storage Boxes & Binders (/locations) helpers', () => {
  it('sanitizes short slot labels by trimming spaces and uppercasing', () => {
    expect(sanitizeSlotPrefix('  show 01 ')).toBe('SHOW01');
    expect(sanitizeSlotPrefix('blk')).toBe('BLK');
    expect(sanitizeSlotPrefix(' c ')).toBe('C');
  });

  it('builds live slot previews with optional rollover text', () => {
    const basic = buildSlotPreview('c', 500);
    expect(basic.firstSlot).toBe('C-001');
    expect(basic.lastSlot).toBe('C-500');
    expect(basic.fitsCount).toBe(500);
    expect(basic.summaryText).toBe('First slot: C-001 · Last slot: C-500 · Fits 500 cards.');
    expect(basic.rolloverSlot).toBeNull();
    expect(basic.rolloverText).toBeNull();

    const withRollover = buildSlotPreview('C', 500, 'd');
    expect(withRollover.rolloverSlot).toBe('D-001');
    expect(withRollover.rolloverText).toBe('When full, rolls over to D-001.');

    const selfRollover = buildSlotPreview('C', 100, 'C');
    expect(selfRollover.rolloverSlot).toBeNull();
  });

  it('classifies Open, Almost Full (>=85%), and Full (100%) accurately', () => {
    const ws = createDemoWorkspace();
    const locA = ws.storageLocations.find((l) => l.id === 'loc-a')!;
    const locB = ws.storageLocations.find((l) => l.id === 'loc-b')!;

    expect(getLocationStatus(locA).label).toBe('Full');
    expect(getLocationStatus(locA).percent).toBe(100);
    expect(getLocationStatus(locB).label).toBe('Open');

    const almostFull = {...locB, last_sequence_num: 43, max_capacity: 50}; // 86%
    expect(getLocationStatus(almostFull).status).toBe('almost_full');
    expect(getLocationStatus(almostFull).label).toBe('Almost Full');
    expect(getLocationStatus(almostFull).percent).toBe(86);

    expect(getNextOpenSlotDisplay(locB)).toEqual({
      isOverflow: false,
      code: 'B-007',
      label: 'B-007',
    });
    expect(getNextOpenSlotDisplay(locA)).toEqual({
      isOverflow: true,
      code: 'B-001',
      label: 'B-001 (Full — Overflow)',
    });
  });

  it('computes accurate 3-stat summary strip totals and room suggestions', () => {
    const ws = createDemoWorkspace();
    const summary = computeLocationsSummary(ws.storageLocations);
    expect(summary.totalBoxes).toBe(3);
    expect(summary.totalUsed).toBe(74);
    expect(summary.totalCapacity).toBe(600);
    expect(summary.fullCount).toBe(1);

    const rooms = getExistingRoomSuggestions(ws.storageLocations);
    expect(rooms).toContain('Floor Vault');
    expect(rooms).toContain('Backroom');
    expect(rooms).toContain('Show Kit');
  });

  it('blocks lowering Card Limit below current stored cards while allowing prefix edits', () => {
    const ws = createDemoWorkspace();
    const locA = ws.storageLocations.find((l) => l.id === 'loc-a')!; // last_sequence_num = 50

    const tooLow = validateLocationDraft({
      draft: {
        name: locA.name,
        zone: locA.zone,
        prefix: locA.prefix,
        maxCapacity: 40,
        nextPrefix: locA.next_prefix,
      },
      existingLocations: ws.storageLocations,
      editingLocation: locA,
      activeAssignedCardCount: 4,
    });
    expect(tooLow.valid).toBe(false);
    expect(tooLow.capacityError).toContain('50');

    // Editing prefix on a populated box is allowed as long as it does not collide
    const prefixEdit = validateLocationDraft({
      draft: {
        name: locA.name,
        zone: locA.zone,
        prefix: 'CAB-A',
        maxCapacity: 60,
        nextPrefix: 'B',
      },
      existingLocations: ws.storageLocations,
      editingLocation: locA,
      activeAssignedCardCount: 4,
    });
    expect(prefixEdit.valid).toBe(true);
    expect(prefixEdit.prefixError).toBeNull();
    expect(prefixEdit.capacityError).toBeNull();

    // Duplicate prefix against another box is blocked
    const dupPrefix = validateLocationDraft({
      draft: {
        name: 'Duplicate Box',
        zone: 'Backroom',
        prefix: 'B',
        maxCapacity: 100,
        nextPrefix: null,
      },
      existingLocations: ws.storageLocations,
      editingLocation: null,
      activeAssignedCardCount: 0,
    });
    expect(dupPrefix.valid).toBe(false);
    expect(dupPrefix.prefixError).toContain('Singles Cabinet B');
  });

  it('auto-assigns sequential slots in destination box when deleting a populated box', () => {
    const ws = createDemoWorkspace();
    const locA = ws.storageLocations.find((l) => l.id === 'loc-a')!;
    const locB = ws.storageLocations.find((l) => l.id === 'loc-b')!;
    const activeInA = ws.inventoryItems.filter(
      (i) => i.location_id === locA.id && i.status !== 'archived',
    );
    expect(activeInA.length).toBeGreaterThan(0);

    const plan = planDeleteLocationWithReassignment({
      sourceLocation: locA,
      destinationLocationId: locB.id,
      locations: ws.storageLocations,
      inventoryItems: ws.inventoryItems,
    });

    expect(plan.movedCount).toBe(activeInA.length);
    expect(plan.destinationName).toBe(locB.name);
    expect(plan.updatedItems).toHaveLength(activeInA.length);
    expect(plan.updatedItems[0].location_id).toBe(locB.id);
    expect(plan.updatedItems[0].location_slot).toBe('B-007');
    if (activeInA.length > 1) {
      expect(plan.updatedItems[1].location_slot).toBe('B-008');
    }

    const updatedB = plan.updatedLocations.find((l) => l.id === locB.id)!;
    expect(updatedB.last_sequence_num).toBe(locB.last_sequence_num + activeInA.length);
  });
});
