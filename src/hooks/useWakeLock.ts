import { useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
  removeEventListener?: (type: 'release', listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

export interface UseWakeLockResult {
  isSupported: boolean;
  isActive: boolean;
}

/**
 * Screen Wake Lock hook using native navigator.wakeLock API.
 * Keeps screens awake (e.g. kitchen display, wallboards) while mounted and active,
 * automatically re-acquiring the lock on visibilitychange and releasing on unmount.
 */
export function useWakeLock(enabled = true): UseWakeLockResult {
  const [isActive, setIsActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  const isSupported =
    typeof navigator !== 'undefined' &&
    Boolean((navigator as NavigatorWithWakeLock).wakeLock?.request);

  useEffect(() => {
    if (!enabled || !isSupported) {
      if (sentinelRef.current) {
        void sentinelRef.current.release().catch(() => {});
        sentinelRef.current = null;
      }
      setIsActive(false);
      return;
    }

    let isCancelled = false;

    async function requestLock() {
      const nav = navigator as NavigatorWithWakeLock;
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        nav.wakeLock &&
        typeof nav.wakeLock.request === 'function' &&
        !isCancelled
      ) {
        try {
          if (sentinelRef.current && !sentinelRef.current.released) {
            setIsActive(true);
            return;
          }
          const sentinel = await nav.wakeLock.request('screen');
          if (isCancelled) {
            void sentinel.release().catch(() => {});
            return;
          }
          sentinelRef.current = sentinel;
          setIsActive(true);

          const handleRelease = () => {
            if (sentinelRef.current === sentinel) {
              sentinelRef.current = null;
              setIsActive(false);
            }
          };

          sentinel.addEventListener?.('release', handleRelease);
        } catch {
          // Wake lock request failed (e.g. low battery, battery saver, tab hidden)
          sentinelRef.current = null;
          setIsActive(false);
        }
      }
    }

    void requestLock();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void requestLock();
      } else {
        setIsActive(false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isCancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (sentinelRef.current && !sentinelRef.current.released) {
        void sentinelRef.current.release().catch(() => {});
        sentinelRef.current = null;
      }
      setIsActive(false);
    };
  }, [enabled, isSupported]);

  return { isSupported, isActive };
}
