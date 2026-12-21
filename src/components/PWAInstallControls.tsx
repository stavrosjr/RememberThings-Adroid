import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCircle2,
  CloudOff,
  Download,
  RefreshCw,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { isNativePlatform } from '../lib/nativePlatform';
import {
  getNotificationPermissionStatus,
  getNotificationPrefs,
  getScheduledNotificationCount,
  reconcileLocalNotifications,
  requestNotificationPermission,
  saveNotificationPrefs,
  sendTestLocalNotification,
  subscribeNotificationPrefs,
  type NotificationLeadMinutes,
  type NotificationPreferences,
} from '../lib/notifications';
import {
  getLastSyncTimestamp,
  getOfflineQueue,
  reconcileOnReconnect,
  subscribeOfflineQueue,
} from '../lib/offlineSyncQueue';
import { getCachedBankHolidaysCount } from '../utils/schoolCalendarUtils';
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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/50 backdrop-blur-[2px] p-4 pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ios-install-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm max-h-[calc(90dvh-var(--safe-top)-var(--safe-bottom))] overflow-y-auto bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-6 pb-[max(1.5rem,var(--safe-bottom))] shadow-xl space-y-4"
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
 * hides when inside the native Android app, already installed, or dismissed.
 */
export function PWAInstallBanner() {
  const {
    isInstallable,
    isInstalled,
    isNativeApp,
    isIOS,
    isDismissed,
    installing,
    install,
    dismissPrompt,
  } = usePWAInstall();
  const [dwellElapsed, setDwellElapsed] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDwellElapsed(true), 10_000);
    return () => window.clearTimeout(timer);
  }, []);

  if (isNativeApp || isInstalled || isDismissed || !dwellElapsed) return null;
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
 * Permanent Settings section allowing web users to install RememberThings at any time.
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
 * Native Android settings card replacing the browser PWA installer card:
 * manages local event/reminder notifications, lead times, quiet hours, and offline cache sync.
 */
