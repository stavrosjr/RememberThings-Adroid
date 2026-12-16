import type { PluginListenerHandle } from '@capacitor/core';
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';
import type { AppView, AppointmentLetter, FamilyEvent, ReminderNote } from '../types';
import { addDaysISO, getTodayISO, parseISODate } from '../utils/dateUtils';
import { expandSingleEventOccurrences } from '../utils/recurrenceUtils';
import { isNativePlatform } from './nativePlatform';

const PREFS_STORAGE_KEY = 'rememberthings_notif_prefs_v1';
const SCHEDULED_IDS_KEY = 'rememberthings_scheduled_notif_ids_v1';
const SCHEDULED_COUNT_KEY = 'rememberthings_scheduled_notif_count_v1';
const ANDROID_CHANNEL_ID = 'rememberthings_reminders';
const MAX_SCHEDULED_NOTIFICATIONS = 50;
const LOOKAHEAD_DAYS = 14;

export type NotificationLeadMinutes = 30 | 60 | 120 | 180;

export interface NotificationPreferences {
  enabled: boolean;
  eveningBeforeEnabled: boolean;
  morningOfEnabled: boolean;
  timedLeadMinutes: NotificationLeadMinutes;
  quietHoursEnabled: boolean;
  lastReconciledAt: number | null;
}

export interface NotificationTapPayload {
  view: AppView;
  dateISO?: string;
  eventId?: string;
  letterId?: string;
}

const DEFAULT_PREFS: NotificationPreferences = {
  enabled: false,
  eveningBeforeEnabled: true,
  morningOfEnabled: true,
  timedLeadMinutes: 120,
  quietHoursEnabled: true,
  lastReconciledAt: null,
};

const prefsListeners = new Set<(prefs: NotificationPreferences) => void>();
let channelCreated = false;

export function getNotificationPrefs(): NotificationPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_PREFS };
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>;
    const validLead =
      parsed.timedLeadMinutes === 30 ||
      parsed.timedLeadMinutes === 60 ||
      parsed.timedLeadMinutes === 120 ||
      parsed.timedLeadMinutes === 180
        ? parsed.timedLeadMinutes
        : 120;
    return {
      enabled: Boolean(parsed.enabled),
      eveningBeforeEnabled:
        typeof parsed.eveningBeforeEnabled === 'boolean' ? parsed.eveningBeforeEnabled : true,
      morningOfEnabled:
        typeof parsed.morningOfEnabled === 'boolean' ? parsed.morningOfEnabled : true,
      timedLeadMinutes: validLead,
      quietHoursEnabled:
        typeof parsed.quietHoursEnabled === 'boolean' ? parsed.quietHoursEnabled : true,
      lastReconciledAt:
        typeof parsed.lastReconciledAt === 'number' ? parsed.lastReconciledAt : null,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveNotificationPrefs(
  patch: Partial<NotificationPreferences>
): NotificationPreferences {
  const next = { ...getNotificationPrefs(), ...patch };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }
  prefsListeners.forEach((fn) => fn(next));
  return next;
}

export function subscribeNotificationPrefs(
  listener: (prefs: NotificationPreferences) => void
): () => void {
  prefsListeners.add(listener);
  return () => {
    prefsListeners.delete(listener);
  };
}

