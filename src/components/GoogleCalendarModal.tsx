import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Calendar,
  Check,
  ExternalLink,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { formatFirestoreUserError } from '../lib/firebase';
import {
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  extractGoogleEventDates,
  GoogleAuthExpiredError,
  listGoogleCalendarEvents,
  listGoogleCalendars,
  mapGoogleEventToDraft,
  updateGoogleCalendarEvent,
  type GoogleCalendarEvent,
  type GoogleCalendarListItem,
} from '../lib/googleCalendar';
import type { FamilyEvent } from '../types';
import {
  addDaysISO,
  formatDateRange,
  getTodayISO,
  isSafeHttpUrl,
} from '../utils/dateUtils';
import { GoogleSignInButton } from './GoogleSignInButton';
import { useOnlineStatus } from '../hooks/usePWAInstall';

interface GoogleCalendarModalProps {
  open: boolean;
  onClose: () => void;
  initialEventToPush?: FamilyEvent | null;
}

type SyncTab = 'import' | 'push';

type PendingGoogleAction =
  | {
      kind: 'push';
      calendarId: string;
      calendarName: string;
      items: Array<{
        event: FamilyEvent;
        existingGoogleEventId?: string;
      }>;
    }
  | {
      kind: 'delete';
      calendarId: string;
      calendarName: string;
      googleEvent: GoogleCalendarEvent;
    };

function normalizeMatchKey(title: string, startDate: string): string {
  return `${title.trim().toLowerCase()}|${startDate}`;
}