export function DeviceNotificationsSection() {
  const {
    household,
    events,
    reminders,
    letters,
    timetables,
    profiles,
    publicBankHolidays,
    offlineLetterStats,
    downloadAllLettersForOffline,
    quotaExceeded,
    pendingMutationCount,
    retryCloudSync,
    showToast,
  } = useFamily();
  const isOnline = useOnlineStatus();
  const [prefs, setPrefs] = useState<NotificationPreferences>(() => getNotificationPrefs());
  const [permission, setPermission] = useState<
    'granted' | 'denied' | 'prompt' | 'prompt-with-rationale' | 'unavailable'
  >('prompt');
  const [scheduledCount, setScheduledCount] = useState<number>(() =>
    getScheduledNotificationCount()
  );
  const [syncing, setSyncing] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [sendingBriefingTest, setSendingBriefingTest] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(() => getLastSyncTimestamp());
  const [queuedItems, setQueuedItems] = useState(() => getOfflineQueue());
  const [downloadingLetters, setDownloadingLetters] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<{
    completed: number;
    total: number;
    pagesCached: number;
  } | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      downloadAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    void getNotificationPermissionStatus().then(setPermission);
    const unsubPrefs = subscribeNotificationPrefs(setPrefs);
    const unsubQueue = subscribeOfflineQueue(setQueuedItems);
    return () => {
      unsubPrefs();
      unsubQueue();
    };
  }, []);

  const applyPrefsUpdate = async (patch: Partial<NotificationPreferences>) => {
    if (patch.enabled === true) {
      const granted = await requestNotificationPermission();
      const latestPerm = await getNotificationPermissionStatus();
      setPermission(latestPerm);
      if (!granted) {
        showToast(
          isNativePlatform()
            ? 'Allow notification permission in Android Settings to receive event reminders.'
            : 'Allow notification permission in your browser to receive event reminders.',
          'error'
        );
        return;
      }
    }
    const next = saveNotificationPrefs(patch);
    setPrefs(next);
    const count = await reconcileLocalNotifications({
      events,
      reminders,
      letters,
      timetables,
      profiles,
      publicBankHolidays,
      prefs: next,
    });
    setScheduledCount(count);
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      await retryCloudSync();
      const count = await reconcileLocalNotifications({
        events,
        reminders,
        letters,
        timetables,
        profiles,
        publicBankHolidays,
        prefs,
      });
      setScheduledCount(count);
      setLastSyncAt(getLastSyncTimestamp());
      if (!quotaExceeded) {
        showToast('Device sync and reminder schedule updated.', 'success');
      }
    } catch {
      showToast('Could not reach cloud sync right now — cached data stays ready.', 'default');
    } finally {
      setSyncing(false);
    }
  };

  const handleSendTest = async (mode: 'alert' | 'briefing' = 'alert') => {
    if (mode === 'briefing') {
      setSendingBriefingTest(true);
    } else {
      setSendingTest(true);
    }
    try {
      const sent = await sendTestLocalNotification(mode);
      const latestPerm = await getNotificationPermissionStatus();
      setPermission(latestPerm);
      if (sent) {
        showToast(
          mode === 'briefing'
            ? 'Daily schedule briefing preview delivered to notification shade.'
            : 'Test reminder alert scheduled for 3 seconds from now.',
          'success'
        );
      } else {
        showToast('Notification permission is required to send a test notification.', 'error');
      }
    } catch {
      showToast('Could not schedule a notification on this device.', 'error');
    } finally {
      setSendingTest(false);
      setSendingBriefingTest(false);
    }
  };

  const handleDownloadAllLetters = async () => {
    if (!isOnline) {
      showToast('Connect to the internet first to download letters for offline viewing.', 'error');
      return;
    }
    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloadingLetters(true);
    setDownloadProgress({
      completed: 0,
      total: offlineLetterStats?.totalLetters || letters.length,
      pagesCached: 0,
    });
    try {
      const result = await downloadAllLettersForOffline({
        signal: controller.signal,
        onProgress: (p) => setDownloadProgress(p),
      });
      if (result.cancelled) {
        showToast(
          `Offline download cancelled (${result.completed} of ${result.total} checked).`,
          'default'
        );
      } else if (result.total === 0) {
        showToast('No saved hospital letters to cache yet.', 'default');
      } else if (result.failed > 0) {
        showToast(
          `Cached ${result.completed - result.failed} of ${result.total} letters (${result.failed} could not be loaded).`,
          'error'
        );
      } else {
        showToast(
          `All ${result.total} ${result.total === 1 ? 'letter is' : 'letters are'} ready offline.`,
          'success'
        );
      }
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Could not download letters for offline viewing right now.',
        'error'
      );
    } finally {
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
      }
      setDownloadingLetters(false);
      setDownloadProgress(null);
    }
  };

  const region = household?.bankHolidayRegion || 'england-and-wales';
  const cachedHolidaysCount = getCachedBankHolidaysCount(region);
  const totalKnownLetters = Math.max(offlineLetterStats?.totalLetters ?? 0, letters.length);
  const cachedFullLetters = Math.min(totalKnownLetters, offlineLetterStats?.fullPagesCachedCount ?? 0);

  return (
    <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#F4EFE0] dark:bg-[#223250] flex items-center justify-center text-brand-800 dark:text-gold-400 shrink-0">
            {prefs.enabled ? <Bell className="w-5 h-5" /> : <BellOff className="w-5 h-5" />}
          </div>
          <div className="min-w-0 space-y-0.5">
            <h2 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
              Notifications &amp; device sync
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Ongoing daily schedule briefings, timed appointment alerts, and offline caching.
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={prefs.enabled}
          onClick={() => void applyPrefsUpdate({ enabled: !prefs.enabled })}
          className={`inline-flex items-center justify-center px-4 py-2 min-h-[44px] text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 ${
            prefs.enabled
              ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
              : 'bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:text-brand-950 text-white'
          }`}
        >
          {prefs.enabled ? 'Notifications active' : 'Enable notifications'}
        </button>
      </div>

      {permission === 'denied' && (
        <p className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl px-3.5 py-2.5">
          Notification permission is currently blocked in {isNativePlatform() ? 'Android Settings' : 'your browser settings'}. Enable Notifications for
          RememberThings, then tap &ldquo;Enable notifications&rdquo;.
        </p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
        <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] cursor-pointer text-xs sm:text-sm text-stone-800 dark:text-stone-200 sm:col-span-2">
          <input
            type="checkbox"
            checked={prefs.persistentDailyEnabled}
            onChange={(e) => void applyPrefsUpdate({ persistentDailyEnabled: e.target.checked })}
            className="w-4 h-4 rounded accent-brand-700"
          />
          <div>
            <span className="font-medium">Persistent daily schedule briefing</span>
            <p className="text-[11px] text-stone-500 dark:text-stone-400">
              Stays pinned in your notification shade with today&apos;s events, school lessons, and tasks.
            </p>
          </div>
        </label>

        <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] cursor-pointer text-xs sm:text-sm text-stone-800 dark:text-stone-200">
          <input
            type="checkbox"
            checked={prefs.eveningBeforeEnabled}
            onChange={(e) => void applyPrefsUpdate({ eveningBeforeEnabled: e.target.checked })}
            className="w-4 h-4 rounded accent-brand-700"
          />
          <span>Evening before summary (19:00)</span>
        </label>

        <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] cursor-pointer text-xs sm:text-sm text-stone-800 dark:text-stone-200">
          <input
            type="checkbox"
            checked={prefs.morningOfEnabled}
            onChange={(e) => void applyPrefsUpdate({ morningOfEnabled: e.target.checked })}
            className="w-4 h-4 rounded accent-brand-700"
          />
          <span>Morning of day-long alerts (08:00)</span>
        </label>

        <label className="flex items-center justify-between gap-2.5 p-3 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] text-xs sm:text-sm text-stone-800 dark:text-stone-200">
          <span>Timed appointment lead</span>
          <select
            aria-label="Timed appointment lead time"
            value={prefs.timedLeadMinutes}
            onChange={(e) =>
              void applyPrefsUpdate({
                timedLeadMinutes: Number(e.target.value) as NotificationLeadMinutes,
              })
            }
            className="px-2.5 py-1.5 bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-xs font-medium tabular-nums"
          >
            <option value={30}>30 min</option>
            <option value={60}>1 hour</option>
            <option value={120}>2 hours</option>
            <option value={180}>3 hours</option>
          </select>
        </label>

        <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] cursor-pointer text-xs sm:text-sm text-stone-800 dark:text-stone-200">
          <input
            type="checkbox"
            checked={prefs.quietHoursEnabled}
            onChange={(e) => void applyPrefsUpdate({ quietHoursEnabled: e.target.checked })}
            className="w-4 h-4 rounded accent-brand-700"
          />
          <span>Quiet hours (22:00 – 07:00)</span>
        </label>
      </div>

      <div className="p-3 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs sm:text-sm font-medium text-stone-800 dark:text-stone-200">
            Offline hospital letters
          </p>
          <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
            {downloadingLetters && downloadProgress
              ? `Downloading ${downloadProgress.completed} of ${downloadProgress.total} letters${downloadProgress.pagesCached > 0 ? ` (${downloadProgress.pagesCached} extra ${downloadProgress.pagesCached === 1 ? 'page' : 'pages'} cached)` : ''}…`
              : totalKnownLetters > 0
                ? `${cachedFullLetters} of ${totalKnownLetters} ${totalKnownLetters === 1 ? 'letter' : 'letters'} ready offline (multi-page copies stay cached once downloaded or opened).`
                : 'Letter summaries & page 1 cache automatically when you visit Hospital.'}
          </p>
          {downloadingLetters && downloadProgress && downloadProgress.total > 0 && (
            <div className="w-full max-w-xs h-1.5 rounded-full bg-[#ECE6D6] dark:bg-[#223250] overflow-hidden mt-1.5">
              <div
                className="h-full bg-brand-700 dark:bg-gold-400 transition-all duration-200"
                style={{
                  width: `${Math.min(100, Math.round((downloadProgress.completed / downloadProgress.total) * 100))}%`,
                }}
              />
            </div>
          )}
          {!isOnline && !downloadingLetters && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300">
              Connect to the internet to download remaining multi-page letters.
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {downloadingLetters ? (
            <button
              type="button"
              onClick={() => downloadAbortRef.current?.abort()}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              Cancel
            </button>
          ) : (
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => void handleDownloadAllLetters()}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium text-stone-800 dark:text-stone-100 bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download all letters for offline
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#ECE6D6] dark:border-[#223250]">
        <div className="text-xs text-stone-500 dark:text-stone-400 space-y-0.5 tabular-nums">
          <p>
            {prefs.enabled
              ? `${scheduledCount} reminder${scheduledCount === 1 ? '' : 's'} queued for the next 14 days`
              : 'Notifications paused'}
            {' · '}
            {isOnline ? 'Online' : 'Offline'}
            {cachedHolidaysCount > 0 ? ` · ${cachedHolidaysCount} bank holidays cached` : ''}
          </p>
          {(queuedItems.length + pendingMutationCount > 0 || lastSyncAt) && (
            <p>
              {queuedItems.length + pendingMutationCount > 0
                ? `${queuedItems.length + pendingMutationCount} item${queuedItems.length + pendingMutationCount === 1 ? '' : 's'} queued to sync`
                : `Last synced ${new Date(lastSyncAt!).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}`}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={sendingBriefingTest}
            onClick={() => void handleSendTest('briefing')}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
          >
            <Bell className="w-3.5 h-3.5" />
            {sendingBriefingTest ? 'Previewing…' : 'Preview daily briefing'}
          </button>

          <button
            type="button"
            disabled={sendingTest}
            onClick={() => void handleSendTest('alert')}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
          >
            <Bell className="w-3.5 h-3.5" />
            {sendingTest ? 'Scheduling…' : 'Send test alert'}
          </button>

          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSyncNow()}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing…' : 'Refresh sync'}
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * Quiet cached-mode banner shown when the daily Firestore quota is exhausted
 * or queued edits are waiting for cloud sync to resume.
 */
export function CachedModeBanner({ className = '' }: { className?: string }) {
  const {
    quotaExceeded,
    pendingMutationCount,
    syncingRetry,
    lastSnapshotAt,
    retryCloudSync,
  } = useFamily();
  const isOnline = useOnlineStatus();

  if (!quotaExceeded && !(isOnline && pendingMutationCount > 0)) {
    return null;
  }

  const cachedTimeLabel = lastSnapshotAt
    ? new Date(lastSnapshotAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`mb-3.5 rounded-2xl border border-amber-200/90 dark:border-amber-800/60 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 no-print ${className}`}
    >
      <div className="flex items-start sm:items-center gap-2.5 min-w-0">
        <CloudOff
          className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-300 mt-0.5 sm:mt-0"
          aria-hidden="true"
        />
        <div className="min-w-0 text-xs text-amber-950 dark:text-amber-100">
          <p className="font-semibold leading-snug">
            {quotaExceeded
              ? 'Daily cloud sync limit reached — showing cached data'
              : `${pendingMutationCount} queued ${pendingMutationCount === 1 ? 'change' : 'changes'} waiting to sync`}
          </p>
          <p className="text-[11px] text-amber-800 dark:text-amber-200/90 tabular-nums leading-snug">
            {pendingMutationCount > 0
              ? `${pendingMutationCount} ${pendingMutationCount === 1 ? 'edit' : 'edits'} saved locally and queued to sync`
              : 'Events, reminders, and letter details stay available; edits queue locally'}
            {cachedTimeLabel ? ` · Cached ${cachedTimeLabel}` : ''}
          </p>
        </div>
      </div>

      <button
        type="button"
        disabled={syncingRetry || !isOnline}
        onClick={() => void retryCloudSync()}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold text-amber-950 dark:text-amber-100 bg-white/85 dark:bg-[#152036] border border-amber-300/90 dark:border-amber-700/70 hover:bg-white dark:hover:bg-[#1C2A45] disabled:opacity-55 rounded-xl transition-colors whitespace-nowrap shrink-0"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${syncingRetry ? 'animate-spin' : ''}`} aria-hidden="true" />
        <span>{syncingRetry ? 'Checking…' : 'Retry sync'}</span>
      </button>
    </div>
  );
}

/**
 * Quiet offline notice displayed only while the device reports no network connection.
 */
export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  const { pendingMutationCount } = useFamily();
  const [pendingCount, setPendingCount] = useState(() => getOfflineQueue().length);

  useEffect(() => {
    return subscribeOfflineQueue((items) => setPendingCount(items.length));
  }, []);

  if (isOnline) return null;

  const totalQueued = pendingCount + pendingMutationCount;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(4.75rem+var(--safe-bottom))] md:bottom-[calc(1.25rem+var(--safe-bottom))] left-4 sm:left-6 max-w-[calc(100vw-2rem)] z-40 inline-flex items-center gap-2 rounded-xl bg-stone-900 dark:bg-stone-100 text-stone-50 dark:text-stone-950 px-3.5 py-2 text-xs font-medium shadow-lg no-print"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-400 dark:text-amber-700" aria-hidden="true" />
      <span>
        {totalQueued > 0
          ? `Offline — cached view (${totalQueued} queued to sync)`
          : 'Offline — showing cached view'}
      </span>
    </div>
  );
}