export function getScheduledNotificationCount(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(SCHEDULED_COUNT_KEY);
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

export async function ensureAndroidNotificationChannel(): Promise<void> {
  if (!isNativePlatform() || channelCreated) return;
  try {
    await LocalNotifications.createChannel({
      id: ANDROID_CHANNEL_ID,
      name: 'RememberThings Reminders',
      description: 'Upcoming family events, hospital appointments, school alerts, and reminders',
      importance: 4,
      vibration: true,
      visibility: 1,
    });
    channelCreated = true;
  } catch {
    // ignore on platforms that do not support channels
  }
}

export async function getNotificationPermissionStatus(): Promise<
  'granted' | 'denied' | 'prompt' | 'prompt-with-rationale' | 'unavailable'
> {
  if (!isNativePlatform()) return 'unavailable';
  try {
    const res = await LocalNotifications.checkPermissions();
    return res.display;
  } catch {
    return 'unavailable';
  }
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (!isNativePlatform()) return false;
  try {
    await ensureAndroidNotificationChannel();
    const current = await LocalNotifications.checkPermissions();
    if (current.display === 'granted') return true;
    const requested = await LocalNotifications.requestPermissions();
    return requested.display === 'granted';
  } catch {
    return false;
  }
}

function formatEventTime(timeStr: string): string {
  const [rawH = '0', rawM = '0'] = timeStr.trim().split(':');
  const h = Number(rawH);
  const m = Number(rawM);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return timeStr;
  return `${String(Math.max(0, Math.min(23, Math.floor(h)))).padStart(2, '0')}:${String(Math.max(0, Math.min(59, Math.floor(m)))).padStart(2, '0')}`;
}

function computeDeterministicId(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 1000 + (Math.abs(hash) % 1999990000);
}

function makeLocalDateTime(dateISO: string, hour: number, minute: number): Date {
  const base = parseISODate(dateISO);
  return new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0);
}

function applyQuietHours(candidate: Date, quietHoursEnabled: boolean): Date {
  if (!quietHoursEnabled) return candidate;
  const h = candidate.getHours();
  if (h >= 22) {
    // Move late-night reminders earlier to 21:30 on the same evening
    return new Date(
      candidate.getFullYear(),
      candidate.getMonth(),
      candidate.getDate(),
      21,
      30,
      0,
      0
    );
  }
  if (h < 7) {
    // Hold early-morning alerts until 07:00
    return new Date(
      candidate.getFullYear(),
      candidate.getMonth(),
      candidate.getDate(),
      7,
      0,
      0,
      0
    );
  }
  return candidate;
}

function readPreviousScheduledIds(): number[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SCHEDULED_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is number => typeof id === 'number' && Number.isFinite(id))
      : [];
  } catch {
    return [];
  }
}

function writePreviousScheduledIds(ids: number[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SCHEDULED_IDS_KEY, JSON.stringify(ids));
    window.localStorage.setItem(SCHEDULED_COUNT_KEY, String(ids.length));
  } catch {
    // ignore storage errors
  }
}

export async function cancelAllScheduledReminders(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    const pending = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
    const prevIds = readPreviousScheduledIds();
    const idSet = new Set<number>([
      ...prevIds,
      ...pending.notifications.map((n) => n.id),
    ]);
    if (idSet.size > 0) {
      await LocalNotifications.cancel({
        notifications: Array.from(idSet).map((id) => ({ id })),
      });
    }
    writePreviousScheduledIds([]);
  } catch {
    // ignore cancellation failures
  }
}

interface CandidateNotification {
  fireAt: Date;
  schema: LocalNotificationSchema;
}

