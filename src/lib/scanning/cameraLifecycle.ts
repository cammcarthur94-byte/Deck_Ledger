import {useEffect} from 'react';

export function stopMediaStreamTracks(stream: MediaStream | null | undefined): void {
  if (!stream) {
    return;
  }
  try {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  } catch {
    // Ignore track teardown errors on unmounted devices
  }
}

/**
 * Stops all active camera MediaStream tracks on visibilitychange (tab switch),
 * component unmount, or when the session is paused/closed.
 */
export function useCameraLifecycleCleanup(
  stream: MediaStream | null | undefined,
  isActive = true,
): void {
  useEffect(() => {
    if (!isActive) {
      stopMediaStreamTracks(stream);
      return;
    }
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        stopMediaStreamTracks(stream);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      stopMediaStreamTracks(stream);
    };
  }, [stream, isActive]);
}
