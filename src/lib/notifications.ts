import type { PluginListenerHandle } from '@capacitor/core';
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';
import type { AppView, AppointmentLetter, FamilyEvent, FamilyProfile, ReminderNote, SchoolTimetable } from '../types';
import { isBirthdayCategory } from '../data/categories';
import { BIN_REMINDER_ID, isBinCollectionEvent } from '../utils/binCollectionUtils';
import { addDaysISO, getTodayISO, parseISODate } from '../utils/dateUtils';
import { expandSingleEventOccurrences } from '../utils/recurrenceUtils';
import { deriveTimetableDayExtrasForDate, isPeKitReminder, type PublicBankHoliday } from '../utils/schoolCalendarUtils';
import { isUKOccasionEvent } from '../utils/ukOccasions';
import { isNativePlatform } from './nativePlatform';

const PREFS_STORAGE_KEY = 'rememberthings_notif_prefs_v1';
const SCHEDULED_IDS_KEY = 'rememberthings_scheduled_notif_ids_v1';
const SCHEDULED_COUNT_KEY = 'rememberthings_scheduled_notif_count_v1';

export const ANDROID_CHANNEL_ID = 'rememberthings_reminders';
export const ANDROID_BRIEFING_CHANNEL_ID = 'rememberthings_daily_briefing';
export const DAILY_BRIEFING_NOTIFICATION_ID = 100000;

const MAX_SCHEDULED_NOTIFICATIONS = 50;
const LOOKAHEAD_DAYS = 14;

export type NotificationLeadMinutes = 30 | 60 | 120 | 180;