export async function reconcileLocalNotifications(params: {
  events: FamilyEvent[];
  reminders: ReminderNote[];
  letters: AppointmentLetter[];
  prefs?: NotificationPreferences;
}): Promise<number> {
  if (!isNativePlatform()) return 0;
  const prefs = params.prefs || getNotificationPrefs();

  if (!prefs.enabled) {
    await cancelAllScheduledReminders();
    return 0;
  }

  const perm = await getNotificationPermissionStatus();
  if (perm !== 'granted') {
    return 0;
  }

  await ensureAndroidNotificationChannel();

  let allowExact = false;
  try {
    const exactSetting = await LocalNotifications.checkExactNotificationSetting();
    allowExact = exactSetting.exact_alarm === 'granted';
  } catch {
    allowExact = false;
  }

  const todayISO = getTodayISO();
  const horizonISO = addDaysISO(todayISO, LOOKAHEAD_DAYS);
  const nowMs = Date.now();
  const minFireMs = nowMs + 30_000;

  const letterByEventId = new Map<string, AppointmentLetter>();
  for (const letter of params.letters) {
    if (letter.eventId) {
      letterByEventId.set(letter.eventId, letter);
    }
  }

  const candidates: CandidateNotification[] = [];
  const seenKeys = new Set<string>();

  const pushCandidate = (
    uniqueKey: string,
    fireAtRaw: Date,
    title: string,
    body: string,
    extra: NotificationTapPayload
  ) => {
    const fireAt = applyQuietHours(fireAtRaw, prefs.quietHoursEnabled);
    if (fireAt.getTime() < minFireMs) return;
    if (seenKeys.has(uniqueKey)) return;
    seenKeys.add(uniqueKey);

    candidates.push({
      fireAt,
      schema: {
        id: computeDeterministicId(uniqueKey),
        title: title.slice(0, 80),
        body: body.slice(0, 200),
        channelId: ANDROID_CHANNEL_ID,
        smallIcon: 'ic_stat_icon_config_sample',
        iconColor: '#203151',
        autoCancel: true,
        isExactNotification: allowExact,
        schedule: {
          at: fireAt,
          allowWhileIdle: true,
        },
        extra,
      },
    });
  };

  for (const event of params.events) {
    const occurrences = expandSingleEventOccurrences(event, todayISO, horizonISO);
    for (const occ of occurrences) {
      const occDate = occ.startDate;
      const linkedLetter =
        (event.letterId
          ? params.letters.find((l) => l.id === event.letterId)
          : undefined) || letterByEventId.get(event.id);
      const tapPayload: NotificationTapPayload = linkedLetter
        ? {
            view: 'letter',
            letterId: linkedLetter.id,
            eventId: event.id,
            dateISO: occDate,
          }
        : {
            view: 'planner',
            eventId: event.id,
            dateISO: occDate,
          };

      const placeNote = event.location ? ` · ${event.location}` : '';
      const timeLabel = !event.allDay && event.startTime ? ` at ${formatEventTime(event.startTime)}` : '';

      if (prefs.eveningBeforeEnabled) {
        const eveDate = addDaysISO(occDate, -1);
        const eveFire = makeLocalDateTime(eveDate, 19, 0);
        const eveTitle =
          event.category === 'health'
            ? `Tomorrow: ${event.title}`
            : event.category === 'birthday'
              ? `Birthday tomorrow: ${event.title}`
              : `Tomorrow: ${event.title}`;
        const eveBody = `${occDate}${timeLabel}${placeNote}`;
        pushCandidate(
          `evt_eve_${occ.occurrenceKey}`,
          eveFire,
          eveTitle,
          eveBody,
          tapPayload
        );
      }

      if (!event.allDay && event.startTime) {
        const [hh, mm] = event.startTime.split(':').map(Number);
        if (Number.isFinite(hh) && Number.isFinite(mm)) {
          const eventStart = makeLocalDateTime(occDate, hh, mm);
          const leadFire = new Date(eventStart.getTime() - prefs.timedLeadMinutes * 60_000);
          const leadLabel =
            prefs.timedLeadMinutes >= 60
              ? `In ${prefs.timedLeadMinutes / 60}h`
              : `In ${prefs.timedLeadMinutes}m`;
          pushCandidate(
            `evt_lead_${occ.occurrenceKey}_${prefs.timedLeadMinutes}`,
            leadFire,
            `${leadLabel}: ${event.title}`,
            `Starts at ${formatEventTime(event.startTime)}${placeNote}`,
            tapPayload
          );
        }
      } else if (prefs.morningOfEnabled) {
        const morningFire = makeLocalDateTime(occDate, 8, 0);
        pushCandidate(
          `evt_am_${occ.occurrenceKey}`,
          morningFire,
          event.category === 'birthday' ? `Today's birthday: ${event.title}` : `Today: ${event.title}`,
          `${event.category === 'inset' ? 'Inset day / no school' : 'All day'}${placeNote}`,
          tapPayload
        );
      }
    }
  }

  for (const reminder of params.reminders) {
    if (reminder.completed || !reminder.dueDate) continue;
    if (reminder.dueDate < todayISO || reminder.dueDate > horizonISO) continue;
    const tapPayload: NotificationTapPayload = {
      view: 'notes',
      dateISO: reminder.dueDate,
    };
    if (prefs.eveningBeforeEnabled) {
      const eveDate = addDaysISO(reminder.dueDate, -1);
      pushCandidate(
        `rem_eve_${reminder.id}_${reminder.dueDate}`,
        makeLocalDateTime(eveDate, 19, 0),
        `Reminder tomorrow: ${reminder.title}`,
        `Due ${reminder.dueDate}`,
        tapPayload
      );
    }
    if (prefs.morningOfEnabled) {
      pushCandidate(
        `rem_am_${reminder.id}_${reminder.dueDate}`,
        makeLocalDateTime(reminder.dueDate, 8, 0),
        `Reminder today: ${reminder.title}`,
        reminder.notes ? reminder.notes : 'Tap to review in Reminders',
        tapPayload
      );
    }
  }

  candidates.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime());
  const selected = candidates.slice(0, MAX_SCHEDULED_NOTIFICATIONS).map((c) => c.schema);

  await cancelAllScheduledReminders();
  if (selected.length > 0) {
    await LocalNotifications.schedule({ notifications: selected });
    writePreviousScheduledIds(selected.map((n) => n.id));
  } else {
    writePreviousScheduledIds([]);
  }

  saveNotificationPrefs({ lastReconciledAt: Date.now() });
  return selected.length;
}

