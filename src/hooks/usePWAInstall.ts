import { useCallback, useEffect, useState } from 'react';
import {
  getNativeNetworkConnected,
  isNativePlatform,
  subscribeNativeNetwork,
} from '../lib/nativePlatform';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_STORAGE_KEY = 'rememberthings_pwa_prompt_dismissed_at';
const DISMISS_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

// Keep the latest deferred prompt across component mounts/unmounts
let cachedDeferredPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<(ev: BeforeInstallPromptEvent | null) => void>();

function notifyPromptListeners(ev: BeforeInstallPromptEvent | null) {
  cachedDeferredPrompt = ev;
  promptListeners.forEach((fn) => fn(ev));
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    notifyPromptListeners(e as BeforeInstallPromptEvent);
  });
  window.addEventListener('appinstalled', () => {
    notifyPromptListeners(null);
  });
}

function readIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function readIsIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const isClassicIOS = /iphone|ipad|ipod/.test(ua);
  const isIPadOS = ua.includes('macintosh') && navigator.maxTouchPoints > 1;
  return isClassicIOS || isIPadOS;
}

function readIsDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts)) return false;
    return Date.now() - ts < DISMISS_TTL_MS;
  } catch {
    return false;
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => cachedDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => readIsStandalone());
  const [isIOS] = useState<boolean>(() => readIsIOS());
  const [isDismissed, setIsDismissed] = useState<boolean>(() => readIsDismissed());
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    setIsInstalled(readIsStandalone());
    setDeferredPrompt(cachedDeferredPrompt);

    const listener = (ev: BeforeInstallPromptEvent | null) => {
      setDeferredPrompt(ev);
    };
    promptListeners.add(listener);

    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    const media = window.matchMedia('(display-mode: standalone)');
    const handleMediaChange = (e: MediaQueryListEvent) => {
      if (e.matches) setIsInstalled(true);
    };

    window.addEventListener('appinstalled', handleInstalled);
    media.addEventListener?.('change', handleMediaChange);

    return () => {
      promptListeners.delete(listener);
      window.removeEventListener('appinstalled', handleInstalled);
      media.removeEventListener?.('change', handleMediaChange);
    };
  }, []);

  const install = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const promptEvent = deferredPrompt || cachedDeferredPrompt;
    if (!promptEvent) return 'unavailable';
    setInstalling(true);
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        notifyPromptListeners(null);
        return 'accepted';
      }
      return 'dismissed';
    } catch {
      return 'unavailable';
    } finally {
      setInstalling(false);
    }
  }, [deferredPrompt]);

  const dismissPrompt = useCallback(() => {
    setIsDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // ignore storage errors
    }
  }, []);

  const isInIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

  const isNativeApp = isNativePlatform();

  return {
    isInstallable: !isNativeApp && Boolean(deferredPrompt),
    isInstalled: isNativeApp || isInstalled,
    isNativeApp,
    isIOS,
    isDismissed: isNativeApp || isDismissed,
    isInIframe,
    installing,
    install,
    dismissPrompt,
  };
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    let active = true;
    void getNativeNetworkConnected().then((connected) => {
      if (active) setIsOnline(connected);
    });

    const unsubscribe = subscribeNativeNetwork((connected) => {
      if (active) setIsOnline(connected);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return isOnline;
}
