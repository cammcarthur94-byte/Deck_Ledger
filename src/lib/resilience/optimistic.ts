/**
 * Runs an optimistic inline edit and rolls back to `previousValue`
 * if the persistence promise rejects.
 */
export async function runOptimisticEdit<T>(params: {
  previousValue: T;
  nextValue: T;
  applyState: (val: T) => void;
  persist: (val: T) => Promise<void>;
  onRollback?: (err: unknown) => void;
}): Promise<boolean> {
  params.applyState(params.nextValue);
  try {
    await params.persist(params.nextValue);
    return true;
  } catch (err) {
    params.applyState(params.previousValue);
    params.onRollback?.(err);
    return false;
  }
}
