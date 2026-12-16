import { useEffect, useState } from 'react';
import { CheckCircle2, Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface IOSInstallGuideModalProps {
  open: boolean;
  onClose: () => void;
}

function IOSInstallGuideModal({ open, onClose }: IOSInstallGuideModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ios-install-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h3
              id="ios-install-title"
              className="font-display text-lg font-bold text-stone-900 dark:text-stone-100"
            >
              Install on iPhone or iPad
            </h3>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Add RememberThings to your home screen via Safari.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close instructions"
            className="-mr-1.5 -mt-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center text-stone-400 hover:text-stone-800 dark:hover:text-stone-200 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ol className="space-y-3 text-sm text-stone-700 dark:text-stone-300">
          <li className="flex items-start gap-2.5">
            <span className="w-6 h-6 rounded-lg bg-[#F4EFE0] dark:bg-[#223250] text-xs font-semibold text-stone-900 dark:text-stone-100 flex items-center justify-center shrink-0 tabular-nums">
              1
            </span>
            <span>
              Tap the <strong className="font-semibold text-stone-900 dark:text-stone-100 inline-flex items-center gap-1"><Share className="w-3.5 h-3.5 inline" /> Share</strong> button in the Safari toolbar.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="w-6 h-6 rounded-lg bg-[#F4EFE0] dark:bg-[#223250] text-xs font-semibold text-stone-900 dark:text-stone-100 flex items-center justify-center shrink-0 tabular-nums">
              2
            </span>
            <span>
              Scroll down and tap <strong className="font-semibold text-stone-900 dark:text-stone-100">Add to Home Screen</strong>.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="w-6 h-6 rounded-lg bg-[#F4EFE0] dark:bg-[#223250] text-xs font-semibold text-stone-900 dark:text-stone-100 flex items-center justify-center shrink-0 tabular-nums">
              3
            </span>
            <span>
              Tap <strong className="font-semibold text-stone-900 dark:text-stone-100">Add</strong> in the top corner to launch like an app.
            </span>
          </li>
        </ol>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] px-4 py-2.5 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 rounded-xl transition-colors"
        >
          Got it
        </button>
      </div>
    </div>
  );
}

/**
 * Quiet, dismissible in-flow install prompt shown after a brief dwell once
 * the browser exposes an install prompt (or on iOS Safari). Automatically
 * hides when already installed or dismissed within the last 14 days.
 */
export function PWAInstallBanner() {
  const { isInstallable, isInstalled, isIOS, isDismissed, installing, install, dismissPrompt } =
    usePWAInstall();
  const [dwellElapsed, setDwellElapsed] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDwellElapsed(true), 10_000);
    return () => window.clearTimeout(timer);
  }, []);

  if (isInstalled || isDismissed || !dwellElapsed) return null;
  if (!isInstallable && !isIOS) return null;

  return (
    <>
      <div
        role="region"
        aria-label="Install app prompt"
        className="mb-4 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print"
      >
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/pwa-192x192.png"
            alt="RememberThings app icon"
            className="w-9 h-9 rounded-xl object-cover shrink-0 border border-[#ECE6D6] dark:border-[#223250]"
          />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
              Install RememberThings
            </p>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Open straight from your home screen with faster loading and offline caching.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
          {isInstallable ? (
            <button
              type="button"
              disabled={installing}
              onClick={() => void install()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs sm:text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{installing ? 'Installing...' : 'Install app'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs sm:text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 rounded-xl transition-colors whitespace-nowrap"
            >
              <Share className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>How to install</span>
            </button>
          )}
          <button
            type="button"
            onClick={dismissPrompt}
            aria-label="Dismiss install prompt"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <IOSInstallGuideModal open={showIOSGuide} onClose={() => setShowIOSGuide(false)} />
    </>
  );
}

/**
 * Permanent Settings section allowing users to install RememberThings at any time.
 */
export function PWAInstallSettingsSection() {
  const { isInstallable, isInstalled, isIOS, isInIframe, installing, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const handleInstallClick = async () => {
    setStatusMessage('');
    const result = await install();
    if (result === 'accepted') {
      setStatusMessage('RememberThings has been installed on this device.');
    } else if (result === 'dismissed') {
      setStatusMessage('Install cancelled — you can install it from here whenever you like.');
    }
  };

  return (
    <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <img
            src="/pwa-192x192.png"
            alt="RememberThings app icon"
            className="w-11 h-11 rounded-xl object-cover shrink-0 border border-[#ECE6D6] dark:border-[#223250]"
          />
          <div className="space-y-1 min-w-0">
            <h2 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
              Install app
            </h2>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              {isInstalled
                ? 'RememberThings is already running as an installed app on this device.'
                : 'Add RememberThings to your phone, tablet, or desktop home screen for full-screen access and faster loading.'}
            </p>
          </div>
        </div>

        <div className="shrink-0">
          {isInstalled ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              Installed
            </span>
          ) : isInstallable ? (
            <button
              type="button"
              disabled={installing}
              onClick={() => void handleInstallClick()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{installing ? 'Installing...' : 'Install RememberThings'}</span>
            </button>
          ) : isIOS ? (
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 rounded-xl transition-colors whitespace-nowrap"
            >
              <Smartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Install on iPhone / iPad</span>
            </button>
          ) : null}
        </div>
      </div>

      {!isInstalled && !isInstallable && !isIOS && (
        <p className="text-xs text-stone-500 dark:text-stone-400 pt-1 border-t border-[#ECE6D6] dark:border-[#223250]">
          {isInIframe
            ? 'Open the app directly in its own browser tab (Chrome, Edge, or Safari) to see the one-tap install prompt.'
            : 'Use your browser menu (e.g. Chrome/Edge address bar icon or ⋮ → Install app / Add to Home Screen) to install on this device.'}
        </p>
      )}

      {statusMessage && (
        <p className="text-xs text-stone-600 dark:text-stone-300">{statusMessage}</p>
      )}

      <IOSInstallGuideModal open={showIOSGuide} onClose={() => setShowIOSGuide(false)} />
    </section>
  );
}

/**
 * Quiet offline notice displayed only while the browser reports no network connection.
 */
export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] md:bottom-5 left-4 sm:left-6 z-40 inline-flex items-center gap-2 rounded-xl bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-950 px-3.5 py-2 text-xs font-medium shadow-lg no-print"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-400 dark:text-amber-700" aria-hidden="true" />
      <span>Offline — showing cached view</span>
    </div>
  );
}
