import {
  PATTERNS,
  type BankHolidayRegion,
  type FamilyEvent,
  type FamilyProfile,
  type RecurrenceConfig,
  type RecurrenceRule,
  type ReminderNote,
  type SchoolTimetable,
  type TimetableLesson,
} from '../types';
import { getTodayISO } from './dateUtils';
import { resolveApiUrl } from './apiClient';
import { fetchWithTimeout } from './fetchUtils';
import {
  coerceRecurrenceRule,
  computeNextReminderStep,
  expandSingleEventOccurrences,
  resolveEffectiveRecurrence,
  stepRecurrenceDate,
  type NextReminderStep,
} from './recurrenceUtils';
import {
  getLessonIngredientsForDate,
  getMondayOfWeekISO,
  getWeekdayNumber,
  isCateringSubject,
  isPeKitSubject,
  resolveActiveTimetableWeek,
} from './timetableUtils';

export interface PublicBankHoliday {
  title: string;
  date: string; // YYYY-MM-DD
}

export interface SchoolDayOffReason {
  date: string;
  category: 'bank_holiday' | 'school_holiday' | 'inset';
  title: string;
  kindLabel: string;
}

export interface TermTimeResolution {
  nextDate: string;
  wasAdjusted: boolean;
  skippedCount: number;
  firstReason: SchoolDayOffReason | null;
  uniqueTitles: string[];
  exceededEndDate: boolean;
}

const DAY_OFF_CATEGORIES = new Set<string>(['bank_holiday', 'school_holiday', 'inset']);

const bankHolidayCache = new Map<BankHolidayRegion, PublicBankHoliday[]>();
const bankHolidayInFlight = new Map<BankHolidayRegion, Promise<PublicBankHoliday[]>>();

const BANK_HOLIDAY_CACHE_KEY_PREFIX = 'rememberthings_bank_holidays_v1_';
const BANK_HOLIDAY_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

interface StoredBankHolidaysPayload {
  savedAt: number;
  events: PublicBankHoliday[];
}

function readStoredBankHolidays(
  division: BankHolidayRegion,
  allowStale: boolean
): PublicBankHoliday[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${BANK_HOLIDAY_CACHE_KEY_PREFIX}${division}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredBankHolidaysPayload> | null;
    if (!parsed || !Array.isArray(parsed.events) || parsed.events.length === 0) return null;
    const valid = parsed.events.filter(
      (item): item is PublicBankHoliday =>
        Boolean(item) && typeof item.date === 'string' && PATTERNS.DATE.test(item.date)
    );
    if (valid.length === 0) return null;
    const savedAt = typeof parsed.savedAt === 'number' ? parsed.savedAt : 0;
    if (!allowStale && Date.now() - savedAt > BANK_HOLIDAY_CACHE_TTL_MS) {
      return null;
    }
    return valid;
  } catch {
    return null;
  }
}

