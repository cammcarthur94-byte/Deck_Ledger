export const MAX_CONCURRENT_GEMINI_SCANS = 2;

let activeCount = 0;
const waitQueue: Array<() => void> = [];

/**
 * Shared in-flight Gemini limiter used by Pass 1, Pass 2, and the visual tie-breaker.
 */
export async function acquireGeminiConcurrencySlot(
  limit: number = MAX_CONCURRENT_GEMINI_SCANS,
): Promise<() => void> {
  if (activeCount < limit) {
    activeCount += 1;
    return release;
  }

  await new Promise<void>((resolve) => {
    waitQueue.push(resolve);
  });
  activeCount += 1;
  return release;

  function release() {
    activeCount = Math.max(0, activeCount - 1);
    const next = waitQueue.shift();
    if (next) {
      next();
    }
  }
}