export interface NotificationPreferences {
  enabled: boolean;
  persistentDailyEnabled: boolean;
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

export interface DailyTimelineSummary {
  title: string;
  body: string;
  inboxList: string[];
  largeBody: string;
  summaryText: string;
  itemCount: number;
}

const DEFAULT_PREFS: NotificationPreferences = {
  enabled: false,
  persistentDailyEnabled: true,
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
      persistentDailyEnabled:
        typeof parsed.persistentDailyEnabled === 'boolean'
          ? parsed.persistentDailyEnabled
          : true,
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
    // 1. Timed Reminders Alert Channel (High Importance with Sound & Vibration)
    await LocalNotifications.createChannel({
      id: ANDROID_CHANNEL_ID,
      name: 'RememberThings Reminders',
      description: 'Upcoming family events, hospital appointments, school alerts, and reminders',
      importance: 4,
      vibration: true,
      visibility: 1,
    });

    // 2. Ongoing Daily Schedule Briefing Channel (Low Importance, Silent, Non-Intrusive Updates)
    await LocalNotifications.createChannel({
      id: ANDROID_BRIEFING_CHANNEL_ID,
      name: "Today's Schedule Briefing",
      description: 'Ongoing sticky summary of today\'s schedule, appointments, school lessons, and tasks',
      importance: 2,
      vibration: false,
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
  if (isNativePlatform()) {
    try {
      const res = await LocalNotifications.checkPermissions();
      return res.display;
    } catch {
      return 'unavailable';
    }
  }

  // Web Browser / PWA Notification Permission
  if (typeof window !== 'undefined' && 'Notification' in window) {
    const perm = Notification.permission;
    if (perm === 'granted') return 'granted';
    if (perm === 'denied') return 'denied';
    return 'prompt';
  }

  return 'unavailable';
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (isNativePlatform()) {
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

  // Web Browser / PWA Notification Request
  if (typeof window !== 'undefined' && 'Notification' in window) {
    try {
      const perm = await Notification.requestPermission();
      return perm === 'granted';
    } catch {
      return false;
    }
  }

  return false;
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
  if (isNativePlatform()) {
    try {
      const pending = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
      const prevIds = readPreviousScheduledIds();
      const idSet = new Set<number>([
        ...prevIds,
        ...pending.notifications.map((n) => n.id),
        DAILY_BRIEFING_NOTIFICATION_ID,
      ]);
      if (idSet.size > 0) {
        await LocalNotifications.cancel({
          notifications: Array.from(idSet).map((id) => ({ id })),
        });
      }
      try {
        await LocalNotifications.removeDeliveredNotifications({
          notifications: [{ id: DAILY_BRIEFING_NOTIFICATION_ID, title: '', body: '' }],
        });
      } catch {
        // ignore delivery removal errors
      }
      writePreviousScheduledIds([]);
    } catch {
      // ignore cancellation failures
    }
  }
}

/**
 * Builds a compact chronological timeline summary of today's events, school lessons, and tasks.
 */
export function buildDailyTimelineSummary(params: {
  events: FamilyEvent[];
  reminders: ReminderNote[];
  letters?: AppointmentLetter[];
  timetables?: SchoolTimetable[];
  profiles?: FamilyProfile[];
  publicBankHolidays?: PublicBankHoliday[];
  todayISO?: string;
}): DailyTimelineSummary {
  const todayISO = params.todayISO || getTodayISO();

  interface TimelineEntry {
    timeMinutes: number; // 0..1440 for sorting, or 9000+ for untimed
    displayTime: string;
    label: string;
    detail?: string;
    kind: 'birthday' | 'timed' | 'all-day' | 'school-gear' | 'task';
  }

  const entries: TimelineEntry[] = [];
  let hasBinEventToday = false;

  // 1. Events today: Main timed events, Birthdays, Bin collections, and All-Day milestones
  for (const event of params.events) {
    const occurrences = expandSingleEventOccurrences(event, todayISO, todayISO);
    for (const _occ of occurrences) {
      if (isBinCollectionEvent(event)) {
        hasBinEventToday = true;
        entries.push({
          timeMinutes: 9150,
          displayTime: '🗑️',
          label: event.title,
          detail: event.location || undefined,
          kind: 'school-gear',
        });
      } else if (isUKOccasionEvent(event)) {
        entries.push({
          timeMinutes: 9100,
          displayTime: '✨',
          label: `UK occasion: ${event.title}`,
          detail: event.location || undefined,
          kind: 'all-day',
        });
      } else if (isBirthdayCategory(event.category)) {
        entries.push({
          timeMinutes: -1, // Highlight birthdays at the very top of the day
          displayTime: '🎂',
          label: `Birthday: ${event.title}`,
          detail: event.location || undefined,
          kind: 'birthday',
        });
      } else if (!event.allDay && event.startTime) {
        const [hh = 0, mm = 0] = event.startTime.split(':').map(Number);
        const mins = hh * 60 + mm;
        entries.push({
          timeMinutes: mins,
          displayTime: formatEventTime(event.startTime),
          label: event.title,
          detail: event.location || undefined,
          kind: 'timed',
        });
      } else {
        const labelPrefix =
          event.category === 'inset'
            ? 'School inset day'
            : event.category === 'school_holiday'
              ? 'School holiday'
              : event.category === 'bank_holiday'
                ? 'Bank holiday'
                : 'All day';
        entries.push({
          timeMinutes: 9100,
          displayTime: 'All day',
          label: `${labelPrefix}: ${event.title}`,
          detail: event.location || undefined,
          kind: 'all-day',
        });
      }
    }
  }

  // 2. School things to remember (PE kit, swimming bag, catering/cooking ingredients)
  // Note: Period-by-period class timetable lessons (Maths, Science, etc.) are intentionally omitted.
  let hasDerivedPe = false;
  if (params.timetables && params.timetables.length > 0) {
    try {
      const extras = deriveTimetableDayExtrasForDate(todayISO, {
        timetables: params.timetables,
        profiles: params.profiles || [],
        events: params.events,
        publicBankHolidays: params.publicBankHolidays || [],
        todayISO,
      });

      if (extras.peKit) {
        hasDerivedPe = true;
        entries.push({
          timeMinutes: 9200,
          displayTime: '🎒',
          label: extras.peKit.label,
          kind: 'school-gear',
        });
      }

      for (const ing of extras.ingredients) {
        const prefix = ing.childName ? `${ing.childName}: ` : '';
        const itemsText = ing.rawText ? ing.rawText.replace(/\n+/g, ', ') : ing.items.join(', ');
        entries.push({
          timeMinutes: 9250,
          displayTime: '🍳',
          label: `${prefix}${ing.subject} ingredients (${itemsText || 'prep required'})`,
          kind: 'school-gear',
        });
      }
    } catch {
      // fallback gracefully if extras calculation encounters missing metadata
    }
  }

  // 3. Reminders due today (including kit reminders not derived above and general tasks)
  for (const rem of params.reminders) {
    if (rem.completed || rem.dueDate !== todayISO) continue;

    // Avoid duplicate PE kit or bin collection entry if already derived above
    if (hasDerivedPe && isPeKitReminder(rem)) continue;
    if (hasBinEventToday && rem.id === BIN_REMINDER_ID) continue;

    const isSchoolTopic = rem.topic === 'school';
    entries.push({
      timeMinutes: isSchoolTopic ? 9300 : 9500,
      displayTime: isSchoolTopic ? '🎒' : '•',
      label: rem.title,
      detail: rem.notes || undefined,
      kind: isSchoolTopic ? 'school-gear' : 'task',
    });
  }

  // Sort entries: birthdays first (-1), then timed items (0..1440), then all-day, school gear, tasks
  entries.sort((a, b) => {
    if (a.timeMinutes !== b.timeMinutes) return a.timeMinutes - b.timeMinutes;
    return a.label.localeCompare(b.label);
  });

  const itemCount = entries.length;

  if (itemCount === 0) {
    return {
      title: "Today's Schedule",
      body: 'Nothing scheduled for today. Enjoy your day!',
      inboxList: ['No events or reminders for today.'],
      largeBody: 'Nothing scheduled for today.',
      summaryText: 'My Day · Clear',
      itemCount: 0,
    };
  }

  const formattedLines = entries.map((entry) => {
    if (entry.kind === 'task') {
      return `• ${entry.label}`;
    }
    if (entry.kind === 'birthday') {
      return `${entry.label}${entry.detail ? ` (${entry.detail})` : ''}`;
    }
    if (entry.kind === 'school-gear') {
      return `${entry.displayTime} ${entry.label}`;
    }
    if (entry.kind === 'all-day') {
      return `${entry.label}${entry.detail ? ` (${entry.detail})` : ''}`;
    }
    return `${entry.displayTime} – ${entry.label}${entry.detail ? ` (${entry.detail})` : ''}`;
  });

  // Pick concise collapsed body preview highlighting birthdays, next timed events, or key school gear
  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const birthdayItem = entries.find((e) => e.kind === 'birthday');
  const nextUpcoming = entries.find((e) => e.timeMinutes >= currentMinutes && e.timeMinutes < 9000);
  const gearItem = entries.find((e) => e.kind === 'school-gear');

  let body = '';
  if (birthdayItem) {
    if (nextUpcoming) {
      body = `${birthdayItem.label} · Next: ${nextUpcoming.displayTime} ${nextUpcoming.label}`;
    } else if (gearItem) {
      body = `${birthdayItem.label} · ${gearItem.label}`;
    } else {
      body = `${birthdayItem.label}${itemCount > 1 ? ` · +${itemCount - 1} more today` : ''}`;
    }
  } else if (nextUpcoming) {
    const remainingCount = entries.filter((e) => e !== nextUpcoming).length;
    body = `Next: ${nextUpcoming.displayTime} ${nextUpcoming.label}${
      remainingCount > 0 ? ` · +${remainingCount} more today` : ''
    }`;
  } else if (gearItem) {
    body = `${gearItem.label}${itemCount > 1 ? ` · +${itemCount - 1} more items` : ''}`;
  } else {
    body = formattedLines.slice(0, 2).join(' · ');
    if (formattedLines.length > 2) {
      body += ` · +${formattedLines.length - 2} more`;
    }
  }

  // Android inboxList max 5 lines
  const inboxList: string[] = [];
  if (formattedLines.length <= 5) {
    inboxList.push(...formattedLines);
  } else {
    inboxList.push(...formattedLines.slice(0, 4));
    inboxList.push(`+ ${formattedLines.length - 4} more on My Day`);
  }

  const title = `Today's Schedule (${itemCount} ${itemCount === 1 ? 'item' : 'items'})`;
  const summaryText = `${itemCount} ${itemCount === 1 ? 'item' : 'items'} today`;
  const largeBody = formattedLines.join('\n');

  return {
    title,
    body,
    inboxList,
    largeBody,
    summaryText,
    itemCount,
  };
}

interface CandidateNotification {
  fireAt: Date;
  schema: LocalNotificationSchema;
}

export async function reconcileLocalNotifications(params: {
  events: FamilyEvent[];
  reminders: ReminderNote[];
  letters: AppointmentLetter[];
  timetables?: SchoolTimetable[];
  profiles?: FamilyProfile[];
  publicBankHolidays?: PublicBankHoliday[];
  prefs?: NotificationPreferences;
}): Promise<number> {
  const prefs = params.prefs || getNotificationPrefs();

  if (!prefs.enabled) {
    await cancelAllScheduledReminders();
    return 0;
  }

  const perm = await getNotificationPermissionStatus();
  if (perm !== 'granted') {
    return 0;
  }

  const todayISO = getTodayISO();
  const briefing = buildDailyTimelineSummary({
    events: params.events,
    reminders: params.reminders,
    letters: params.letters,
    timetables: params.timetables,
    profiles: params.profiles,
    publicBankHolidays: params.publicBankHolidays,
    todayISO,
  });

  // --- 1. WEB / PWA NOTIFICATION SYNC ---
  if (!isNativePlatform()) {
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      if (prefs.persistentDailyEnabled) {
        try {
          if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg && 'showNotification' in reg) {
              await reg.showNotification(briefing.title, {
                body: briefing.largeBody || briefing.body,
                tag: 'rememberthings-daily-briefing',
                icon: '/assets/rememberthings_icon.jpg',
                badge: '/assets/rememberthings_icon.jpg',
                data: { view: 'planner', dateISO: todayISO },
              });
            } else {
              new Notification(briefing.title, {
                body: briefing.body,
                tag: 'rememberthings-daily-briefing',
                icon: '/assets/rememberthings_icon.jpg',
              });
            }
          }
        } catch {
          // ignore web notification dispatch errors
        }
      }
    }
    saveNotificationPrefs({ lastReconciledAt: Date.now() });
    return briefing.itemCount;
  }

  // --- 2. ANDROID NATIVE NOTIFICATION SYNC ---
  await ensureAndroidNotificationChannel();

  let allowExact = false;
  try {
    const exactSetting = await LocalNotifications.checkExactNotificationSetting();
    allowExact = exactSetting.exact_alarm === 'granted';
  } catch {
    allowExact = false;
  }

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

  // Timed Advance Alerts & Morning/Evening Summaries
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
          event.category === 'health' || isUKOccasionEvent(event)
            ? `Tomorrow: ${event.title}`
            : isBirthdayCategory(event.category)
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
          isBirthdayCategory(event.category) && !isUKOccasionEvent(event)
            ? `Today's birthday: ${event.title}`
            : `Today: ${event.title}`,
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

  // Add the Persistent Daily Briefing Notification if enabled
  const notificationsToSchedule: LocalNotificationSchema[] = [...selected];

  if (prefs.persistentDailyEnabled) {
    notificationsToSchedule.push({
      id: DAILY_BRIEFING_NOTIFICATION_ID,
      title: briefing.title,
      body: briefing.body,
      inboxList: briefing.inboxList,
      largeBody: briefing.largeBody,
      summaryText: briefing.summaryText,
      channelId: ANDROID_BRIEFING_CHANNEL_ID,
      smallIcon: 'ic_stat_icon_config_sample',
      iconColor: '#203151',
      ongoing: true,
      autoCancel: false,
      schedule: {
        at: new Date(Date.now() + 500),
      },
      extra: {
        view: 'planner',
        dateISO: todayISO,
      } satisfies NotificationTapPayload,
    });
  } else {
    // If persistent daily briefing is disabled, remove any existing delivered briefing
    try {
      await LocalNotifications.removeDeliveredNotifications({
        notifications: [{ id: DAILY_BRIEFING_NOTIFICATION_ID, title: '', body: '' }],
      });
    } catch {
      // ignore
    }
  }

  await cancelAllScheduledReminders();
  if (notificationsToSchedule.length > 0) {
    await LocalNotifications.schedule({ notifications: notificationsToSchedule });
    writePreviousScheduledIds(notificationsToSchedule.map((n) => n.id));
  } else {
    writePreviousScheduledIds([]);
  }

  saveNotificationPrefs({ lastReconciledAt: Date.now() });
  return notificationsToSchedule.length;
}

export async function sendTestLocalNotification(
  type: 'alert' | 'briefing' = 'alert',
  overrideSummary?: DailyTimelineSummary
): Promise<boolean> {
  const granted = await requestNotificationPermission();
  if (!granted) return false;

  const todayISO = getTodayISO();

  // Web Browser fallback
  if (!isNativePlatform()) {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        if (type === 'briefing') {
          const summary = overrideSummary || {
            title: "Today's Schedule (4 items)",
            body: 'Birthday: Leo · Next: 11:30 Hospital ENT (St. Thomas) · +2 more',
            inboxList: [
              '🎂 Birthday: Leo',
              '11:30 – Hospital ENT Appointment (St. Thomas)',
              '15:30 – Pick up Leo from School',
              '🎒 PE kit · Leo',
              '• Sign school trip consent form',
            ],
            largeBody:
              '🎂 Birthday: Leo\n11:30 – Hospital ENT Appointment (St. Thomas)\n15:30 – Pick up Leo from School\n🎒 PE kit · Leo\n• Sign school trip consent form',
            summaryText: '4 items today',
            itemCount: 4,
          };
          new Notification(summary.title, {
            body: summary.largeBody,
            tag: 'rememberthings-daily-briefing',
            icon: '/assets/rememberthings_icon.jpg',
          });
        } else {
          new Notification('RememberThings notification ready', {
            body: 'Upcoming appointments, school days, birthdays, and reminders will appear here.',
            tag: 'rememberthings-test',
            icon: '/assets/rememberthings_icon.jpg',
          });
        }
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  // Native Android
  await ensureAndroidNotificationChannel();

  if (type === 'briefing') {
    const summary = overrideSummary || {
      title: "Today's Schedule (4 items)",
      body: 'Birthday: Leo · Next: 11:30 Hospital ENT (St. Thomas) · +2 more',
      inboxList: [
        '🎂 Birthday: Leo',
        '11:30 – Hospital ENT Appointment (St. Thomas)',
        '15:30 – Pick up Leo from School',
        '🎒 PE kit · Leo',
        '• Sign school trip consent form',
      ],
      largeBody:
        '🎂 Birthday: Leo\n11:30 – Hospital ENT Appointment (St. Thomas)\n15:30 – Pick up Leo from School\n🎒 PE kit · Leo\n• Sign school trip consent form',
      summaryText: '4 items today',
      itemCount: 4,
    };

    await LocalNotifications.schedule({
      notifications: [
        {
          id: DAILY_BRIEFING_NOTIFICATION_ID,
          title: summary.title,
          body: summary.body,
          inboxList: summary.inboxList,
          largeBody: summary.largeBody,
          summaryText: summary.summaryText,
          channelId: ANDROID_BRIEFING_CHANNEL_ID,
          smallIcon: 'ic_stat_icon_config_sample',
          iconColor: '#203151',
          ongoing: true,
          autoCancel: false,
          schedule: {
            at: new Date(Date.now() + 500),
          },
          extra: {
            view: 'planner',
            dateISO: todayISO,
          } satisfies NotificationTapPayload,
        },
      ],
    });
    return true;
  }

  // Standard timed test alert (3 seconds later)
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
          dateISO: todayISO,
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
