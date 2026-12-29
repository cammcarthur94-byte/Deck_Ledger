import {useEffect, useRef, useState} from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

/**
 * Acquires the Screen Wake Lock API while `active` is true, re-acquires on
 * `visibilitychange` (when returning to the foreground), and releases cleanly
 * on pause, end, or unmount. Never throws on unsupported browsers (e.g. older iOS Safari).
 */
export function useWakeLock(active: boolean): {supported: boolean; locked: boolean} {
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const [locked, setLocked] = useState(false);

  const supported =
    typeof navigator !== 'undefined' &&
    Boolean((navigator as NavigatorWithWakeLock).wakeLock?.request);

  useEffect(() => {
    let cancelled = false;

    const releaseCurrent = async () => {
      const current = sentinelRef.current;
      sentinelRef.current = null;
      setLocked(false);
      if (current && !current.released) {
        try {
          await current.release();
        } catch {
          // Ignore release errors when browser already reclaimed the lock
        }
      }
    };

    const requestLock = async () => {
      if (cancelled || !active) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      const wakeLock = (navigator as NavigatorWithWakeLock).wakeLock;
      if (!wakeLock?.request) return;

      try {
        if (sentinelRef.current && !sentinelRef.current.released) {
          setLocked(true);
          return;
        }
        const sentinel = await wakeLock.request('screen');
        if (cancelled) {
          await sentinel.release().catch(() => {});
          return;
        }
        sentinelRef.current = sentinel;
        setLocked(true);
        sentinel.addEventListener?.('release', () => {
          if (sentinelRef.current === sentinel) {
            sentinelRef.current = null;
            setLocked(false);
          }
        });
      } catch {
        // Low-battery mode, background tab, or iOS Safari restriction — fail silently
        setLocked(false);
      }
    };

    if (!active) {
      void releaseCurrent();
      return () => {
        cancelled = true;
      };
    }

    void requestLock();

    const handleVisibility = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'visible') {
        void requestLock();
      } else {
        void releaseCurrent();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      cancelled = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      void releaseCurrent();
    };
  }, [active]);

  return {supported, locked};
}
