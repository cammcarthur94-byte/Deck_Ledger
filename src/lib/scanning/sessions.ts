import type {
  ScanItem,
  ScanSession,
  ScanSessionCloseReason,
} from '@/src/types/domain';

export function isSessionOpen(session: ScanSession): boolean {
  if (session.status === 'open' || session.status === 'closed') {
    return session.status === 'open';
  }
  return session.is_active;
}

export function isSessionClosed(session: ScanSession): boolean {
  return !isSessionOpen(session);
}

export function getOpenSessions(sessions: ScanSession[]): ScanSession[] {
  return sessions
    .filter(isSessionOpen)
    .sort(
      (a, b) =>
        new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
    );
}

export function getClosedSessions(sessions: ScanSession[]): ScanSession[] {
  return sessions
    .filter(isSessionClosed)
    .sort(
      (a, b) =>
        new Date(b.closed_at ?? b.updated_at).getTime() -
        new Date(a.closed_at ?? a.updated_at).getTime(),
    );
}

/**
 * Marks a session as closed and invalidates/revokes any linked mobile QR upload token
 * so a paired phone cannot upload into a finished session.
 */
export function closeSessionModel(
  session: ScanSession,
  reason: ScanSessionCloseReason,
  nowIso: string = new Date().toISOString(),
): ScanSession {
  return {
    ...session,
    status: 'closed',
    is_active: false,
    closed_at: nowIso,
    close_reason: reason,
    mobile_token_hash: null,
    mobile_token_expires_at: null,
    updated_at: nowIso,
  };
}

/**
 * Marks any unadded (non-committed) scan items in a session as 'dismissed'
 * so they remain safely recorded in history when a user manually ends a session.
 */
export function dismissUnaddedSessionItems(
  scanItems: ScanItem[],
  sessionId: string,
  nowIso: string = new Date().toISOString(),
): ScanItem[] {
  return scanItems
    .filter(
      (item) =>
        item.session_id === sessionId &&
        item.status !== 'committed' &&
        item.status !== 'dismissed',
    )
    .map((item) => ({
      ...item,
      status: 'dismissed' as const,
      updated_at: nowIso,
    }));
}

/**
 * Reopens a manually closed session back to 'open' and restores any 'dismissed'
 * items so they reappear in the active review queue.
 */
export function reopenSessionModel(
  session: ScanSession,
  scanItems: ScanItem[],
  nowIso: string = new Date().toISOString(),
): {
  updatedSession: ScanSession;
  restoredItems: ScanItem[];
} {
  const updatedSession: ScanSession = {
    ...session,
    status: 'open',
    is_active: true,
    closed_at: null,
    close_reason: null,
    updated_at: nowIso,
  };

  const restoredItems = scanItems
    .filter((item) => item.session_id === session.id && item.status === 'dismissed')
    .map((item) => {
      const raw = (item.raw_ai_payload ?? {}) as Record<string, unknown>;
      const needsReview =
        raw.finish === 'unknown' ||
        (item.confidence > 1 ? item.confidence / 100 : item.confidence) < 0.75;
      return {
        ...item,
        status: (needsReview ? 'manual_review' : 'confirmed') as ScanItem['status'],
        updated_at: nowIso,
      };
    });

  return {updatedSession, restoredItems};
}

/**
 * Evaluates whether a session should auto-close after committing cards to inventory.
 * Auto-closes with close_reason = 'completed' when 0 unadded cards remain and at least 1 card was processed.
 */
export function evaluatePostCommitSessionState(params: {
  session: ScanSession;
  sessionItems: ScanItem[];
  committedItemIds: string[];
  processedCount: number;
  nowIso?: string;
}): {
  shouldAutoClose: boolean;
  remainingUnaddedCount: number;
  updatedSession: ScanSession;
} {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const committedSet = new Set(params.committedItemIds);

  const remainingUnaddedCount = params.sessionItems.filter((item) => {
    if (item.session_id !== params.session.id) {
      return false;
    }
    if (committedSet.has(item.id)) {
      return false;
    }
    return item.status !== 'committed' && item.status !== 'dismissed';
  }).length;

  const totalProcessed = Math.max(
    params.session.total_scanned,
    params.processedCount,
    committedSet.size,
  );
  const shouldAutoClose = remainingUnaddedCount === 0 && totalProcessed > 0;

  const updatedSession: ScanSession = shouldAutoClose
    ? {
        ...closeSessionModel(params.session, 'completed', nowIso),
        total_scanned: totalProcessed,
      }
    : {
        ...params.session,
        status: 'open',
        is_active: true,
        total_scanned: totalProcessed,
        updated_at: nowIso,
      };

  return {
    shouldAutoClose,
    remainingUnaddedCount,
    updatedSession,
  };
}
