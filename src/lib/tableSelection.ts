/**
 * Pure Shift+Click range selection & visible-scoped Select All helpers
 * shared by Inventory and Scanning tables.
 */

export function computeRangeSelection(params: {
  orderedVisibleIds: string[];
  currentSelectedIds: Record<string, boolean>;
  anchorId: string | null;
  clickedId: string;
  targetChecked: boolean;
  shiftKey: boolean;
}): {
  nextSelectedIds: Record<string, boolean>;
  nextAnchorId: string;
} {
  const {
    orderedVisibleIds,
    currentSelectedIds,
    anchorId,
    clickedId,
    targetChecked,
    shiftKey,
  } = params;

  const nextSelectedIds = {...currentSelectedIds};

  if (shiftKey && anchorId) {
    const startIdx = orderedVisibleIds.indexOf(anchorId);
    const endIdx = orderedVisibleIds.indexOf(clickedId);
    if (startIdx !== -1 && endIdx !== -1) {
      const lo = Math.min(startIdx, endIdx);
      const hi = Math.max(startIdx, endIdx);
      for (let i = lo; i <= hi; i += 1) {
        const id = orderedVisibleIds[i];
        if (targetChecked) {
          nextSelectedIds[id] = true;
        } else {
          delete nextSelectedIds[id];
        }
      }
      return {
        nextSelectedIds,
        nextAnchorId: clickedId,
      };
    }
  }

  if (targetChecked) {
    nextSelectedIds[clickedId] = true;
  } else {
    delete nextSelectedIds[clickedId];
  }

  return {
    nextSelectedIds,
    nextAnchorId: clickedId,
  };
}

export function computeSelectAllVisible(params: {
  orderedVisibleIds: string[];
  currentSelectedIds: Record<string, boolean>;
  targetChecked: boolean;
}): Record<string, boolean> {
  const next = {...params.currentSelectedIds};
  for (const id of params.orderedVisibleIds) {
    if (params.targetChecked) {
      next[id] = true;
    } else {
      delete next[id];
    }
  }
  return next;
}
