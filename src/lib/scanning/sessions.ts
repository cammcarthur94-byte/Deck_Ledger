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

const LEGACY_DEFAULT_NAME_RE =
  /^((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2})\s+(Counter Stack|Mobile Stack)$/;

export function formatDefaultSessionName(
  method: 'computer' | 'mobile',
  now: Date = new Date(),
): string {
  const datePrefix = now.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
  const timePrefix = now.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  const label = method === 'mobile' ? 'Mobile Stack' : 'Counter Stack';
  return `${datePrefix} · ${timePrefix} ${label}`;
}

export function formatSessionDisplayName(
  session: Pick<ScanSession, 'name' | 'created_at'>,
): string {
  const match = session.name.trim().match(LEGACY_DEFAULT_NAME_RE);
  if (!match) {
    return session.name;
  }
  const created = new Date(session.created_at);
  if (Number.isNaN(created.getTime())) {
    return session.name;
  }
  const timePrefix = created.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${match[1]} · ${timePrefix} ${match[2]}`;
}

export interface SessionRowSummary {
  unaddedItems: ScanItem[];
  scannedTotal: number;
  needReviewCount: number;
  isEmptyDraft: boolean;
  thumbnails: Array<{id: string; title: string; imageUrl: string}>;
  gameBreakdown: Array<{game: string; count: number}>;
  totalEstimatedUsd: number;
}

export interface PartitionedSessionEntry {
  session: ScanSession;
  summary: SessionRowSummary;
}

export function getSessionRowSummary(
  session: ScanSession,
  allScanItems: ScanItem[],
): SessionRowSummary {
  const unaddedItems = allScanItems.filter(
    (item) =>
      item.session_id === session.id &&
      item.status !== 'committed' &&
      item.status !== 'dismissed',
  );
  const needReviewCount = unaddedItems.filter(
    (item) => item.status === 'manual_review',
  ).length;
  const scannedTotal = Math.max(session.total_scanned, unaddedItems.length);
  const isEmptyDraft = scannedTotal === 0 && needReviewCount === 0;

  const thumbnails = unaddedItems
    .filter((item): item is ScanItem & {image_url: string} =>
      Boolean(item.image_url && item.image_url.trim().length > 0),
    )
    .slice(0, 3)
    .map((item) => ({
      id: item.id,
      title: item.title,
      imageUrl: item.image_url,
    }));

  const gameCounts = new Map<string, number>();
  let totalEstimatedUsd = 0;
  for (const item of unaddedItems) {
    const game = item.category?.trim() || 'Other';
    gameCounts.set(game, (gameCounts.get(game) ?? 0) + 1);
    if (typeof item.estimated_price === 'number' && Number.isFinite(item.estimated_price)) {
      totalEstimatedUsd += item.estimated_price;
    }
  }

  const gameBreakdown = Array.from(gameCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([game, count]) => ({game, count}));

  return {
    unaddedItems,
    scannedTotal,
    needReviewCount,
    isEmptyDraft,
    thumbnails,
    gameBreakdown,
    totalEstimatedUsd,
  };
}

export function partitionOpenSessions(
  sessions: ScanSession[],
  allScanItems: ScanItem[],
): {
  activeSessions: PartitionedSessionEntry[];
  emptyDraftSessions: PartitionedSessionEntry[];
} {
  const openSessions = getOpenSessions(sessions);
  const activeSessions: PartitionedSessionEntry[] = [];
  const emptyDraftSessions: PartitionedSessionEntry[] = [];

  for (const session of openSessions) {
    const summary = getSessionRowSummary(session, allScanItems);
    if (summary.isEmptyDraft) {
      emptyDraftSessions.push({session, summary});
    } else {
      activeSessions.push({session, summary});
    }
  }

  return {activeSessions, emptyDraftSessions};
}