export function writeStoredBankHolidays(
  division: BankHolidayRegion,
  events: PublicBankHoliday[]
): void {
  if (typeof window === 'undefined' || events.length === 0) return;
  try {
    const payload: StoredBankHolidaysPayload = {
      savedAt: Date.now(),
      events,
    };
    window.localStorage.setItem(
      `${BANK_HOLIDAY_CACHE_KEY_PREFIX}${division}`,
      JSON.stringify(payload)
    );
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedBankHolidaysCount(division: BankHolidayRegion): number {
  return readStoredBankHolidays(division, true)?.length ?? 0;
}

/**
 * Fetches and caches official UK public holidays for the household's region
 * via /api/bank-holidays (with localStorage persistence for offline use).
 * Returns [] gracefully when offline with no cache so saving is never blocked.
 */
export async function fetchRegionalBankHolidays(
  division: BankHolidayRegion
): Promise<PublicBankHoliday[]> {
  const cached = bankHolidayCache.get(division);
  if (cached) return cached;

  const freshStored = readStoredBankHolidays(division, false);
  if (freshStored) {
    bankHolidayCache.set(division, freshStored);
    return freshStored;
  }

  const existingPromise = bankHolidayInFlight.get(division);
  if (existingPromise) return existingPromise;

  const req = (async (): Promise<PublicBankHoliday[]> => {
    try {
      const resp = await fetchWithTimeout(
        resolveApiUrl(`/api/bank-holidays?division=${encodeURIComponent(division)}`),
        {},
        12_000
      );
      if (!resp.ok) {
        const stale = readStoredBankHolidays(division, true);
        return stale || [];
      }
      const rawText = await resp.text();
      if (!rawText.trim()) {
        return readStoredBankHolidays(division, true) || [];
      }
      let data: { events?: Array<{ title?: unknown; date?: unknown }> } = {};
      try {
        data = JSON.parse(rawText) as {
          events?: Array<{ title?: unknown; date?: unknown }>;
        };
      } catch {
        return readStoredBankHolidays(division, true) || [];
      }
      if (!Array.isArray(data?.events)) {
        return readStoredBankHolidays(division, true) || [];
      }
      const list: PublicBankHoliday[] = [];
      for (const item of data.events) {
        if (typeof item?.date === 'string' && PATTERNS.DATE.test(item.date)) {
          list.push({
            date: item.date,
            title:
              typeof item.title === 'string' && item.title.trim()
                ? item.title.trim()
                : 'Bank holiday',
          });
        }
      }
      if (list.length > 0) {
        bankHolidayCache.set(division, list);
        writeStoredBankHolidays(division, list);
      }
      return list;
    } catch {
      return readStoredBankHolidays(division, true) || [];
    } finally {
      bankHolidayInFlight.delete(division);
    }
  })();

  bankHolidayInFlight.set(division, req);
  return req;
}

function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function isWeekendISO(iso: string): boolean {
  if (!PATTERNS.DATE.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 || dow === 6;
}

function formatShortUK(iso: string): string {
  if (!PATTERNS.DATE.test(iso)) return iso;
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function formatShortUKWithYear(iso: string): string {
  if (!PATTERNS.DATE.test(iso)) return iso;
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function kindLabelFor(category: 'bank_holiday' | 'school_holiday' | 'inset'): string {
  if (category === 'bank_holiday') return 'Bank holiday';
  if (category === 'inset') return 'Inset day';
  return 'School holiday';
}

function eventCoversDate(ev: FamilyEvent, dateISO: string): boolean {
  if (!DAY_OFF_CATEGORIES.has(ev.category)) return false;
  if (!PATTERNS.DATE.test(ev.startDate)) return false;
  const end = ev.endDate && PATTERNS.DATE.test(ev.endDate) && ev.endDate >= ev.startDate
    ? ev.endDate
    : ev.startDate;
  if (!ev.recurrence || ev.recurrence === 'none') {
    return ev.startDate <= dateISO && end >= dateISO;
  }
  const occs = expandSingleEventOccurrences(ev, dateISO, dateISO);
  return occs.some((o) => o.startDate <= dateISO && o.endDate >= dateISO);
}

/**
 * Checks whether `dateISO` is a public/bank holiday, school holiday, or inset day
 * that applies to the child(ren) in `reminderMemberIds`.
 *
 * Rules:
 * - Public / bank holidays apply to every child.
 * - Household-wide school holidays / inset days (`memberIds.length === 0`) apply to every child.
 * - Per-child school holidays / inset days apply when EVERY target child is covered on that date
 *   (so if only Jacob has an inset day, Lacie's PE kit still runs, and a joint Jacob & Lacie item
 *   runs unless both are off school).
 */
export function findSchoolDayOffReason(
  dateISO: string,
  reminderMemberIds: string[],
  events: FamilyEvent[],
  publicHolidays: PublicBankHoliday[] = [],
  allChildIds: string[] = []
): SchoolDayOffReason | null {
  if (!dateISO || !PATTERNS.DATE.test(dateISO)) return null;

  // 1. Official regional UK bank holidays (even if not yet imported to calendar)
  const bh = publicHolidays.find((h) => h.date === dateISO);
  if (bh) {
    return {
      date: dateISO,
      category: 'bank_holiday',
      title: bh.title,
      kindLabel: 'Bank holiday',
    };
  }

  // 2. Household calendar events (bank_holiday, school_holiday, inset)
  const matchingEvents = events.filter((ev) => eventCoversDate(ev, dateISO));
  if (matchingEvents.length === 0) return null;

  const calBankHoliday = matchingEvents.find((ev) => ev.category === 'bank_holiday');
  if (calBankHoliday) {
    return {
      date: dateISO,
      category: 'bank_holiday',
      title: calBankHoliday.title || 'Bank holiday',
      kindLabel: 'Bank holiday',
    };
  }

  // Prefer school_holiday over inset when both overlap on the same date
  const sortedOff = [...matchingEvents].sort((a, b) => {
    if (a.category === 'school_holiday' && b.category !== 'school_holiday') return -1;
    if (a.category !== 'school_holiday' && b.category === 'school_holiday') return 1;
    return 0;
  });

  const sharedOff = sortedOff.find((ev) => ev.memberIds.length === 0);
  if (sharedOff) {
    const cat = sharedOff.category === 'inset' ? 'inset' : 'school_holiday';
    return {
      date: dateISO,
      category: cat,
      title: sharedOff.title || kindLabelFor(cat),
      kindLabel: kindLabelFor(cat),
    };
  }

  // Evaluate child-specific coverage
  const targetChildIds =
    reminderMemberIds.length > 0
      ? reminderMemberIds
      : allChildIds.length > 0
        ? allChildIds
        : [];

  if (targetChildIds.length === 0) return null;

  const covered = new Set<string>();
  let representative: FamilyEvent | null = null;
  for (const ev of sortedOff) {
    let hit = false;
    for (const cid of targetChildIds) {
      if (ev.memberIds.includes(cid)) {
        covered.add(cid);
        hit = true;
      }
    }
    if (hit && !representative) {
      representative = ev;
    }
  }

  if (representative && targetChildIds.every((cid) => covered.has(cid))) {
    const cat = representative.category === 'inset' ? 'inset' : 'school_holiday';
    return {
      date: dateISO,
      category: cat,
      title: representative.title || kindLabelFor(cat),
      kindLabel: kindLabelFor(cat),
    };
  }

  return null;
}

/**
 * Finds the earliest weekday (Mon–Fri) >= `startISO` that is not a bank holiday,
 * school holiday, or inset day for the given child(ren).
 */
export function findNextSchoolWeekday(
  startISO: string,
  reminderMemberIds: string[],
  events: FamilyEvent[],
  publicHolidays: PublicBankHoliday[] = [],
  allChildIds: string[] = [],
  maxDays = 180
): { date: string; reasons: SchoolDayOffReason[] } {
  let cursor = startISO;
  const reasons: SchoolDayOffReason[] = [];
  for (let i = 0; i < maxDays; i++) {
    const off = findSchoolDayOffReason(
      cursor,
      reminderMemberIds,
      events,
      publicHolidays,
      allChildIds
    );
    if (off) {
      reasons.push(off);
      cursor = addDaysISO(cursor, 1);
      continue;
    }
    if (isWeekendISO(cursor)) {
      cursor = addDaysISO(cursor, 1);
      continue;
    }
    return { date: cursor, reasons };
  }
  return { date: startISO, reasons };
}

function collectUniqueTitles(reasons: SchoolDayOffReason[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of reasons) {
    const t = r.title.trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
}

/**
 * Resolves the next valid term-time date for a school reminder:
 * - One-off (`rule === 'none'`): shifts forward past weekends & days off ONLY when `anchorISO` is on a day off.
 * - Daily (`unit === 'day'`): shifts forward past weekends, bank holidays, school holidays & inset days.
 * - Weekly / fortnightly / custom weekdays (`unit === 'week'`): steps along the reminder's OWN weekday
 *   cadence so a Thursday PE kit skips Christmas break and lands on the next term-time Thursday.
 * - Monthly / yearly: shifts a colliding date to the next school weekday (so e.g. dinner money due 1 Jan
 *   moves to the first day back in January rather than skipping the whole month).
 */
export function resolveNextTermTimeSchoolDate(
  anchorISO: string,
  rule: RecurrenceRule | undefined,
  config: RecurrenceConfig | null | undefined,
  reminderMemberIds: string[],
  events: FamilyEvent[],
  publicHolidays: PublicBankHoliday[] = [],
  options?: { includeAnchor?: boolean; allChildIds?: string[] }
): TermTimeResolution {
  const includeAnchor = options?.includeAnchor ?? true;
  const allChildIds = options?.allChildIds ?? [];
  const coerced = coerceRecurrenceRule(rule);

  if (!anchorISO || !PATTERNS.DATE.test(anchorISO)) {
    return {
      nextDate: anchorISO,
      wasAdjusted: false,
      skippedCount: 0,
      firstReason: null,
      uniqueTitles: [],
      exceededEndDate: false,
    };
  }

  const spec = resolveEffectiveRecurrence(coerced, config, anchorISO);
  const endDateLimit = spec?.endType === 'date' && spec.endDate ? spec.endDate : '';

  // One-off reminder
  if (!spec) {
    const firstOff = findSchoolDayOffReason(
      anchorISO,
      reminderMemberIds,
      events,
      publicHolidays,
      allChildIds
    );
    if (!firstOff) {
      return {
        nextDate: anchorISO,
        wasAdjusted: false,
        skippedCount: 0,
        firstReason: null,
        uniqueTitles: [],
        exceededEndDate: false,
      };
    }
    const found = findNextSchoolWeekday(
      addDaysISO(anchorISO, 1),
      reminderMemberIds,
      events,
      publicHolidays,
      allChildIds
    );
    const allReasons = [firstOff, ...found.reasons];
    return {
      nextDate: found.date,
      wasAdjusted: found.date !== anchorISO,
      skippedCount: allReasons.length,
      firstReason: firstOff,
      uniqueTitles: collectUniqueTitles(allReasons),
      exceededEndDate: false,
    };
  }

  // Starting candidate
  let candidate = includeAnchor
    ? anchorISO
    : stepRecurrenceDate(anchorISO, coerced, config) ?? anchorISO;

  // Monthly / yearly: shift a holiday collision to the next school weekday rather than skipping a whole month/year
  if (spec.unit === 'month' || spec.unit === 'year') {
    const firstOff = findSchoolDayOffReason(
      candidate,
      reminderMemberIds,
      events,
      publicHolidays,
      allChildIds
    );
    if (!firstOff) {
      return {
        nextDate: candidate,
        wasAdjusted: false,
        skippedCount: 0,
        firstReason: null,
        uniqueTitles: [],
        exceededEndDate: Boolean(endDateLimit && candidate > endDateLimit),
      };
    }
    const found = findNextSchoolWeekday(
      addDaysISO(candidate, 1),
      reminderMemberIds,
      events,
      publicHolidays,
      allChildIds
    );
    const allReasons = [firstOff, ...found.reasons];
    return {
      nextDate: found.date,
      wasAdjusted: found.date !== candidate,
      skippedCount: allReasons.length,
      firstReason: firstOff,
      uniqueTitles: collectUniqueTitles(allReasons),
      exceededEndDate: Boolean(endDateLimit && found.date > endDateLimit),
    };
  }

  // Daily (interval === 1) skips weekends + holidays/insets; weekly/fortnightly/custom-day steps along its exact cadence
  const skippedReasons: SchoolDayOffReason[] = [];
  let weekendSkipped = false;
  const maxSteps = spec.unit === 'day' ? 180 : 90;
  const baselineCandidate = candidate;

  for (let i = 0; i < maxSteps; i++) {
    if (endDateLimit && candidate > endDateLimit) {
      return {
        nextDate: anchorISO,
        wasAdjusted: skippedReasons.length > 0 || weekendSkipped,
        skippedCount: skippedReasons.length,
        firstReason: skippedReasons[0] ?? null,
        uniqueTitles: collectUniqueTitles(skippedReasons),
        exceededEndDate: true,
      };
    }

    const off = findSchoolDayOffReason(
      candidate,
      reminderMemberIds,
      events,
      publicHolidays,
      allChildIds
    );
    if (off) {
      skippedReasons.push(off);
      const stepped = stepRecurrenceDate(candidate, coerced, config);
      if (!stepped || stepped === candidate) break;
      candidate = stepped;
      continue;
    }

    // For daily reminders, also skip weekends when advancing or after skipping a holiday
    if (spec.unit === 'day' && spec.interval === 1 && isWeekendISO(candidate) && (!includeAnchor || skippedReasons.length > 0)) {
      weekendSkipped = true;
      candidate = addDaysISO(candidate, 1);
      continue;
    }

    return {
      nextDate: candidate,
      wasAdjusted: candidate !== baselineCandidate,
      skippedCount: skippedReasons.length,
      firstReason: skippedReasons[0] ?? null,
      uniqueTitles: collectUniqueTitles(skippedReasons),
      exceededEndDate: false,
    };
  }

  return {
    nextDate: baselineCandidate,
    wasAdjusted: false,
    skippedCount: 0,
    firstReason: skippedReasons[0] ?? null,
    uniqueTitles: collectUniqueTitles(skippedReasons),
    exceededEndDate: Boolean(endDateLimit && baselineCandidate > endDateLimit),
  };
}

/**
 * Formats a concise human-readable UK note explaining skipped holidays/inset days.
 */
export function formatSkippedReasonNote(skippedCount: number, uniqueTitles: string[]): string {
  if (skippedCount <= 0 && uniqueTitles.length === 0) return '';
  if (uniqueTitles.length === 1) {
    return skippedCount > 1
      ? `skipped ${uniqueTitles[0]} (${skippedCount} dates)`
      : `skipped ${uniqueTitles[0]}`;
  }
  if (uniqueTitles.length === 2) {
    return `skipped ${uniqueTitles[0]} & ${uniqueTitles[1]}`;
  }
  if (uniqueTitles.length > 2) {
    return `skipped ${skippedCount} holiday / inset dates`;
  }
  return skippedCount === 1 ? 'skipped 1 day off' : `skipped ${skippedCount} days off`;
}

/**
 * Drop-in replacement for `computeNextReminderStep` that automatically skips public holidays,
 * school holidays, and inset days for `topic === 'school'` reminders while keeping non-school
 * reminders completely unchanged.
 */
export function computeNextReminderStepSchoolAware(
  reminder: ReminderNote,
  todayISO: string,
  events: FamilyEvent[],
  publicHolidays: PublicBankHoliday[],
  allChildIds: string[] = []
): NextReminderStep {
  if (reminder.topic !== 'school') {
    return computeNextReminderStep(reminder, todayISO);
  }

  const baseStep = computeNextReminderStep(reminder, todayISO);
  if (baseStep.finished) {
    return baseStep;
  }

  const rule = coerceRecurrenceRule(reminder.recurrence);
  const anchor =
    reminder.dueDate && PATTERNS.DATE.test(reminder.dueDate) ? reminder.dueDate : todayISO;
  const spec = resolveEffectiveRecurrence(rule, reminder.recurrenceConfig, anchor);
  if (!spec) return baseStep;

  const resolved = resolveNextTermTimeSchoolDate(
    anchor,
    rule,
    reminder.recurrenceConfig,
    reminder.memberIds,
    events,
    publicHolidays,
    { includeAnchor: false, allChildIds }
  );

  if (resolved.exceededEndDate && spec.endType === 'date' && spec.endDate) {
    return {
      nextDueDate: anchor,
      finished: true,
      nextCompletedCount: baseStep.nextCompletedCount,
      message: `All done — repeat ended ${formatShortUKWithYear(spec.endDate)}`,
    };
  }

  if (!resolved.wasAdjusted) {
    return baseStep;
  }

  const countSuffix =
    spec.endType === 'count' ? ` (${baseStep.nextCompletedCount}/${spec.endCount})` : '';
  const skipNote = formatSkippedReasonNote(resolved.skippedCount, resolved.uniqueTitles);
  const suffix = skipNote ? ` (${skipNote})` : '';

  return {
    nextDueDate: resolved.nextDate,
    finished: false,
    nextCompletedCount: baseStep.nextCompletedCount,
    message: `Done — next due ${formatShortUK(resolved.nextDate)}${countSuffix}${suffix}`,
  };
}

export interface TimetablePeKitSummary {
  childIds: string[];
  childNames: string[];
  label: string;
  timetableIds: string[];
}

export interface TimetableIngredientsEntry {
  timetableId: string;
  lessonId: string;
  childId: string;
  childName: string;
  subject: string;
  startTime: string;
  items: string[];
  rawText: string;
}

export interface TimetableDayExtras {
  peKit: TimetablePeKitSummary | null;
  ingredients: TimetableIngredientsEntry[];
}

function formatJoinedNames(names: string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

export function isPeKitReminder(rem: Pick<ReminderNote, 'topic' | 'title'>): boolean {
  if (rem.topic !== 'school') return false;
  return /\b(?:pack\s+)?p\.?\s*e\.?\s*kit\b/i.test(rem.title);
}

export interface GroupedPeKitDay {
  label: string;
  childIds: string[];
  childNames: string[];
  timetableIds: string[];
  peReminders: ReminderNote[];
  hasTimetablePe: boolean;
  hasReminderPe: boolean;
  dayOffTitle: string | null;
}

/**
 * Groups school PE kit reminders and derived timetable PE lessons on the same day
 * into a single combined entry listing all children together.
 */
export function groupPeKitForDay(
  dayReminders: ReminderNote[],
  peKitExtra: TimetablePeKitSummary | null | undefined,
  profileMap: Map<string, FamilyProfile>,
  opts?: {
    dateISO?: string;
    events?: FamilyEvent[];
    publicBankHolidays?: PublicBankHoliday[];
    allChildIds?: string[];
  }
): {
  peGroup: GroupedPeKitDay | null;
  otherReminders: ReminderNote[];
} {
  const peReminders: ReminderNote[] = [];
  const otherReminders: ReminderNote[] = [];

  for (const rem of dayReminders) {
    if (isPeKitReminder(rem)) {
      peReminders.push(rem);
    } else {
      otherReminders.push(rem);
    }
  }

  const normalizedExtra = peKitExtra ?? null;
  if (!normalizedExtra && peReminders.length === 0) {
    return { peGroup: null, otherReminders };
  }

  const seenNames = new Set<string>();
  const childNames: string[] = [];
  const seenIds = new Set<string>();
  const childIds: string[] = [];
  const addId = (id: string | undefined | null) => {
    const clean = (id || '').trim();
    if (!clean || seenIds.has(clean) || !profileMap.has(clean)) return;
    seenIds.add(clean);
    childIds.push(clean);
  };
  const addName = (raw: string | undefined | null) => {
    const clean = (raw || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seenNames.has(key)) return;
    seenNames.add(key);
    childNames.push(clean);
  };

  if (normalizedExtra) {
    for (const id of normalizedExtra.childIds) {
      addId(id);
    }
    for (const name of normalizedExtra.childNames) {
      addName(name);
    }
  }

  let hasUnassignedPeReminder = false;
  for (const rem of peReminders) {
    if (!rem.memberIds || rem.memberIds.length === 0) {
      hasUnassignedPeReminder = true;
      continue;
    }
    let matchedNamedMember = false;
    for (const id of rem.memberIds) {
      const name = profileMap.get(id)?.name?.trim();
      if (name) {
        addId(id);
        addName(name);
        matchedNamedMember = true;
      }
    }
    if (!matchedNamedMember) {
      hasUnassignedPeReminder = true;
    }
  }

  if (childNames.length === 0 && hasUnassignedPeReminder) {
    childNames.push('Everyone');
  }

  let dayOffTitle: string | null = null;
  if (
    !normalizedExtra &&
    peReminders.length > 0 &&
    opts?.dateISO &&
    opts?.events
  ) {
    const memberScope = Array.from(
      new Set(peReminders.flatMap((r) => r.memberIds || []))
    );
    const reason = findSchoolDayOffReason(
      opts.dateISO,
      memberScope,
      opts.events,
      opts.publicBankHolidays,
      opts.allChildIds
    );
    if (reason) {
      dayOffTitle = reason.title;
    }
  }

  const label =
    childNames.length > 0 ? `PE kit · ${formatJoinedNames(childNames)}` : 'PE kit';

  return {
    peGroup: {
      label,
      childIds,
      childNames,
      timetableIds: normalizedExtra?.timetableIds ?? [],
      peReminders,
      hasTimetablePe: Boolean(normalizedExtra),
      hasReminderPe: peReminders.length > 0,
      dayOffTitle,
    },
    otherReminders,
  };
}

/**
 * Generates up to `maxDates` real upcoming school dates (YYYY-MM-DD) when a specific
 * timetable lesson slot runs, respecting Week A/B rotation and automatically skipping
 * bank holidays, school holidays, and inset days.
 */
export function getUpcomingLessonDates(
  lesson: Pick<TimetableLesson, 'week' | 'day'>,
  timetable: Pick<
    SchoolTimetable,
    'rotation' | 'anchorMonday' | 'anchorWeek' | 'skipHolidayWeeks' | 'childId'
  >,
  opts: {
    fromISO: string;
    events: FamilyEvent[];
    publicBankHolidays?: PublicBankHoliday[];
    allChildIds?: string[];
    maxDates?: number;
  }
): string[] {
  const {
    fromISO,
    events,
    publicBankHolidays = [],
    allChildIds = [],
    maxDates = 8,
  } = opts;
  if (!PATTERNS.DATE.test(fromISO)) return [];

  const results: string[] = [];
  for (let offset = 0; offset < 120 && results.length < maxDates; offset++) {
    const candidate = addDaysISO(fromISO, offset);
    const weekday = getWeekdayNumber(candidate);
    if (!weekday || weekday !== lesson.day) continue;

    const activeWeek = resolveActiveTimetableWeek(timetable, candidate, events);
    if (timetable.rotation === 'two_week' && activeWeek !== lesson.week) continue;

    const off = findSchoolDayOffReason(
      candidate,
      [timetable.childId],
      events,
      publicBankHolidays,
      allChildIds
    );
    if (off) continue;

    results.push(candidate);
  }
  return results;
}

/**
 * Derives term-time combined PE kit badges and date-matched Hospitality & Catering
 * ingredients badges across saved school timetables for a list of ISO dates.
 * Automatically respects 1-week/2-week A/B rotations, skipHolidayWeeks,
 * bank holidays, inset days, and school holidays, and hides expired ingredient dates (< todayISO).
 */
export function deriveTimetableDayExtrasMap(
  dateISOs: string[],
  opts: {
    timetables: SchoolTimetable[];
    profiles: FamilyProfile[];
    events: FamilyEvent[];
    publicBankHolidays?: PublicBankHoliday[];
    selectedMemberIds?: string[];
    todayISO?: string;
  }
): Map<string, TimetableDayExtras> {
  const result = new Map<string, TimetableDayExtras>();
  const {
    timetables,
    profiles,
    events,
    publicBankHolidays = [],
    selectedMemberIds = [],
    todayISO = getTodayISO(),
  } = opts;

  if (timetables.length === 0 || dateISOs.length === 0) {
    for (const iso of dateISOs) {
      result.set(iso, { peKit: null, ingredients: [] });
    }
    return result;
  }

  const profileNameMap = new Map(profiles.map((p) => [p.id, p.name]));
  const allChildIds = profiles.filter((p) => p.role === 'child').map((p) => p.id);
  const filterSet = selectedMemberIds.length > 0 ? new Set(selectedMemberIds) : null;
  const dayOffEvents = events.filter((ev) => DAY_OFF_CATEGORIES.has(ev.category));
  const schoolHolidayEvents = dayOffEvents.filter((ev) => ev.category === 'school_holiday');
  const activeWeekCache = new Map<string, 'A' | 'B'>();

  const eligibleTimetables = timetables.filter((tt) => {
    if (!tt.childId || tt.lessons.length === 0) return false;
    if (filterSet && !filterSet.has(tt.childId)) return false;
    return true;
  });

  for (const iso of dateISOs) {
    if (result.has(iso)) continue;
    const weekday = getWeekdayNumber(iso);
    if (!weekday || eligibleTimetables.length === 0) {
      result.set(iso, { peKit: null, ingredients: [] });
      continue;
    }

    const peChildIds: string[] = [];
    const peChildNames: string[] = [];
    const peTimetableIds: string[] = [];
    const seenPeChild = new Set<string>();
    const ingredients: TimetableIngredientsEntry[] = [];
    const mondayISO = getMondayOfWeekISO(iso);

    for (const tt of eligibleTimetables) {
      const dayOff = findSchoolDayOffReason(
        iso,
        [tt.childId],
        dayOffEvents,
        publicBankHolidays,
        allChildIds
      );
      if (dayOff) continue;

      const weekKey = `${tt.id}|${mondayISO}`;
      let activeWeek = activeWeekCache.get(weekKey);
      if (!activeWeek) {
        activeWeek = resolveActiveTimetableWeek(tt, iso, schoolHolidayEvents);
        activeWeekCache.set(weekKey, activeWeek);
      }
      const dayLessons = tt.lessons.filter(
        (l) =>
          (tt.rotation === 'single' ? l.week === 'A' : l.week === activeWeek) &&
          l.day === weekday
      );
      if (dayLessons.length === 0) continue;

      const childName = profileNameMap.get(tt.childId) || tt.label || 'School';

      let hasPeToday = false;
      for (const lsn of dayLessons) {
        if (isPeKitSubject(lsn.subject, lsn.kind)) {
          hasPeToday = true;
        }
        if (isCateringSubject(lsn.subject, lsn.kind)) {
          const resolvedIng = getLessonIngredientsForDate(lsn, iso, todayISO);
          if (resolvedIng && resolvedIng.items.length > 0) {
            ingredients.push({
              timetableId: tt.id,
              lessonId: lsn.id,
              childId: tt.childId,
              childName,
              subject: lsn.subject,
              startTime: lsn.startTime || '',
              items: resolvedIng.items,
              rawText: resolvedIng.rawText,
            });
          }
        }
      }

      if (hasPeToday && !seenPeChild.has(tt.childId)) {
        seenPeChild.add(tt.childId);
        peChildIds.push(tt.childId);
        peChildNames.push(childName);
        peTimetableIds.push(tt.id);
      }
    }

    const peKit: TimetablePeKitSummary | null =
      peChildNames.length > 0
        ? {
            childIds: peChildIds,
            childNames: peChildNames,
            label: `PE kit · ${formatJoinedNames(peChildNames)}`,
            timetableIds: peTimetableIds,
          }
        : null;

    result.set(iso, { peKit, ingredients });
  }

  return result;
}

export function deriveTimetableDayExtrasForDate(
  dateISO: string,
  opts: {
    timetables: SchoolTimetable[];
    profiles: FamilyProfile[];
    events: FamilyEvent[];
    publicBankHolidays?: PublicBankHoliday[];
    selectedMemberIds?: string[];
    todayISO?: string;
  }
): TimetableDayExtras {
  const map = deriveTimetableDayExtrasMap([dateISO], opts);
  return map.get(dateISO) || { peKit: null, ingredients: [] };
}

export interface ScheduledCateringLesson {
  timetable: SchoolTimetable;
  lesson: TimetableLesson;
  childName: string;
}

/**
 * Returns any Food / Catering / Home Economics lessons scheduled on `dateISO`
 * (respecting active Week A/B rotation, holidays, inset days, and household filter).
 */
export function getCateringLessonsForDate(
  dateISO: string,
  opts: {
    timetables: SchoolTimetable[];
    profiles: FamilyProfile[];
    events: FamilyEvent[];
    publicBankHolidays?: PublicBankHoliday[];
    selectedMemberIds?: string[];
  }
): ScheduledCateringLesson[] {
  const {
    timetables,
    profiles,
    events,
    publicBankHolidays = [],
    selectedMemberIds = [],
  } = opts;
  const weekday = getWeekdayNumber(dateISO);
  if (!weekday || timetables.length === 0) return [];

  const profileNameMap = new Map(profiles.map((p) => [p.id, p.name]));
  const allChildIds = profiles.filter((p) => p.role === 'child').map((p) => p.id);
  const filterSet = selectedMemberIds.length > 0 ? new Set(selectedMemberIds) : null;
  const out: ScheduledCateringLesson[] = [];

  for (const tt of timetables) {
    if (!tt.childId || tt.lessons.length === 0) continue;
    if (filterSet && !filterSet.has(tt.childId)) continue;
    const dayOff = findSchoolDayOffReason(
      dateISO,
      [tt.childId],
      events,
      publicBankHolidays,
      allChildIds
    );
    if (dayOff) continue;

    const activeWeek = resolveActiveTimetableWeek(tt, dateISO, events);
    for (const lsn of tt.lessons) {
      const weekMatches = tt.rotation === 'single' ? lsn.week === 'A' : lsn.week === activeWeek;
      if (!weekMatches || lsn.day !== weekday) continue;
      if (!isCateringSubject(lsn.subject, lsn.kind)) continue;
      out.push({
        timetable: tt,
        lesson: lsn,
        childName: profileNameMap.get(tt.childId) || tt.label || 'School',
      });
    }
  }
  return out;
}


