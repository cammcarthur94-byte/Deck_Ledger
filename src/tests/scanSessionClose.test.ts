import {describe, expect, it} from 'vitest';
import {
  closeSessionModel,
  dismissUnaddedSessionItems,
  evaluatePostCommitSessionState,
  formatDefaultSessionName,
  formatSessionDisplayName,
  getClosedSessions,
  getOpenSessions,
  partitionOpenSessions,
  reopenSessionModel,
} from '@/src/lib/scanning/sessions';
import type {ScanItem, ScanSession} from '@/src/types/domain';

function makeSession(overrides: Partial<ScanSession> = {}): ScanSession {
  const now = '2026-12-26T10:00:00.000Z';
  return {
    id: 'sess-test-1',
    org_id: 'org-1',
    created_by: null,
    name: 'Dec 26 Counter Stack',
    mode: 'scan',
    rule_set_id: null,
    is_active: true,
    status: 'open',
    closed_at: null,
    close_reason: null,
    total_scanned: 3,
    mobile_token_hash: 'qr-hash-abc123',
    mobile_token_expires_at: '2026-12-27T10:00:00.000Z',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeScanItem(id: string, overrides: Partial<ScanItem> = {}): ScanItem {
  const now = '2026-12-26T10:00:00.000Z';
  return {
    id,
    org_id: 'org-1',
    session_id: 'sess-test-1',
    inventory_item_id: null,
    assigned_bin_id: null,
    category: 'Pokémon',
    title: `Card ${id}`,
    set_name: 'Prismatic Evolutions',
    card_number: '001',
    condition: 'NM',
    confidence: 0.95,
    status: 'confirmed',
    estimated_price: 12.5,
    raw_ai_payload: {finish: 'holo'},
    image_url: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

describe('Scan session close & lifecycle behavior', () => {
  it('1. Adding some cards keeps the session open with accurate remaining counts', () => {
    const session = makeSession();
    const items = [
      makeScanItem('item-1'),
      makeScanItem('item-2'),
      makeScanItem('item-3', {status: 'manual_review', confidence: 0.62}),
    ];

    const evaluation = evaluatePostCommitSessionState({
      session,
      sessionItems: items,
      committedItemIds: ['item-1', 'item-2'],
      processedCount: 3,
      nowIso: '2026-12-26T11:00:00.000Z',
    });

    expect(evaluation.shouldAutoClose).toBe(false);
    expect(evaluation.remainingUnaddedCount).toBe(1);
    expect(evaluation.updatedSession.status).toBe('open');
    expect(evaluation.updatedSession.is_active).toBe(true);
    expect(evaluation.updatedSession.closed_at).toBeNull();
    expect(evaluation.updatedSession.close_reason).toBeNull();
    expect(getOpenSessions([evaluation.updatedSession])).toHaveLength(1);
  });

  it('2. Adding all remaining cards auto-closes the session with status=closed, close_reason=completed, and sets closed_at', () => {
    const session = makeSession();
    const items = [
      makeScanItem('item-1', {status: 'committed'}),
      makeScanItem('item-2'),
    ];
    const closedAt = '2026-12-26T11:30:00.000Z';

    const evaluation = evaluatePostCommitSessionState({
      session,
      sessionItems: items,
      committedItemIds: ['item-2'],
      processedCount: 2,
      nowIso: closedAt,
    });

    expect(evaluation.shouldAutoClose).toBe(true);
    expect(evaluation.remainingUnaddedCount).toBe(0);
    expect(evaluation.updatedSession.status).toBe('closed');
    expect(evaluation.updatedSession.is_active).toBe(false);
    expect(evaluation.updatedSession.close_reason).toBe('completed');
    expect(evaluation.updatedSession.closed_at).toBe(closedAt);
    expect(getOpenSessions([evaluation.updatedSession])).toHaveLength(0);
    expect(getClosedSessions([evaluation.updatedSession])).toHaveLength(1);
  });

  it('3. Manual End Session sets status=closed and close_reason=manual_end, dismisses unadded items, and removes session from open-sessions list', () => {
    const session = makeSession();
    const items = [
      makeScanItem('item-1', {status: 'committed'}),
      makeScanItem('item-2', {status: 'confirmed'}),
      makeScanItem('item-3', {status: 'manual_review', confidence: 0.6}),
    ];
    const nowIso = '2026-12-26T12:00:00.000Z';

    const closed = closeSessionModel(session, 'manual_end', nowIso);
    const dismissed = dismissUnaddedSessionItems(items, session.id, nowIso);

    expect(closed.status).toBe('closed');
    expect(closed.is_active).toBe(false);
    expect(closed.close_reason).toBe('manual_end');
    expect(closed.closed_at).toBe(nowIso);
    expect(getOpenSessions([closed])).toHaveLength(0);
    expect(getClosedSessions([closed])).toHaveLength(1);

    expect(dismissed.map((d) => d.id)).toEqual(['item-2', 'item-3']);
    expect(dismissed.every((d) => d.status === 'dismissed')).toBe(true);
  });

  it('4. Closing a session invalidates its linked mobile QR upload token', () => {
    const session = makeSession({
      mobile_token_hash: 'active-mobile-token-hash',
      mobile_token_expires_at: '2026-12-27T10:00:00.000Z',
    });

    const closedManual = closeSessionModel(
      session,
      'manual_end',
      '2026-12-26T12:15:00.000Z',
    );
    expect(closedManual.mobile_token_hash).toBeNull();
    expect(closedManual.mobile_token_expires_at).toBeNull();

    const evaluatedAuto = evaluatePostCommitSessionState({
      session,
      sessionItems: [makeScanItem('item-1')],
      committedItemIds: ['item-1'],
      processedCount: 1,
      nowIso: '2026-12-26T12:20:00.000Z',
    });
    expect(evaluatedAuto.updatedSession.mobile_token_hash).toBeNull();
    expect(evaluatedAuto.updatedSession.mobile_token_expires_at).toBeNull();
  });

  it('5. Reopening a manually ended session restores status=open, restores dismissed items, and returns it to Continue Previous Scan Session', () => {
    const closedAt = '2026-12-26T12:00:00.000Z';
    const closedSession = closeSessionModel(makeSession(), 'manual_end', closedAt);
    const items: ScanItem[] = [
      makeScanItem('item-1', {status: 'committed'}),
      makeScanItem('item-2', {status: 'dismissed', confidence: 0.94, raw_ai_payload: {finish: 'holo'}}),
      makeScanItem('item-3', {status: 'dismissed', confidence: 0.58, raw_ai_payload: {finish: 'unknown'}}),
    ];

    const reopenAt = '2026-12-26T12:30:00.000Z';
    const {updatedSession, restoredItems} = reopenSessionModel(
      closedSession,
      items,
      reopenAt,
    );

    expect(updatedSession.status).toBe('open');
    expect(updatedSession.is_active).toBe(true);
    expect(updatedSession.closed_at).toBeNull();
    expect(updatedSession.close_reason).toBeNull();
    expect(getOpenSessions([updatedSession])).toHaveLength(1);
    expect(getClosedSessions([updatedSession])).toHaveLength(0);

    expect(restoredItems).toHaveLength(2);
    expect(restoredItems.find((i) => i.id === 'item-2')?.status).toBe('confirmed');
    expect(restoredItems.find((i) => i.id === 'item-3')?.status).toBe('manual_review');
  });

  it('6. Default session names include start time and legacy default names disambiguate via created_at', () => {
    const sampleDate = new Date(2026, 11, 28, 16, 15, 0);
    const computerName = formatDefaultSessionName('computer', sampleDate);
    const mobileName = formatDefaultSessionName('mobile', sampleDate);

    expect(computerName).toMatch(/^Dec 28 · 4:15\s?PM Counter Stack$/);
    expect(mobileName).toMatch(/^Dec 28 · 4:15\s?PM Mobile Stack$/);

    expect(
      formatSessionDisplayName({
        name: 'Dec 28 Counter Stack',
        created_at: sampleDate.toISOString(),
      }),
    ).toMatch(/^Dec 28 · 4:15\s?PM Counter Stack$/);

    // Custom renamed titles are preserved verbatim
    expect(
      formatSessionDisplayName({
        name: 'Trade Binder Buy',
        created_at: sampleDate.toISOString(),
      }),
    ).toBe('Trade Binder Buy');
  });

  it('7. Partitions open sessions into active batches and empty 0-scanned drafts with batch previews', () => {
    const activeTop = makeSession({
      id: 'sess-active-top',
      total_scanned: 3,
      updated_at: '2026-12-28T16:30:00.000Z',
    });
    const activeOlder = makeSession({
      id: 'sess-active-older',
      total_scanned: 1,
      updated_at: '2026-12-28T14:00:00.000Z',
    });
    const emptyDraft = makeSession({
      id: 'sess-empty-1',
      total_scanned: 0,
      updated_at: '2026-12-28T16:40:00.000Z',
    });

    const items: ScanItem[] = [
      makeScanItem('a1', {
        session_id: 'sess-active-top',
        category: 'Pokémon',
        estimated_price: 15,
        image_url: 'https://example.com/1.jpg',
      }),
      makeScanItem('a2', {
        session_id: 'sess-active-top',
        category: 'Magic',
        estimated_price: 25,
        image_url: 'https://example.com/2.jpg',
      }),
      makeScanItem('a3', {
        session_id: 'sess-active-top',
        category: 'Pokémon',
        status: 'manual_review',
        estimated_price: 10,
      }),
      makeScanItem('b1', {
        session_id: 'sess-active-older',
        category: 'One Piece',
        estimated_price: 8,
      }),
    ];

    const {activeSessions, emptyDraftSessions} = partitionOpenSessions(
      [emptyDraft, activeOlder, activeTop],
      items,
    );

    expect(activeSessions.map((e) => e.session.id)).toEqual([
      'sess-active-top',
      'sess-active-older',
    ]);
    expect(emptyDraftSessions.map((e) => e.session.id)).toEqual(['sess-empty-1']);

    expect(activeSessions[0].summary.scannedTotal).toBe(3);
    expect(activeSessions[0].summary.needReviewCount).toBe(1);
    expect(activeSessions[0].summary.totalEstimatedUsd).toBe(50);
    expect(activeSessions[0].summary.thumbnails).toHaveLength(2);
    expect(activeSessions[0].summary.gameBreakdown).toEqual([
      {game: 'Pokémon', count: 2},
      {game: 'Magic', count: 1},
    ]);
    expect(emptyDraftSessions[0].summary.isEmptyDraft).toBe(true);
  });
});