export function GoogleCalendarModal({
  open,
  onClose,
  initialEventToPush = null,
}: GoogleCalendarModalProps) {
  const {
    events,
    addEvent,
    showToast,
    googleCalendarConnected,
    getGoogleAccessToken,
    connectGoogleCalendar,
    clearGoogleCalendarSession,
  } = useFamily();

  const [activeTab, setActiveTab] = useState<SyncTab>('import');
  const [connecting, setConnecting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [calendars, setCalendars] = useState<GoogleCalendarListItem[]>([]);
  const [selectedCalendarId, setSelectedCalendarId] = useState('primary');
  const [googleEvents, setGoogleEvents] = useState<GoogleCalendarEvent[]>([]);
  const [rangeDays, setRangeDays] = useState<30 | 60 | 90>(60);

  const [selectedImportIds, setSelectedImportIds] = useState<Set<string>>(new Set());
  const [selectedPushIds, setSelectedPushIds] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);

  // Mandatory explicit confirmation modal for every mutating/destructive Google API call
  const [pendingAction, setPendingAction] = useState<PendingGoogleAction | null>(null);
  const [executingAction, setExecutingAction] = useState(false);
  const isOnline = useOnlineStatus();

  const todayISO = getTodayISO();

  const selectedCalendar = useMemo(
    () => calendars.find((c) => c.id === selectedCalendarId) || null,
    [calendars, selectedCalendarId]
  );

  const canWriteSelectedCalendar =
    !selectedCalendar?.accessRole ||
    selectedCalendar.accessRole === 'owner' ||
    selectedCalendar.accessRole === 'writer';

  const existingLocalKeys = useMemo(() => {
    const keys = new Set<string>();
    const tags = new Set<string>();
    for (const ev of events) {
      keys.add(normalizeMatchKey(ev.title, ev.startDate));
      if (ev.sourceTag) tags.add(ev.sourceTag);
    }
    return { keys, tags };
  }, [events]);

  const googleEventByMatchKey = useMemo(() => {
    const map = new Map<string, GoogleCalendarEvent>();
    for (const gEvt of googleEvents) {
      const { startDate } = extractGoogleEventDates(gEvt);
      const key = normalizeMatchKey(gEvt.summary || '', startDate);
      if (!map.has(key)) map.set(key, gEvt);
    }
    return map;
  }, [googleEvents]);

  const pushableLocalEvents = useMemo(() => {
    const endWindow = addDaysISO(todayISO, 180);
    const list = events
      .filter((e) => e.endDate >= todayISO && e.startDate <= endWindow)
      .sort((a, b) => a.startDate.localeCompare(b.startDate));

    if (initialEventToPush && !list.some((e) => e.id === initialEventToPush.id)) {
      return [initialEventToPush, ...list];
    }
    return list;
  }, [events, todayISO, initialEventToPush]);

  const mountedRef = useRef(true);
  const openRef = useRef(open);
  openRef.current = open;
  const loadSeqRef = useRef(0);
  const calendarsRef = useRef(calendars);
  calendarsRef.current = calendars;
  const selectedCalendarIdRef = useRef(selectedCalendarId);
  selectedCalendarIdRef.current = selectedCalendarId;
  const existingLocalKeysRef = useRef(existingLocalKeys);
  existingLocalKeysRef.current = existingLocalKeys;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
    };
  }, []);

  const loadCalendarData = useCallback(
    async (explicitToken?: string, overrideCalendarId?: string, days: number = rangeDays) => {
      const token = explicitToken || getGoogleAccessToken();
      if (!token) return;
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setError('');
      try {
        let calList = calendarsRef.current;
        if (calList.length === 0 || explicitToken) {
          calList = await listGoogleCalendars(token);
          if (!mountedRef.current || !openRef.current || seq !== loadSeqRef.current) return;
          setCalendars(calList);
        }
        const primaryId = calList.find((c) => c.primary)?.id || calList[0]?.id || 'primary';
        const currentSelected = selectedCalendarIdRef.current;
        const targetId =
          overrideCalendarId ||
          (calList.some((c) => c.id === currentSelected) ? currentSelected : primaryId);
        setSelectedCalendarId(targetId);

        const now = new Date();
        now.setHours(0, 0, 0, 0);
        const end = new Date(now.getTime() + days * 86_400_000);
        const fetched = await listGoogleCalendarEvents(
          token,
          targetId,
          now.toISOString(),
          end.toISOString()
        );
        if (!mountedRef.current || !openRef.current || seq !== loadSeqRef.current) return;
        setGoogleEvents(fetched);

        // Pre-select non-duplicate Google events
        const nextImport = new Set<string>();
        const localKeys = existingLocalKeysRef.current;
        for (const gEvt of fetched) {
          const { startDate } = extractGoogleEventDates(gEvt);
          const isDup =
            localKeys.tags.has(`gcal:${gEvt.id}`) ||
            localKeys.keys.has(normalizeMatchKey(gEvt.summary || '', startDate));
          if (!isDup) nextImport.add(gEvt.id);
        }
        setSelectedImportIds(nextImport);
      } catch (err) {
        if (!mountedRef.current || !openRef.current || seq !== loadSeqRef.current) return;
        if (err instanceof GoogleAuthExpiredError) {
          clearGoogleCalendarSession();
          setCalendars([]);
          setGoogleEvents([]);
          setError(err.message);
        } else {
          setError(err instanceof Error ? err.message : 'Could not load Google Calendar.');
        }
      } finally {
        if (mountedRef.current && seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [clearGoogleCalendarSession, getGoogleAccessToken, rangeDays]
  );

  // Sync initial modal state whenever opened
  useEffect(() => {
    if (!open) {
      loadSeqRef.current += 1;
      setLoading(false);
      setPendingAction(null);
      setError('');
      return;
    }

    if (initialEventToPush) {
      setActiveTab('push');
      setSelectedPushIds(new Set([initialEventToPush.id]));
    } else {
      setActiveTab('import');
      setSelectedPushIds(new Set());
    }

    const token = getGoogleAccessToken();
    if (token) {
      void loadCalendarData(token);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialEventToPush?.id]);

  // Close on Escape (only if inner confirmation modal isn't open)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingAction && !executingAction) {
          setPendingAction(null);
        } else if (!executingAction) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, pendingAction, executingAction]);

  if (!open) return null;

  const handleConnect = async () => {
    if (!isOnline) {
      setError('Internet connection is required to connect or sync Google Calendar.');
      return;
    }
    setConnecting(true);
    setError('');
    try {
      const token = await connectGoogleCalendar();
      if (token) {
        await loadCalendarData(token);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect Google Calendar.');
    } finally {
      setConnecting(false);
    }
  };

  const handleCalendarChange = (nextId: string) => {
    setSelectedCalendarId(nextId);
    void loadCalendarData(undefined, nextId, rangeDays);
  };

  const handleRangeChange = (nextDays: 30 | 60 | 90) => {
    setRangeDays(nextDays);
    void loadCalendarData(undefined, selectedCalendarId, nextDays);
  };

  const toggleImportId = (id: string) => {
    setSelectedImportIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const togglePushId = (id: string) => {
    setSelectedPushIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleImportSelected = async () => {
    const chosen = googleEvents.filter((e) => selectedImportIds.has(e.id));
    if (chosen.length === 0) return;
    setImporting(true);
    setError('');
    try {
      for (const gEvt of chosen) {
        await addEvent(mapGoogleEventToDraft(gEvt));
      }
      showToast(
        `Imported ${chosen.length} ${chosen.length === 1 ? 'event' : 'events'} from Google Calendar`,
        'success'
      );
      setSelectedImportIds(new Set());
    } catch (err) {
      setError(formatFirestoreUserError(err, 'Could not import selected events.'));
    } finally {
      setImporting(false);
    }
  };

  const requestPushConfirmation = () => {
    const chosen = pushableLocalEvents.filter((e) => selectedPushIds.has(e.id));
    if (chosen.length === 0) return;
    const items = chosen.map((event) => {
      const matched = googleEventByMatchKey.get(normalizeMatchKey(event.title, event.startDate));
      return {
        event,
        existingGoogleEventId: matched?.id,
      };
    });
    setPendingAction({
      kind: 'push',
      calendarId: selectedCalendarId,
      calendarName: selectedCalendar?.summary || 'Primary calendar',
      items,
    });
  };

  const requestDeleteConfirmation = (googleEvent: GoogleCalendarEvent) => {
    setPendingAction({
      kind: 'delete',
      calendarId: selectedCalendarId,
      calendarName: selectedCalendar?.summary || 'Primary calendar',
      googleEvent,
    });
  };

  const executeConfirmedAction = async () => {
    if (!pendingAction) return;
    const token = getGoogleAccessToken();
    if (!token) {
      clearGoogleCalendarSession();
      setPendingAction(null);
      setError('Your Google Calendar session expired. Please sign in again.');
      return;
    }

    setExecutingAction(true);
    setError('');
    try {
      if (pendingAction.kind === 'push') {
        let created = 0;
        let updated = 0;
        for (const item of pendingAction.items) {
          if (item.existingGoogleEventId) {
            await updateGoogleCalendarEvent(
              token,
              pendingAction.calendarId,
              item.existingGoogleEventId,
              item.event
            );
            updated++;
          } else {
            await createGoogleCalendarEvent(token, pendingAction.calendarId, item.event);
            created++;
          }
        }
        const parts: string[] = [];
        if (created > 0) parts.push(`${created} added`);
        if (updated > 0) parts.push(`${updated} updated`);
        showToast(`Google Calendar synced (${parts.join(', ')})`, 'success');
        setSelectedPushIds(new Set());
        setPendingAction(null);
        await loadCalendarData(token, pendingAction.calendarId, rangeDays);
      } else {
        await deleteGoogleCalendarEvent(
          token,
          pendingAction.calendarId,
          pendingAction.googleEvent.id
        );
        showToast('Removed event from Google Calendar', 'success');
        setPendingAction(null);
        await loadCalendarData(token, pendingAction.calendarId, rangeDays);
      }
    } catch (err) {
      setPendingAction(null);
      if (err instanceof GoogleAuthExpiredError) {
        clearGoogleCalendarSession();
        setCalendars([]);
        setGoogleEvents([]);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : 'Google Calendar action failed.');
      }
    } finally {
      setExecutingAction(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gcal-modal-title"
    >
      <div
        className="fixed inset-0 bg-stone-950/50 backdrop-blur-[2px]"
        onClick={() => {
          if (!executingAction && !pendingAction) onClose();
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-2xl max-h-[calc(88dvh-var(--safe-top)-var(--safe-bottom))] bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Calendar className="w-5 h-5 text-brand-700 dark:text-gold-400 shrink-0" />
            <div className="min-w-0">
              <h2
                id="gcal-modal-title"
                className="font-display text-base font-bold text-stone-900 dark:text-stone-100 truncate"
              >
                Google Calendar sync
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                Import upcoming events or send RememberThings plans to Google Calendar
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Google Calendar sync"
            className="p-2 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {!isOnline && (
            <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Google Calendar sync requires an internet connection. Your local family calendar stays available offline.</span>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {!googleCalendarConnected ? (
            <div className="py-10 px-4 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 mx-auto flex items-center justify-center">
                <Calendar className="w-6 h-6 text-brand-700 dark:text-brand-300" />
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h3 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
                  Connect your Google Calendar
                </h3>
                <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                  Sign in with Google to browse your calendars, import upcoming events, or send family plans across. For your privacy, access tokens stay in memory for this session only and clear automatically when you reload or sign out.
                </p>
              </div>
              <div className="pt-1 flex justify-center">
                <GoogleSignInButton
                  onClick={() => void handleConnect()}
                  disabled={connecting || !isOnline}
                  label={connecting ? 'Connecting...' : 'Sign in with Google'}
                />
              </div>
            </div>
          ) : (
            <>
              {/* Calendar picker & refresh bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <label htmlFor="gcal-select" className="text-xs font-medium text-stone-600 dark:text-stone-400 shrink-0">
                    Calendar:
                  </label>
                  <select
                    id="gcal-select"
                    value={selectedCalendarId}
                    onChange={(e) => handleCalendarChange(e.target.value)}
                    disabled={loading}
                    className="flex-1 min-w-0 px-3 py-1.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                  >
                    {calendars.length === 0 ? (
                      <option value="primary">Primary calendar</option>
                    ) : (
                      calendars.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.summary}
                          {c.primary ? ' (Primary)' : ''}
                          {c.accessRole === 'reader' || c.accessRole === 'freeBusyReader'
                            ? ' — Read only'
                            : ''}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {activeTab === 'import' && (
                    <select
                      aria-label="Date range"
                      value={rangeDays}
                      onChange={(e) => handleRangeChange(Number(e.target.value) as 30 | 60 | 90)}
                      disabled={loading}
                      className="px-2.5 py-1.5 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-700 dark:text-stone-200"
                    >
                      <option value={30}>Next 30 days</option>
                      <option value={60}>Next 60 days</option>
                      <option value={90}>Next 90 days</option>
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadCalendarData(undefined, selectedCalendarId, rangeDays)}
                    disabled={loading}
                    title="Refresh Google Calendar"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
              </div>

              {/* Tabs */}
              <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab('import')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'import'
                      ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                  }`}
                >
                  <ArrowDownToLine className="w-3.5 h-3.5" />
                  Import from Google ({googleEvents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('push')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'push'
                      ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                  }`}
                >
                  <ArrowUpFromLine className="w-3.5 h-3.5" />
                  Send to Google ({pushableLocalEvents.length})
                </button>
              </div>

              {loading ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-stone-500 dark:text-stone-400 text-xs">
                  <Loader2 className="w-5 h-5 animate-spin text-brand-700 dark:text-gold-400" />
                  <span>Loading events from Google Calendar...</span>
                </div>
              ) : activeTab === 'import' ? (
                googleEvents.length === 0 ? (
                  <div className="py-10 text-center text-sm text-stone-500 dark:text-stone-400">
                    No upcoming events found in the next {rangeDays} days.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-stone-500 dark:text-stone-400 px-1">
                      <span>{selectedImportIds.size} selected to import into RememberThings</span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setSelectedImportIds(new Set(googleEvents.map((e) => e.id)))}
                          className="text-brand-800 dark:text-brand-300 hover:underline font-medium"
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedImportIds(new Set())}
                          className="hover:underline"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    <ul className="divide-y divide-[#ECE6D6] dark:divide-[#223250] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl overflow-hidden">
                      {googleEvents.map((gEvt) => {
                        const { startDate, endDate, allDay, startTime } = extractGoogleEventDates(gEvt);
                        const title = (gEvt.summary || 'Untitled event').trim();
                        const isDup =
                          existingLocalKeys.tags.has(`gcal:${gEvt.id}`) ||
                          existingLocalKeys.keys.has(normalizeMatchKey(title, startDate));
                        const checked = selectedImportIds.has(gEvt.id);
                        return (
                          <li
                            key={gEvt.id}
                            className="flex items-center gap-3 px-3.5 py-2.5 bg-[#FFFDF8] dark:bg-[#111A2B] hover:bg-[#F9F5E8] dark:hover:bg-[#152036] transition-colors"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleImportId(gEvt.id)}
                              aria-label={`Select ${title}`}
                              className="w-4 h-4 rounded accent-brand-700 shrink-0 cursor-pointer"
                            />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                                  {title}
                                </span>
                                {isDup && (
                                  <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                                    · Already on board
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums truncate">
                                {formatDateRange(startDate, endDate)}
                                {!allDay && startTime ? ` · ${startTime}` : ' · All day'}
                                {gEvt.location ? ` · ${gEvt.location}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {gEvt.htmlLink && isSafeHttpUrl(gEvt.htmlLink) && (
                                <a
                                  href={gEvt.htmlLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Open in Google Calendar"
                                  aria-label={`Open ${title} in Google Calendar`}
                                  className="p-1.5 text-stone-400 hover:text-stone-800 dark:hover:text-stone-100 rounded-lg transition-colors"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                              {canWriteSelectedCalendar && (
                                <button
                                  type="button"
                                  onClick={() => requestDeleteConfirmation(gEvt)}
                                  title="Delete from Google Calendar"
                                  aria-label={`Delete ${title} from Google Calendar`}
                                  className="p-1.5 text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )
              ) : (
                <div className="space-y-2">
                  {!canWriteSelectedCalendar && (
                    <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
                      This Google calendar is read-only. Pick a calendar you own or can edit to send events.
                    </div>
                  )}

                  {pushableLocalEvents.length === 0 ? (
                    <div className="py-10 text-center text-sm text-stone-500 dark:text-stone-400">
                      No upcoming RememberThings events in the next 6 months.
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between text-xs text-stone-500 dark:text-stone-400 px-1">
                        <span>{selectedPushIds.size} selected to send (confirmation required)</span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedPushIds(new Set(pushableLocalEvents.map((e) => e.id)))
                            }
                            className="text-brand-800 dark:text-brand-300 hover:underline font-medium"
                          >
                            Select all
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedPushIds(new Set())}
                            className="hover:underline"
                          >
                            Clear
                          </button>
                        </div>
                      </div>

                      <ul className="divide-y divide-[#ECE6D6] dark:divide-[#223250] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl overflow-hidden">
                        {pushableLocalEvents.map((ev) => {
                          const checked = selectedPushIds.has(ev.id);
                          const hasMatch = googleEventByMatchKey.has(
                            normalizeMatchKey(ev.title, ev.startDate)
                          );
                          return (
                            <li
                              key={ev.id}
                              className="flex items-center gap-3 px-3.5 py-2.5 bg-[#FFFDF8] dark:bg-[#111A2B] hover:bg-[#F9F5E8] dark:hover:bg-[#152036] transition-colors"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!canWriteSelectedCalendar}
                                onChange={() => togglePushId(ev.id)}
                                aria-label={`Select ${ev.title}`}
                                className="w-4 h-4 rounded accent-brand-700 shrink-0 cursor-pointer disabled:opacity-40"
                              />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                                    {ev.title}
                                  </span>
                                  {hasMatch && (
                                    <span className="text-[11px] font-medium text-brand-700 dark:text-gold-400">
                                      · Will update match
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums truncate">
                                  {formatDateRange(ev.startDate, ev.endDate)}
                                  {!ev.allDay && ev.startTime ? ` · ${ev.startTime}` : ' · All day'}
                                  {ev.location ? ` · ${ev.location}` : ''}
                                </p>
                              </div>
                              {checked && (
                                <Check className="w-4 h-4 text-brand-700 dark:text-gold-400 shrink-0" />
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-3 shrink-0 bg-[#FDFBF5] dark:bg-[#111A2B]">
          <div className="text-xs text-stone-500 dark:text-stone-400">
            {googleCalendarConnected ? (
              <button
                type="button"
                onClick={() => {
                  clearGoogleCalendarSession();
                  setCalendars([]);
                  setGoogleEvents([]);
                  showToast('Disconnected Google Calendar for this session');
                }}
                className="hover:underline text-stone-600 dark:text-stone-300"
              >
                Disconnect session
              </button>
            ) : (
              <span>Direct client-side sync</span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-white dark:hover:bg-[#1C2A45] rounded-xl transition-colors whitespace-nowrap"
            >
              Close
            </button>

            {googleCalendarConnected && activeTab === 'import' && (
              <button
                type="button"
                disabled={importing || selectedImportIds.size === 0}
                onClick={() => void handleImportSelected()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
              >
                {importing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Importing...
                  </>
                ) : (
                  <>
                    <ArrowDownToLine className="w-4 h-4" />
                    Import {selectedImportIds.size > 0 ? `(${selectedImportIds.size})` : ''}
                  </>
                )}
              </button>
            )}

            {googleCalendarConnected && activeTab === 'push' && (
              <button
                type="button"
                disabled={!canWriteSelectedCalendar || selectedPushIds.size === 0}
                onClick={requestPushConfirmation}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
              >
                <ArrowUpFromLine className="w-4 h-4" />
                Review &amp; send {selectedPushIds.size > 0 ? `(${selectedPushIds.size})` : ''}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Explicit custom confirmation modal for every mutating/destructive Google Calendar API call */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center p-4 pt-[max(1rem,var(--safe-top))] pb-[max(1rem,var(--safe-bottom))]"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="gcal-confirm-title"
        >
          <div
            className="fixed inset-0 bg-stone-950/60"
            onClick={() => {
              if (!executingAction) setPendingAction(null);
            }}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-md max-h-[calc(88dvh-var(--safe-top)-var(--safe-bottom))] overflow-y-auto bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl shadow-2xl p-6 space-y-4">
            {pendingAction.kind === 'push' ? (
              <>
                <div className="space-y-1.5">
                  <h3
                    id="gcal-confirm-title"
                    className="font-display text-base font-bold text-stone-900 dark:text-stone-100"
                  >
                    Confirm Google Calendar changes
                  </h3>
                  <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                    You are about to modify <strong className="text-stone-900 dark:text-stone-100">{pendingAction.calendarName}</strong> by syncing{' '}
                    {pendingAction.items.length}{' '}
                    {pendingAction.items.length === 1 ? 'event' : 'events'}:
                  </p>
                </div>

                <ul className="max-h-48 overflow-y-auto divide-y divide-[#ECE6D6] dark:divide-[#223250] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs">
                  {pendingAction.items.map(({ event, existingGoogleEventId }) => (
                    <li key={event.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-stone-900 dark:text-stone-100 truncate">
                          {event.title}
                        </p>
                        <p className="text-stone-500 dark:text-stone-400 tabular-nums">
                          {formatDateRange(event.startDate, event.endDate)}
                          {!event.allDay && event.startTime ? ` · ${event.startTime}` : ''}
                        </p>
                      </div>
                      <span className="text-[11px] font-medium text-brand-700 dark:text-gold-400 shrink-0">
                        {existingGoogleEventId ? 'Update' : 'Create'}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={executingAction}
                    onClick={() => setPendingAction(null)}
                    className="px-4 py-2 text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={executingAction}
                    onClick={() => void executeConfirmedAction()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-50 rounded-xl transition-colors"
                  >
                    {executingAction && <Loader2 className="w-4 h-4 animate-spin" />}
                    {executingAction ? 'Syncing...' : 'Confirm'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-1.5">
                  <h3
                    id="gcal-confirm-title"
                    className="font-display text-base font-bold text-rose-700 dark:text-rose-400"
                  >
                    Delete from Google Calendar?
                  </h3>
                  <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                    This will permanently delete{' '}
                    <strong className="text-stone-900 dark:text-stone-100">
                      {pendingAction.googleEvent.summary || 'Untitled event'}
                    </strong>{' '}
                    from <strong className="text-stone-900 dark:text-stone-100">{pendingAction.calendarName}</strong>. Your RememberThings board will not be changed.
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={executingAction}
                    onClick={() => setPendingAction(null)}
                    className="px-4 py-2 text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={executingAction}
                    onClick={() => void executeConfirmedAction()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-xl transition-colors"
                  >
                    {executingAction && <Loader2 className="w-4 h-4 animate-spin" />}
                    {executingAction ? 'Deleting...' : 'Confirm delete'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