export async function sendTestLocalNotification(): Promise<boolean> {
  if (!isNativePlatform()) return false;
  const granted = await requestNotificationPermission();
  if (!granted) return false;

  await ensureAndroidNotificationChannel();

  let allowExact = false;
  try {
    const exactSetting = await LocalNotifications.checkExactNotificationSetting();
    allowExact = exactSetting.exact_alarm === 'granted';
  } catch {
    allowExact = false;
  }

  const fireAt = new Date(Date.now() + 3000);
  await LocalNotifications.schedule({
    notifications: [
      {
        id: 999999,
        title: 'RememberThings notifications are ready',
        body: 'Upcoming appointments, school days, birthdays, and reminders will appear here.',
        channelId: ANDROID_CHANNEL_ID,
        smallIcon: 'ic_stat_icon_config_sample',
        iconColor: '#203151',
        autoCancel: true,
        isExactNotification: allowExact,
        schedule: {
          at: fireAt,
          allowWhileIdle: true,
        },
        extra: {
          view: 'planner',
          dateISO: getTodayISO(),
        } satisfies NotificationTapPayload,
      },
    ],
  });
  return true;
}

export function subscribeNotificationTap(
  onTap: (payload: NotificationTapPayload) => void
): () => void {
  if (!isNativePlatform()) return () => {};
  let listenerHandle: PluginListenerHandle | null = null;
  let cancelled = false;

  void LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
    const extra = action.notification?.extra as Partial<NotificationTapPayload> | undefined;
    if (!extra || !extra.view) {
      onTap({ view: 'planner' });
      return;
    }
    onTap({
      view: extra.view,
      dateISO: typeof extra.dateISO === 'string' ? extra.dateISO : undefined,
      eventId: typeof extra.eventId === 'string' ? extra.eventId : undefined,
      letterId: typeof extra.letterId === 'string' ? extra.letterId : undefined,
    });
  })
    .then((handle) => {
      if (cancelled) {
        void handle.remove();
      } else {
        listenerHandle = handle;
      }
    })
    .catch(() => {});

  return () => {
    cancelled = true;
    if (listenerHandle) {
      void listenerHandle.remove().catch(() => {});
    }
  };
}
