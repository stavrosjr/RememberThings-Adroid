import {
  LIMITS,
  PATTERNS,
  type FamilyEvent,
  type SchoolTimetable,
  type TimetableDayNumber,
  type TimetableLesson,
  type TimetableLessonKind,
  type TimetableMatchedDate,
  type TimetableRotation,
  type TimetableScannedLesson,
  type TimetableWeekCode,
  type TimetableWeekStyle,
  type WeekdayCode,
} from '../types';
import {
  addDaysISO,
  diffDaysISO,
  formatDateRange,
  getTodayISO,
  makeSafeId,
  parseISODate,
  toISODate,
} from './dateUtils';
import { DEFAULT_API_BASE_URL } from './apiClient';
import { compressImageFileForScan } from './documentScan';

export interface TimetableDayMeta {
  day: TimetableDayNumber;
  short: string;
  full: string;
  code: WeekdayCode;
}

export const TIMETABLE_DAYS: TimetableDayMeta[] = [
  { day: 1, short: 'Mon', full: 'Monday', code: 'MO' },
  { day: 2, short: 'Tue', full: 'Tuesday', code: 'TU' },
  { day: 3, short: 'Wed', full: 'Wednesday', code: 'WE' },
  { day: 4, short: 'Thu', full: 'Thursday', code: 'TH' },
  { day: 5, short: 'Fri', full: 'Friday', code: 'FR' },
];

export const LESSON_KIND_LABELS: Record<TimetableLessonKind, string> = {
  lesson: 'Lesson',
  registration: 'Reg / Form',
  break: 'Break / Lunch',
  club: 'Club',
};

/**
 * Returns the Monday (YYYY-MM-DD) of the Monday-start week containing `iso`.
 */
export function getMondayOfWeekISO(iso: string): string {
  const d = parseISODate(iso);
  const offset = (d.getDay() + 6) % 7; // Mon=0 .. Sun=6
  d.setDate(d.getDate() - offset);
  return toISODate(d);
}

/**
 * Returns 1 (Mon) .. 5 (Fri), or null on Saturday / Sunday.
 */
export function getWeekdayNumber(iso: string): TimetableDayNumber | null {
  const jsDay = parseISODate(iso).getDay(); // Sun=0, Mon=1..Fri=5, Sat=6
  if (jsDay >= 1 && jsDay <= 5) return jsDay as TimetableDayNumber;
  return null;
}

export function formatWeekLabel(
  week: TimetableWeekCode,
  style: TimetableWeekStyle,
  compact = false
): string {
  const suffix = style === '12' ? (week === 'A' ? '1' : '2') : week;
  return compact ? `Wk ${suffix}` : `Week ${suffix}`;
}

export function formatDayName(day: TimetableDayNumber, short = false): string {
  const found = TIMETABLE_DAYS.find((d) => d.day === day);
  if (!found) return 'Monday';
  return short ? found.short : found.full;
}

/**
 * Returns the 5 ISO weekday dates (Mon..Fri) for the week starting at `mondayISO`.
 */
export function getWeekDatesISO(mondayISO: string): string[] {
  const monday = getMondayOfWeekISO(mondayISO);
  return [0, 1, 2, 3, 4].map((offset) => addDaysISO(monday, offset));
}

export function getWeekDateRangeLabel(mondayISO: string): string {
  const monday = getMondayOfWeekISO(mondayISO);
  const friday = addDaysISO(monday, 4);
  return formatDateRange(monday, friday);
}

/**
 * Formats a weekday + calendar date cleanly, e.g. "Mon 14 Dec" or "Mon 14".
 */
export function formatWeekdayWithDate(iso: string, includeMonth = true): string {
  if (!PATTERNS.DATE.test(iso)) return iso;
  const d = parseISODate(iso);
  return d.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    ...(includeMonth ? { month: 'short' } : {}),
  });
}

/**
 * Normalises common time formats like "9:05", "09.05", "9:5" to 24-hour "HH:MM",
 * or returns "" if invalid.
 */
export function normalizeTimetableTime(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace('.', ':');
  if (!cleaned) return '';
  const match = /^([0-9]{1,2}):([0-9]{1,2})$/.exec(cleaned);
  if (!match) return '';
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return '';
  }
  const formatted = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return PATTERNS.TIME.test(formatted) ? formatted : '';
}

function periodSortWeight(period: string, kind: TimetableLessonKind): number {
  const lower = period.trim().toLowerCase();
  if (!lower) return kind === 'registration' ? 0 : 99;
  if (/^(am\s*reg|reg|tutor|form|assembly)/.test(lower)) return 0;
  if (/^pm\s*reg/.test(lower)) return 50;
  if (/break|recess/.test(lower)) return 2.5;
  if (/lunch/.test(lower)) return 4.5;
  const numMatch = /([0-9]{1,2})/.exec(lower);
  if (numMatch) return Number(numMatch[1]);
  return 90;
}

export function sortTimetableLessons(lessons: TimetableLesson[]): TimetableLesson[] {
  return [...lessons].sort((a, b) => {
    if (a.week !== b.week) return a.week.localeCompare(b.week);
    if (a.day !== b.day) return a.day - b.day;
    if (a.startTime && b.startTime && a.startTime !== b.startTime) {
      return a.startTime.localeCompare(b.startTime);
    }
    if (a.startTime && !b.startTime) return -1;
    if (!a.startTime && b.startTime) return 1;
    const pa = periodSortWeight(a.period, a.kind);
    const pb = periodSortWeight(b.period, b.kind);
    if (pa !== pb) return pa - pb;
    return a.subject.localeCompare(b.subject);
  });
}

export function formatLessonTimeRange(lesson: Pick<TimetableLesson, 'startTime' | 'endTime'>): string {
  if (lesson.startTime && lesson.endTime) return `${lesson.startTime}–${lesson.endTime}`;
  if (lesson.startTime) return lesson.startTime;
  return '';
}

const utf8Encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const utf8Decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { fatal: false }) : null;

/**
 * Truncates a string to at most `maxBytes` UTF-8 bytes without splitting multi-byte codepoints.
 * Matches Firestore Security Rules `.size()` byte-length constraints cleanly.
 */
export function truncateUtf8Bytes(value: string, maxBytes: number): string {
  if (!value || maxBytes <= 0) return '';
  // Fast path: 3 UTF-8 bytes per UTF-16 code unit is an upper bound for BMP chars (<= U+FFFF)
  if (value.length * 3 <= maxBytes && !/[\uD800-\uDFFF]/.test(value)) {
    return value;
  }
  if (!utf8Encoder || !utf8Decoder) {
    return value.slice(0, maxBytes);
  }
  const bytes = utf8Encoder.encode(value);
  if (bytes.byteLength <= maxBytes) return value;
  let end = maxBytes;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return utf8Decoder.decode(bytes.subarray(0, end));
}

/**
 * Checks whether all 5 weekdays (Mon–Fri) starting at `mondayISO` fall inside
 * saved `school_holiday` events for the household or specified child.
 */
export function isFullSchoolHolidayWeek(
  mondayISO: string,
  events: FamilyEvent[],
  childId?: string
): boolean {
  const holidayEvents = events.filter((ev) => {
    if (ev.category !== 'school_holiday') return false;
    if (!childId || ev.memberIds.length === 0) return true;
    return ev.memberIds.includes(childId);
  });
  if (holidayEvents.length === 0) return false;

  for (let offset = 0; offset < 5; offset++) {
    const dayISO = addDaysISO(mondayISO, offset);
    const covered = holidayEvents.some((ev) => ev.startDate <= dayISO && ev.endDate >= dayISO);
    if (!covered) return false;
  }
  return true;
}

/**
 * Resolves whether `targetISO` falls in Week A or Week B for the given timetable.
 * Respects `skipHolidayWeeks` using the household's saved `school_holiday` events.
 */
export function resolveActiveTimetableWeek(
  timetable: Pick<
    SchoolTimetable,
    'rotation' | 'anchorMonday' | 'anchorWeek' | 'skipHolidayWeeks' | 'childId'
  >,
  targetISO: string,
  events: FamilyEvent[]
): TimetableWeekCode {
  if (timetable.rotation !== 'two_week') return 'A';
  const anchorMon = getMondayOfWeekISO(
    PATTERNS.DATE.test(timetable.anchorMonday) ? timetable.anchorMonday : targetISO
  );
  const targetMon = getMondayOfWeekISO(targetISO);
  const rawWeekDiff = Math.round(diffDaysISO(anchorMon, targetMon) / 7);
  if (rawWeekDiff === 0) return timetable.anchorWeek;

  const holidayEvents = timetable.skipHolidayWeeks
    ? events.filter(
        (ev) =>
          ev.category === 'school_holiday' &&
          (!timetable.childId || ev.memberIds.length === 0 || ev.memberIds.includes(timetable.childId))
      )
    : [];

  if (!timetable.skipHolidayWeeks || holidayEvents.length === 0) {
    const flip = Math.abs(rawWeekDiff) % 2 === 1;
    return flip ? (timetable.anchorWeek === 'A' ? 'B' : 'A') : timetable.anchorWeek;
  }

  const step = rawWeekDiff > 0 ? 1 : -1;
  const maxSteps = Math.min(Math.abs(rawWeekDiff), 104);
  let termWeeksElapsed = 0;
  for (let i = 1; i <= maxSteps; i++) {
    const checkMon = addDaysISO(anchorMon, i * step * 7);
    if (!isFullSchoolHolidayWeek(checkMon, holidayEvents, timetable.childId)) {
      termWeeksElapsed += 1;
    }
  }
  const flip = termWeeksElapsed % 2 === 1;
  return flip ? (timetable.anchorWeek === 'A' ? 'B' : 'A') : timetable.anchorWeek;
}

/**
 * Sanitises a single lesson draft to match firebase-blueprint.json & firestore.rules verbatim.
 */
export function sanitizeTimetableLesson(
  raw: Partial<TimetableLesson>,
  fallbackWeek: TimetableWeekCode = 'A'
): TimetableLesson | null {
  const subject =
    typeof raw.subject === 'string'
      ? truncateUtf8Bytes(raw.subject.trim().replace(/\s+/g, ' '), LIMITS.TIMETABLE_SUBJECT_MAX)
      : '';
  if (!subject) return null;

  const week: TimetableWeekCode =
    raw.week === 'B' ? 'B' : raw.week === 'A' ? 'A' : fallbackWeek;
  const dayNum = Number(raw.day);
  const day: TimetableDayNumber =
    dayNum === 1 || dayNum === 2 || dayNum === 3 || dayNum === 4 || dayNum === 5 ? dayNum : 1;

  const rawId = typeof raw.id === 'string' ? raw.id.trim().slice(0, 128) : '';
  const id = rawId && PATTERNS.ID.test(rawId) ? rawId : makeSafeId('lsn');

  const period =
    typeof raw.period === 'string'
      ? truncateUtf8Bytes(raw.period.trim().replace(/\s+/g, ' '), LIMITS.TIMETABLE_PERIOD_MAX)
      : '';
  const startTime = normalizeTimetableTime(raw.startTime);
  const endTime = normalizeTimetableTime(raw.endTime);
  const room =
    typeof raw.room === 'string'
      ? truncateUtf8Bytes(raw.room.trim().replace(/\s+/g, ' '), LIMITS.TIMETABLE_ROOM_MAX)
      : '';
  const teacher =
    typeof raw.teacher === 'string'
      ? truncateUtf8Bytes(raw.teacher.trim().replace(/\s+/g, ' '), LIMITS.TIMETABLE_TEACHER_MAX)
      : '';
  const kind: TimetableLessonKind =
    raw.kind === 'registration' || raw.kind === 'break' || raw.kind === 'club'
      ? raw.kind
      : 'lesson';

  const cleanIngredientsText =
    typeof raw.ingredientsText === 'string' && raw.ingredientsText.trim().length > 0
      ? formatIngredientsText(raw.ingredientsText)
      : '';

  const hasIngredientsDatesField = Array.isArray(raw.ingredientsDates);
  const cleanIngredientsDates = hasIngredientsDatesField
    ? sanitizeIngredientDates(raw.ingredientsDates)
    : undefined;

  const cleanIngredientsByDate = sanitizeIngredientsByDate(raw.ingredientsByDate);
  const hasIngredientsByDate = Object.keys(cleanIngredientsByDate).length > 0;

  return {
    id,
    week,
    day,
    period,
    startTime,
    endTime,
    subject,
    room,
    teacher,
    kind,
    ...(typeof raw.ingredientsEnabled === 'boolean'
      ? { ingredientsEnabled: raw.ingredientsEnabled }
      : {}),
    ...(cleanIngredientsText ? { ingredientsText: cleanIngredientsText } : {}),
    ...(cleanIngredientsDates !== undefined
      ? { ingredientsDates: cleanIngredientsDates }
      : {}),
    ...(hasIngredientsByDate ? { ingredientsByDate: cleanIngredientsByDate } : {}),
  };
}

export function sanitizeTimetableLessonsList(
  rawList: Array<Partial<TimetableLesson>>,
  rotation: TimetableRotation = 'two_week'
): TimetableLesson[] {
  const seenIds = new Set<string>();
  const cleaned: TimetableLesson[] = [];
  for (const item of rawList) {
    const lesson = sanitizeTimetableLesson(item, 'A');
    if (!lesson) continue;
    if (rotation === 'single') {
      lesson.week = 'A';
    }
    if (seenIds.has(lesson.id)) {
      lesson.id = makeSafeId('lsn');
    }
    seenIds.add(lesson.id);
    cleaned.push(lesson);
    if (cleaned.length >= LIMITS.TIMETABLE_LESSONS_MAX) break;
  }
  return sortTimetableLessons(cleaned);
}

export type TimetableMergeMode =
  | 'replace_days'
  | 'fill_missing_days'
  | 'merge'
  | 'replace_weeks'
  | 'replace_all';

export interface TimetableWeekCoverage {
  week: TimetableWeekCode;
  days: Array<{ day: TimetableDayNumber; count: number; filled: boolean }>;
  filledCount: number;
  missingDays: TimetableDayNumber[];
}

/**
 * Summarises which Mon–Fri days in Week A (and Week B for 2-week cycles) currently have saved slots.
 */
export function getTimetableCoverage(
  lessons: TimetableLesson[],
  rotation: TimetableRotation
): TimetableWeekCoverage[] {
  const weeks: TimetableWeekCode[] = rotation === 'two_week' ? ['A', 'B'] : ['A'];
  return weeks.map((wk) => {
    const days = TIMETABLE_DAYS.map((d) => {
      const count = lessons.filter(
        (l) => (rotation === 'single' ? 'A' : l.week) === wk && l.day === d.day
      ).length;
      return { day: d.day, count, filled: count > 0 };
    });
    const missingDays = days.filter((d) => !d.filled).map((d) => d.day);
    return {
      week: wk,
      days,
      filledCount: days.length - missingDays.length,
      missingDays,
    };
  });
}

/**
 * Merges imported lessons into an existing timetable cleanly without exceeding the 120-slot cap.
 */
export function mergeTimetableLessons(
  existing: TimetableLesson[],
  incoming: TimetableLesson[],
  mode: TimetableMergeMode,
  rotation: TimetableRotation
): TimetableLesson[] {
  if (mode === 'replace_all') {
    return sanitizeTimetableLessonsList(incoming, rotation);
  }
  if (mode === 'replace_weeks') {
    const incomingWeeks = new Set<TimetableWeekCode>(
      incoming.map((l) => (rotation === 'single' ? 'A' : l.week))
    );
    const kept = existing.filter((l) => !incomingWeeks.has(rotation === 'single' ? 'A' : l.week));
    return sanitizeTimetableLessonsList([...kept, ...incoming], rotation);
  }
  if (mode === 'replace_days') {
    const dayKey = (l: TimetableLesson) => `${rotation === 'single' ? 'A' : l.week}|${l.day}`;
    const incomingDays = new Set<string>(incoming.map(dayKey));
    const kept = existing.filter((l) => !incomingDays.has(dayKey(l)));
    return sanitizeTimetableLessonsList([...kept, ...incoming], rotation);
  }
  if (mode === 'fill_missing_days') {
    const dayKey = (l: TimetableLesson) => `${rotation === 'single' ? 'A' : l.week}|${l.day}`;
    const existingDays = new Set<string>(existing.map(dayKey));
    const additions = incoming.filter((l) => !existingDays.has(dayKey(l)));
    return sanitizeTimetableLessonsList([...existing, ...additions], rotation);
  }
  // mode === 'merge': deduplicate by week+day+startTime/period+subject
  const keyOf = (l: TimetableLesson) =>
    `${rotation === 'single' ? 'A' : l.week}|${l.day}|${l.startTime || l.period.toLowerCase()}|${l.subject.toLowerCase()}`;
  const map = new Map<string, TimetableLesson>();
  for (const l of existing) map.set(keyOf(l), l);
  for (const l of incoming) map.set(keyOf(l), l);
  return sanitizeTimetableLessonsList(Array.from(map.values()), rotation);
}

export interface KitCue {
  label: string;
  reminderTitle: string;
}

export function isCateringSubject(
  subject: string,
  kind: TimetableLessonKind = 'lesson'
): boolean {
  if (kind === 'break' || kind === 'registration') return false;
  const s = subject.trim().toLowerCase();
  if (!s) return false;
  return /\b(?:hospitality|catering|food(?:\s*(?:tech(?:nology)?|prep(?:aration)?|(?:&|and)\s*nutrition|studies|room|practical))?|cooking|cookery|baking|home\s*econ(?:omics)?|h\.?\s*econ)\b/i.test(
    s
  );
}

export function isPeKitSubject(
  subject: string,
  kind: TimetableLessonKind = 'lesson'
): boolean {
  if (kind === 'break' || kind === 'registration') return false;
  const s = subject.trim().toLowerCase();
  if (!s) return false;
  return /\b(p\.?e\.?|physical\s*ed(?:ucation)?|games|sport|athletics|fitness|gymnastics|swim|swimming|dance)\b/i.test(
    s
  );
}

export function parseIngredientsLines(text?: string | null): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const cleaned = rawLine
      .replace(/^\s*(?:[•\-*▪▸◦☐☑✓✔]+|\[\s*[xX ]?\s*\]|\d{1,2}[.)]\s*)\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

/**
 * Splits pasted school messages/lists on newlines, bullets, semicolons, and commas
 * into deduplicated individual ingredient rows (preserving thousands commas like 1,000g).
 */
export function parseIngredientsForImport(text?: string | null): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  // Temporarily shield numeric thousands commas (e.g. "1,000g") before splitting on commas
  const normalized = text.replace(/(\d),(\d{3})\b/g, '$1\u0000$2');
  for (const rawLine of normalized.split(/\r?\n/)) {
    for (const part of rawLine.split(/[,;]+/)) {
      const cleaned = part
        .replace(/\u0000/g, ',')
        .replace(/^\s*(?:[•\-*▪▸◦☐☑✓✔]+|\[\s*[xX ]?\s*\]|\d{1,2}[.)]\s*)\s*/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned) continue;
      const truncated = cleaned.slice(0, LIMITS.FAMILY_LIST_ITEM_MAX);
      const key = truncated.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(truncated);
    }
  }
  return out;
}

export function formatIngredientsText(input: string | string[]): string {
  const lines = Array.isArray(input) ? input : parseIngredientsLines(input);
  let out = '';
  for (const line of lines) {
    const next = out ? `${out}\n${line}` : line;
    if (truncateUtf8Bytes(next, LIMITS.TIMETABLE_INGREDIENTS_MAX) !== next) break;
    out = next;
  }
  return truncateUtf8Bytes(out, LIMITS.TIMETABLE_INGREDIENTS_MAX);
}

/**
 * Deduplicates, sorts ascending, and caps scheduled Food & Catering dates (YYYY-MM-DD).
 * Optionally prunes dates older than `pruneBeforeISO`.
 */
export function sanitizeIngredientDates(
  rawDates: unknown,
  pruneBeforeISO?: string
): string[] {
  if (!Array.isArray(rawDates)) return [];
  const unique = new Set<string>();
  for (const item of rawDates) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!PATTERNS.DATE.test(trimmed)) continue;
    if (pruneBeforeISO && trimmed < pruneBeforeISO) continue;
    unique.add(trimmed);
  }
  return Array.from(unique)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, LIMITS.TIMETABLE_INGREDIENTS_DATES_MAX);
}

/**
 * Sanitises a per-date ingredients map (`YYYY-MM-DD` -> formatted multiline text),
 * dropping empty entries, invalid dates, dates before `pruneBeforeISO`, and sorting ascending.
 */
export function sanitizeIngredientsByDate(
  rawMap: unknown,
  pruneBeforeISO?: string
): Record<string, string> {
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return {};
  const validEntries: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(rawMap as Record<string, unknown>)) {
    const dateKey = k.trim();
    if (!PATTERNS.DATE.test(dateKey)) continue;
    if (pruneBeforeISO && dateKey < pruneBeforeISO) continue;
    if (typeof v !== 'string') continue;
    const formatted = formatIngredientsText(v);
    if (!formatted) continue;
    validEntries.push([dateKey, formatted]);
  }
  validEntries.sort((a, b) => a[0].localeCompare(b[0]));
  const out: Record<string, string> = {};
  for (const [dateKey, text] of validEntries.slice(0, LIMITS.TIMETABLE_INGREDIENTS_DATES_MAX)) {
    out[dateKey] = text;
  }
  return out;
}

/**
 * Returns non-empty ingredients for a specific calendar date (`iso`), auto-hiding past dates
 * (`< todayISO`) and returning `null` whenever no ingredients were entered for that date.
 */
export function getLessonIngredientsForDate(
  lesson: Partial<TimetableLesson>,
  iso: string,
  todayISO?: string
): { rawText: string; items: string[] } | null {
  if (!PATTERNS.DATE.test(iso)) return null;
  if (todayISO && iso < todayISO) return null;

  const byDate = lesson.ingredientsByDate;
  if (byDate && Object.prototype.hasOwnProperty.call(byDate, iso)) {
    const raw = formatIngredientsText(byDate[iso] || '');
    const items = parseIngredientsLines(raw);
    return items.length > 0 ? { rawText: raw, items } : null;
  }

  // Legacy single-list fallback: only when enabled, scheduled on this exact date, AND non-empty
  if (
    lesson.ingredientsEnabled === true &&
    Array.isArray(lesson.ingredientsDates) &&
    lesson.ingredientsDates.includes(iso)
  ) {
    const raw = formatIngredientsText(lesson.ingredientsText || '');
    const items = parseIngredientsLines(raw);
    return items.length > 0 ? { rawText: raw, items } : null;
  }

  return null;
}

/**
 * Lists all upcoming YYYY-MM-DD dates (`>= todayISO`) that actually have non-empty ingredients entered.
 */
export function getAllLessonIngredientDates(
  lesson: Partial<TimetableLesson>,
  todayISO?: string
): string[] {
  const dateSet = new Set<string>();
  const cleanByDate = sanitizeIngredientsByDate(lesson.ingredientsByDate, todayISO);
  for (const d of Object.keys(cleanByDate)) {
    dateSet.add(d);
  }
  if (
    lesson.ingredientsEnabled === true &&
    Array.isArray(lesson.ingredientsDates) &&
    parseIngredientsLines(lesson.ingredientsText).length > 0
  ) {
    for (const d of sanitizeIngredientDates(lesson.ingredientsDates, todayISO)) {
      dateSet.add(d);
    }
  }
  return Array.from(dateSet)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, LIMITS.TIMETABLE_INGREDIENTS_DATES_MAX);
}

/**
 * Gently flags UK practical/kit subjects (PE, swimming, forest school, dance) so parents can spot
 * kit days at a glance. Catering/Food ingredients are only shown on dates with entered ingredients.
 */
export function detectPracticalKitCue(subject: string, kind: TimetableLessonKind): KitCue | null {
  if (kind === 'break' || kind === 'registration') return null;
  const s = subject.trim().toLowerCase();
  if (!s) return null;
  if (/\b(swim|swimming)\b/.test(s)) {
    return { label: 'kit', reminderTitle: 'Pack swimming bag' };
  }
  if (/\b(p\.?e\.?|physical\s*ed|games|sport|athletics|fitness|gymnastics)\b/.test(s)) {
    return { label: 'kit', reminderTitle: 'Pack PE kit' };
  }
  if (/\b(forest\s*school|outdoor\s*learning|outdoor\s*ed)\b/.test(s)) {
    return { label: 'kit', reminderTitle: 'Pack forest school kit' };
  }
  if (/\b(dance)\b/.test(s)) {
    return { label: 'kit', reminderTitle: 'Pack dance kit' };
  }
  return null;
}

/**
 * Finds the next ISO date matching `targetDay` (1=Mon..5=Fri) starting from `fromISO` (inclusive).
 */
export function getNextWeekdayISO(targetDay: TimetableDayNumber, fromISO: string): string {
  const d = parseISODate(fromISO);
  const current = d.getDay(); // Sun=0, Mon=1..Sat=6
  const delta = (targetDay - current + 7) % 7;
  d.setDate(d.getDate() + delta);
  return toISODate(d);
}

/**
 * Prepares a SIMS ID screenshot for sharp Gemini OCR without exceeding payload limits.
 * Preserves crisp text up to 1600px on the longest side at 0.82 JPEG quality so small room numbers stay sharp.
 */
export async function prepareTimetableScreenshotForScan(file: File): Promise<{
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  dataBase64: string;
  previewUrl: string;
}> {
  return compressImageFileForScan(file, 'dense', { maxPassthroughBytes: 1_200_000 });
}

const NAMED_VENUE_KEYWORD_RE =
  /\b(room|hall|gym|gymnasium|lab|laboratory|studio|field|fields|pitch|pitches|court|courts|pool|library|theatre|theater|centre|center|block|kitchen|workshop|canteen|dining|office|chapel|atrium|yard|astro|astroturf|track|pavilion|annexe|annex|hub|suite|house|barn|pod|wing|gallery|auditorium|main|staff|sports|playground|refectory|commons|sixth\s*form)\b/i;

const SHORT_CODE_UPPER_RE = /^[A-Z0-9]{1,5}(?:[-/][A-Z0-9]{1,4})?$/;

/**
 * Normalises a raw room or named venue into a clean saved value:
 * - Strips leading "Rm", "Room", "okm", or stray pipe/bullet tokens ("Rm 46" / "ROOM 46" -> "46")
 * - Preserves trailing "room" inside named venues ("Main staff room" stays "Main staff room")
 * - Normalises slash/caps venue variants ("SPORTS / FIELD" -> "Sports Field", "MAIN STAFF ROOM" -> "Main Staff Room")
 */
export function normalizeImportedRoom(raw: string): string {
  let cleaned = raw
    .trim()
    .replace(/^[|¦•·:\-\s]+/, '')
    .replace(/[|¦•·]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';

  // Strip leading Rm / Room / okm prefixes only when followed by another token
  cleaned = cleaned
    .replace(/^(?:okm|o\.?k\.?m\.?|rm\.?|room)\s*[:.\-]?\s+(?=\S)/i, '')
    .replace(/^(?:okm|o\.?k\.?m\.?|rm\.?)(?=[0-9]+[A-Za-z]?$)/i, '')
    .trim();

  if (!cleaned) return '';

  // Normalise "SPORTS / FIELD" -> "Sports Field"
  cleaned = cleaned.replace(/\bsports?\s*\/\s*field\b/gi, 'Sports Field');

  // If OCR / pill badge gave ALL CAPS multi-word or long venue name (e.g. "MAIN STAFF ROOM"),
  // convert to clean Title Case while preserving short room codes like "B12" or "ICT1".
  const hasLower = /[a-z]/.test(cleaned);
  const hasUpper = /[A-Z]/.test(cleaned);
  if (hasUpper && !hasLower && !SHORT_CODE_UPPER_RE.test(cleaned)) {
    const keepUpper = new Set(['ICT', 'PE', 'DT', 'RE', 'PSHE', 'SEN', 'IT', '3G', '4G']);
    cleaned = cleaned
      .split(' ')
      .map((word) => {
        if (keepUpper.has(word)) return word;
        if (/^[0-9]+[A-Z]{0,2}$/.test(word)) return word;
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(' ');
  }

  return truncateUtf8Bytes(cleaned, LIMITS.TIMETABLE_ROOM_MAX);
}

/**
 * Recognises UK teacher name patterns (e.g. "Miss G L Henderson", "Mrs K S J Jenkins", "Mr J M Rees").
 */
export const UK_TEACHER_TITLE_RE = /^(?:Miss|Mrs|Mr|Ms|Mx|Dr|Prof)\.?\s+[A-Z]/i;

const SUBJECT_WORD_IN_VENUE_RE =
  /\b(?:studies|science|technology|tech|skills|education|catering|nutrition|literature|language|diploma|gcse|btec|sixth\s*form)\b/i;

export function isNamedVenueText(raw: string): boolean {
  const cleaned = raw.trim();
  if (!cleaned || cleaned.length > 40) return false;
  if (UK_TEACHER_TITLE_RE.test(cleaned)) return false;
  if (/^(?:okm|o\.?k\.?m\.?|rm\.?|room)\s*[:.\-]?\s*\S+/i.test(cleaned)) return true;
  if (/^(?:okm|o\.?k\.?m\.?|rm\.?)[0-9]+/i.test(cleaned)) return true;
  if (/\bsports?\s*\/\s*field\b/i.test(cleaned)) return true;
  if (SUBJECT_WORD_IN_VENUE_RE.test(cleaned)) return false;
  if (/^(?:sports?|main|staff)$/i.test(cleaned)) return false;
  return NAMED_VENUE_KEYWORD_RE.test(cleaned) && !/[&+]/.test(cleaned);
}

/**
 * Splits a "Room | Teacher" string (or OCR-degraded variants such as
 * "46 I Miss G L Henderson", "46 Miss G L Henderson", "Main staff room Mrs K S J Jenkins",
 * "| Miss K McColl", "l Miss K McColl") into clean room and teacher strings.
 */
export function splitRoomAndTeacher(raw: string): {
  room: string;
  teacher: string;
  matched: boolean;
} {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return { room: '', teacher: '', matched: false };

  // 1. Explicit pipe / broken pipe separator
  if (/[|¦]/.test(cleaned)) {
    const idx = cleaned.search(/[|¦]/);
    const left = cleaned.slice(0, idx).trim();
    const right = cleaned.slice(idx + 1).replace(/^[|¦\s]+/, '').trim();
    return {
      room: normalizeImportedRoom(left),
      teacher: truncateUtf8Bytes(right, LIMITS.TIMETABLE_TEACHER_MAX),
      matched: true,
    };
  }

  // 2. Leading corrupted pipe before teacher title (e.g. "l Miss K McColl", "I Mrs L Baynham", "/ Miss K McColl")
  const leadingBrokenPipe = /^[Il!\/\\\][]\s+((?:Miss|Mrs|Mr|Ms|Mx|Dr|Prof)\.?\s+.+)$/i.exec(
    cleaned
  );
  if (leadingBrokenPipe) {
    return {
      room: '',
      teacher: truncateUtf8Bytes(leadingBrokenPipe[1].trim(), LIMITS.TIMETABLE_TEACHER_MAX),
      matched: true,
    };
  }

  // 3. Room/venue followed by OCR-corrupted divider ("I", "l", "/", "!", "]") + teacher title
  const ocrBrokenSep =
    /^(.{1,34}?)\s+[Il!\/\\\][]\s+((?:Miss|Mrs|Mr|Ms|Mx|Dr|Prof)\.?\s+.+)$/i.exec(cleaned);
  if (ocrBrokenSep) {
    return {
      room: normalizeImportedRoom(ocrBrokenSep[1]),
      teacher: truncateUtf8Bytes(ocrBrokenSep[2].trim(), LIMITS.TIMETABLE_TEACHER_MAX),
      matched: true,
    };
  }

  // 4. Dropped divider between explicit room code/prefix or named venue and teacher title
  const roomThenTeacher =
    /^((?:(?:okm|o\.?k\.?m\.?|rm\.?|room)\s*[:.\-]?\s*)?(?:[0-9]{1,3}[A-Za-z]?|[A-Z]{1,3}[0-9]{1,3}))\s+((?:Miss|Mrs|Mr|Ms|Mx|Dr|Prof)\.?\s+.+)$/i.exec(
      cleaned
    );
  if (roomThenTeacher) {
    return {
      room: normalizeImportedRoom(roomThenTeacher[1]),
      teacher: truncateUtf8Bytes(roomThenTeacher[2].trim(), LIMITS.TIMETABLE_TEACHER_MAX),
      matched: true,
    };
  }

  const venueThenTeacher =
    /^([A-Za-z0-9\s/&'-]{3,32}?\b(?:room|hall|gym|lab|laboratory|studio|field|pitch|court|pool|library|theatre|theater|block|office|kitchen|workshop|canteen|suite|annex|annexe|hub))\s+((?:Miss|Mrs|Mr|Ms|Mx|Dr|Prof)\.?\s+.+)$/i.exec(
      cleaned
    );
  if (venueThenTeacher) {
    return {
      room: normalizeImportedRoom(venueThenTeacher[1]),
      teacher: truncateUtf8Bytes(venueThenTeacher[2].trim(), LIMITS.TIMETABLE_TEACHER_MAX),
      matched: true,
    };
  }

  // 5. Teacher only
  if (UK_TEACHER_TITLE_RE.test(cleaned) && cleaned.length <= 50) {
    return {
      room: '',
      teacher: truncateUtf8Bytes(cleaned, LIMITS.TIMETABLE_TEACHER_MAX),
      matched: true,
    };
  }

  return { room: '', teacher: '', matched: false };
}

/**
 * Formats a room label cleanly without awkward doubling:
 * - "46" -> "Room 46" (or "Rm 46" when compact)
 * - "B12" -> "Room B12" (or "Rm B12" when compact)
 * - "Room 46" -> "Room 46"
 * - "Main staff room", "Sports Field", "Sports Hall", "Lab 2", "Gym", "Studio 1" -> kept as-is
 */
export function formatRoomLabel(rawRoom: string, compact = false): string {
  const cleaned = normalizeImportedRoom(rawRoom);
  if (!cleaned) return '';
  if (/^(rm\.?|room)\b/i.test(cleaned)) {
    return compact ? cleaned.replace(/^room\b/i, 'Rm') : cleaned;
  }
  if (NAMED_VENUE_KEYWORD_RE.test(cleaned)) {
    return cleaned;
  }
  return compact ? `Rm ${cleaned}` : `Room ${cleaned}`;
}

/**
 * Deduplicates overlapping lessons across multiple uploaded screenshots in the same batch,
 * preferring the richer row when times, rooms, or teachers differ in completeness.
 */
export function deduplicateTimetableLessons<T extends TimetableLesson>(
  lessons: T[],
  rotation: TimetableRotation
): T[] {
  const richness = (l: TimetableLesson) =>
    (l.startTime ? 2 : 0) +
    (l.endTime ? 2 : 0) +
    (l.room ? 2 : 0) +
    (l.teacher ? 2 : 0) +
    (l.period ? 1 : 0);

  const byKey = new Map<string, T>();
  for (const item of lessons) {
    const wk = rotation === 'single' ? 'A' : item.week;
    const subj = item.subject.trim().toLowerCase().replace(/\s+/g, ' ');
    const timeKey = item.startTime || item.period.trim().toLowerCase();
    const key = `${wk}|${item.day}|${timeKey}|${subj}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
      continue;
    }
    const mergeIngMaps = (primary?: Record<string, string>, secondary?: Record<string, string>) => {
      const merged = sanitizeIngredientsByDate({
        ...(secondary || {}),
        ...(primary || {}),
      });
      return Object.keys(merged).length > 0 ? merged : undefined;
    };
    const existingSourceDate = (existing as TimetableScannedLesson).sourceDate;
    const itemSourceDate = (item as TimetableScannedLesson).sourceDate;
    if (richness(item) > richness(existing)) {
      const mergedSourceDate = itemSourceDate || existingSourceDate;
      const mergedIngredientsText = item.ingredientsText || existing.ingredientsText;
      const mergedIngredientsEnabled =
        typeof item.ingredientsEnabled === 'boolean'
          ? item.ingredientsEnabled
          : existing.ingredientsEnabled;
      const mergedIngredientsDates =
        Array.isArray(item.ingredientsDates) || Array.isArray(existing.ingredientsDates)
          ? sanitizeIngredientDates([
              ...(item.ingredientsDates || []),
              ...(existing.ingredientsDates || []),
            ])
          : undefined;
      const mergedIngredientsByDate = mergeIngMaps(
        item.ingredientsByDate,
        existing.ingredientsByDate
      );
      byKey.set(key, {
        ...item,
        room: item.room || existing.room,
        teacher: item.teacher || existing.teacher,
        period: item.period || existing.period,
        startTime: item.startTime || existing.startTime,
        endTime: item.endTime || existing.endTime,
        ...(mergedSourceDate ? { sourceDate: mergedSourceDate } : {}),
        ...(typeof mergedIngredientsEnabled === 'boolean'
          ? { ingredientsEnabled: mergedIngredientsEnabled }
          : {}),
        ...(mergedIngredientsText ? { ingredientsText: mergedIngredientsText } : {}),
        ...(mergedIngredientsDates !== undefined
          ? { ingredientsDates: mergedIngredientsDates }
          : {}),
        ...(mergedIngredientsByDate ? { ingredientsByDate: mergedIngredientsByDate } : {}),
      } as T);
    } else {
      const mergedSourceDate = existingSourceDate || itemSourceDate;
      const mergedIngredientsText = existing.ingredientsText || item.ingredientsText;
      const mergedIngredientsEnabled =
        typeof existing.ingredientsEnabled === 'boolean'
          ? existing.ingredientsEnabled
          : item.ingredientsEnabled;
      const mergedIngredientsDates =
        Array.isArray(existing.ingredientsDates) || Array.isArray(item.ingredientsDates)
          ? sanitizeIngredientDates([
              ...(existing.ingredientsDates || []),
              ...(item.ingredientsDates || []),
            ])
          : undefined;
      const mergedIngredientsByDate = mergeIngMaps(
        existing.ingredientsByDate,
        item.ingredientsByDate
      );
      byKey.set(key, {
        ...existing,
        room: existing.room || item.room,
        teacher: existing.teacher || item.teacher,
        period: existing.period || item.period,
        startTime: existing.startTime || item.startTime,
        endTime: existing.endTime || item.endTime,
        ...(mergedSourceDate ? { sourceDate: mergedSourceDate } : {}),
        ...(typeof mergedIngredientsEnabled === 'boolean'
          ? { ingredientsEnabled: mergedIngredientsEnabled }
          : {}),
        ...(mergedIngredientsText ? { ingredientsText: mergedIngredientsText } : {}),
        ...(mergedIngredientsDates !== undefined
          ? { ingredientsDates: mergedIngredientsDates }
          : {}),
        ...(mergedIngredientsByDate ? { ingredientsByDate: mergedIngredientsByDate } : {}),
      } as T);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Generates a cryptographically random 32-character alphanumeric share token (~190 bits entropy).
 */
export function generateShareToken(length = 32): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const targetLen = Math.max(LIMITS.SHARE_TOKEN_MIN, Math.min(LIMITS.SHARE_TOKEN_MAX, length));
  const out: string[] = [];
  const buf = new Uint32Array(targetLen);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buf);
    for (let i = 0; i < targetLen; i++) {
      out.push(alphabet[buf[i] % alphabet.length]);
    }
  } else {
    for (let i = 0; i < targetLen; i++) {
      out.push(alphabet[Math.floor(Math.random() * alphabet.length)]);
    }
  }
  return out.join('');
}

function isNonPublicOriginUrl(url: URL): boolean {
  const protocol = url.protocol.toLowerCase();
  if (protocol !== 'https:' && protocol !== 'http:') return true;
  const host = url.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.startsWith('ais-dev-')
  ) {
    return true;
  }
  return false;
}

export function isUsingFallbackShareOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isNonPublicOriginUrl(new URL(window.location.href));
  } catch {
    return true;
  }
}

export function getPublicTimetableShareBaseUrl(): string {
  const configuredRaw = (
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_API_BASE_URL as string | undefined)
      : undefined
  )
    ?.trim()
    .replace(/\/+$/, '');

  const configured =
    configuredRaw && /^https?:\/\//i.test(configuredRaw) ? configuredRaw : '';

  if (typeof window !== 'undefined') {
    try {
      const current = new URL(window.location.href);
      if (!isNonPublicOriginUrl(current)) {
        return current.origin;
      }
    } catch {
      // fall through to configured / default public base URL
    }
  }

  return configured || DEFAULT_API_BASE_URL;
}

export function buildTimetableShareUrl(token: string): string {
  const base = getPublicTimetableShareBaseUrl().replace(/\/+$/, '');
  const url = new URL(`${base}/`);
  url.searchParams.set('timetable', token);
  return url.toString();
}

/**
 * Collects up to 30 anonymous YYYY-MM-DD Monday dates representing full Mon–Fri school holiday weeks
 * around the current year so a shared read-only timetable can pause Week A/B rotation without
 * exposing any private calendar event titles or household data.
 */
export function extractFullHolidayMondays(
  events: FamilyEvent[],
  childId: string,
  referenceISO: string
): string[] {
  const baseMon = getMondayOfWeekISO(referenceISO);
  const startMon = addDaysISO(baseMon, -16 * 7);
  const results: string[] = [];
  for (let i = 0; i < 80 && results.length < LIMITS.SHARE_HOLIDAY_MONDAYS_MAX; i++) {
    const checkMon = addDaysISO(startMon, i * 7);
    if (isFullSchoolHolidayWeek(checkMon, events, childId)) {
      results.push(checkMon);
    }
  }
  return results;
}

/**
 * Resolves the active timetable week for a standalone TimetableShare document using its
 * anonymous `holidayMondays` array.
 */
export function resolveSharedTimetableWeek(
  share: {
    rotation: TimetableRotation;
    anchorMonday: string;
    anchorWeek: TimetableWeekCode;
    skipHolidayWeeks: boolean;
    holidayMondays: string[];
  },
  targetISO: string
): TimetableWeekCode {
  if (share.rotation !== 'two_week') return 'A';
  const anchorMon = getMondayOfWeekISO(
    PATTERNS.DATE.test(share.anchorMonday) ? share.anchorMonday : targetISO
  );
  const targetMon = getMondayOfWeekISO(targetISO);
  const rawWeekDiff = Math.round(diffDaysISO(anchorMon, targetMon) / 7);
  if (rawWeekDiff === 0) return share.anchorWeek;

  if (!share.skipHolidayWeeks || share.holidayMondays.length === 0) {
    const flip = Math.abs(rawWeekDiff) % 2 === 1;
    return flip ? (share.anchorWeek === 'A' ? 'B' : 'A') : share.anchorWeek;
  }

  const holidaySet = new Set(share.holidayMondays);
  const step = rawWeekDiff > 0 ? 1 : -1;
  const maxSteps = Math.min(Math.abs(rawWeekDiff), 104);
  let termWeeksElapsed = 0;
  for (let i = 1; i <= maxSteps; i++) {
    const checkMon = addDaysISO(anchorMon, i * step * 7);
    if (!holidaySet.has(checkMon)) {
      termWeeksElapsed += 1;
    }
  }
  const flip = termWeeksElapsed % 2 === 1;
  return flip ? (share.anchorWeek === 'A' ? 'B' : 'A') : share.anchorWeek;
}

/**
 * Formats a child's timetable cleanly as plain text for WhatsApp / SMS sharing.
 */
export function formatTimetableAsText(opts: {
  childName: string;
  label?: string;
  schoolName?: string;
  rotation: TimetableRotation;
  weekStyle: TimetableWeekStyle;
  week: TimetableWeekCode;
  lessons: TimetableLesson[];
  scope: 'day' | 'week';
  day?: TimetableDayNumber;
  hideTeachers?: boolean;
  hideSchool?: boolean;
  includeBreaks?: boolean;
}): string {
  const headerParts = [
    `${opts.childName}'s timetable`,
    opts.label?.trim() || '',
    !opts.hideSchool && opts.schoolName?.trim() ? opts.schoolName.trim() : '',
    opts.rotation === 'two_week' ? formatWeekLabel(opts.week, opts.weekStyle) : '',
  ].filter(Boolean);

  const filtered = sortTimetableLessons(
    opts.lessons.filter((l) => {
      if (opts.rotation === 'two_week' && l.week !== opts.week) return false;
      if (!opts.includeBreaks && (l.kind === 'break' || l.kind === 'registration')) return false;
      if (opts.scope === 'day' && opts.day && l.day !== opts.day) return false;
      return true;
    })
  );

  const lines: string[] = [headerParts.join(' · ')];
  const daysToPrint =
    opts.scope === 'day' && opts.day
      ? TIMETABLE_DAYS.filter((d) => d.day === opts.day)
      : TIMETABLE_DAYS;

  for (const d of daysToPrint) {
    const dayItems = filtered.filter((l) => l.day === d.day);
    if (opts.scope === 'week' && dayItems.length === 0) continue;
    lines.push('');
    lines.push(`${d.full}:`);
    if (dayItems.length === 0) {
      lines.push('  No lessons listed');
      continue;
    }
    for (const lsn of dayItems) {
      const time = formatLessonTimeRange(lsn) || lsn.period || '';
      const room = lsn.room ? formatRoomLabel(lsn.room) : '';
      const teacher = !opts.hideTeachers && lsn.teacher ? lsn.teacher : '';
      const subjectWithRoom = room ? `${lsn.subject} (${room})` : lsn.subject;
      const parts = [time, subjectWithRoom, teacher].filter(Boolean);
      lines.push(`• ${parts.join(' · ')}`);
    }
  }
  return lines.join('\n').trim();
}

/**
 * Given today's sorted lessons and a local HH:MM string, identifies which lesson is
 * happening right now or coming up next.
 */
export function getCurrentAndNextLesson(
  lessons: TimetableLesson[],
  nowHHMM: string
): { currentId: string | null; nextId: string | null } {
  const timed = lessons.filter((l) => PATTERNS.TIME.test(l.startTime));
  let currentId: string | null = null;
  let nextId: string | null = null;

  for (const lsn of timed) {
    const end = PATTERNS.TIME.test(lsn.endTime) ? lsn.endTime : '';
    if (end && nowHHMM >= lsn.startTime && nowHHMM < end) {
      currentId = lsn.id;
    } else if (!nextId && nowHHMM < lsn.startTime) {
      nextId = lsn.id;
    }
  }
  return { currentId, nextId };
}

function cleanOkmRoomToken(raw: string): string {
  return normalizeImportedRoom(raw);
}

const TIMETABLE_DAY_MAP: Record<string, TimetableDayNumber> = {
  monday: 1,
  mon: 1,
  mondav: 1,
  rnonday: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  tuesdav: 2,
  luesday: 2,
  '1uesday': 2,
  wednesday: 3,
  wed: 3,
  wednesdav: 3,
  wednesdy: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursdav: 4,
  fhursday: 4,
  friday: 5,
  fri: 5,
  fridav: 5,
  fnday: 5,
  fniday: 5,
};

export const TIMETABLE_MONTH_LOOKUP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
  becember: 12,
  decernber: 12,
  becemiser: 12,
  becamiser: 12,
  brecemiser: 12,
  breceimisier: 12,
};

function buildValidatedCalendarISO(year: number, month: number, day: number): string {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return '';
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return '';
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Resolves a day + month without a year (e.g. "14 Dec", "14/12") to the closest valid
 * YYYY-MM-DD around `referenceDateISO`.
 */
export function resolveYearlessDayMonthISO(
  dayNum: number,
  monthNum: number,
  referenceDateISO: string = getTodayISO()
): string {
  const refISO = PATTERNS.DATE.test(referenceDateISO) ? referenceDateISO : getTodayISO();
  const refYear = Number(refISO.slice(0, 4));
  let bestISO = '';
  let bestDist = Number.POSITIVE_INFINITY;

  for (const yr of [refYear - 1, refYear, refYear + 1]) {
    const candidate = buildValidatedCalendarISO(yr, monthNum, dayNum);
    if (!candidate) continue;
    const dist = Math.abs(diffDaysISO(refISO, candidate));
    if (dist < bestDist) {
      bestDist = dist;
      bestISO = candidate;
    }
  }
  return bestISO;
}

/**
 * Parses a standalone or banner calendar date ("Mon 14 Dec", "14 Dec", "14/12", "Thursday 17th December 2026",
 * or "Mon 14" paired with a month header) into a validated YYYY-MM-DD string, or "" if none found.
 */
export function parsePrintedCalendarDateToISO(
  text: string,
  referenceDateISO: string = getTodayISO(),
  fallbackMonthYear?: { month?: number; year?: number }
): string {
  const refISO = PATTERNS.DATE.test(referenceDateISO) ? referenceDateISO : getTodayISO();
  const normalized = text
    .replace(/\b(2)[89](0[0-9]{2}|60)\b/g, '2026')
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return '';

  // 1. Strict YYYY-MM-DD
  const isoMatch = /\b([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})\b/.exec(normalized);
  if (isoMatch) {
    const iso = buildValidatedCalendarISO(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (iso) return iso;
  }

  // 2. UK word date with year ("14th Dec 2026", "Mon 14 December 2026")
  const wordWithYear =
    /\b([0-9]{1,2})(?:st|nd|rd|th|h|%)?\s+([A-Za-z]{3,14})\s+(20[0-9]{2})\b/i.exec(normalized);
  if (wordWithYear) {
    const month = TIMETABLE_MONTH_LOOKUP[wordWithYear[2].toLowerCase()];
    if (month) {
      const iso = buildValidatedCalendarISO(Number(wordWithYear[3]), month, Number(wordWithYear[1]));
      if (iso) return iso;
    }
  }

  // 3. Numeric DD/MM/YYYY
  const slashWithYear = /\b([0-3]?[0-9])[\/.-]([0-1]?[0-9])[\/.-](20[0-9]{2})\b/.exec(normalized);
  if (slashWithYear) {
    const iso = buildValidatedCalendarISO(
      Number(slashWithYear[3]),
      Number(slashWithYear[2]),
      Number(slashWithYear[1])
    );
    if (iso) return iso;
  }

  // 4. Month-first with year ("Dec 14 2026")
  const monthFirstWithYear =
    /\b([A-Za-z]{3,14})\s+([0-9]{1,2})(?:st|nd|rd|th|h|%)?\s+(20[0-9]{2})\b/i.exec(normalized);
  if (monthFirstWithYear) {
    const month = TIMETABLE_MONTH_LOOKUP[monthFirstWithYear[1].toLowerCase()];
    if (month) {
      const iso = buildValidatedCalendarISO(
        Number(monthFirstWithYear[3]),
        month,
        Number(monthFirstWithYear[2])
      );
      if (iso) return iso;
    }
  }

  // 5. Year-less UK word date ("14 Dec", "Mon 14 Dec", "Thursday 17th December")
  const wordNoYear = /\b([0-9]{1,2})(?:st|nd|rd|th|h|%)?\s+([A-Za-z]{3,14})\b/i.exec(normalized);
  if (wordNoYear) {
    const month = TIMETABLE_MONTH_LOOKUP[wordNoYear[2].toLowerCase()];
    const dayNum = Number(wordNoYear[1]);
    if (month) {
      if (fallbackMonthYear?.year && fallbackMonthYear.month === month) {
        const hinted = buildValidatedCalendarISO(fallbackMonthYear.year, month, dayNum);
        if (hinted) return hinted;
      }
      const iso = resolveYearlessDayMonthISO(dayNum, month, refISO);
      if (iso) return iso;
    }
  }

  // 6. Year-less Month-first ("Dec 14", "December 17th")
  const monthFirstNoYear = /\b([A-Za-z]{3,14})\s+([0-9]{1,2})(?:st|nd|rd|th|h|%)?\b/i.exec(normalized);
  if (monthFirstNoYear) {
    const month = TIMETABLE_MONTH_LOOKUP[monthFirstNoYear[1].toLowerCase()];
    const dayNum = Number(monthFirstNoYear[2]);
    if (month) {
      if (fallbackMonthYear?.year && fallbackMonthYear.month === month) {
        const hinted = buildValidatedCalendarISO(fallbackMonthYear.year, month, dayNum);
        if (hinted) return hinted;
      }
      const iso = resolveYearlessDayMonthISO(dayNum, month, refISO);
      if (iso) return iso;
    }
  }

  // 7. Year-less UK numeric slash ("14/12")
  const slashNoYear = /(?:^|[\s(])([0-3]?[0-9])\/([0-1]?[0-9])(?:$|[\s).,;])/.exec(normalized);
  if (slashNoYear) {
    const iso = resolveYearlessDayMonthISO(Number(slashNoYear[1]), Number(slashNoYear[2]), refISO);
    if (iso) return iso;
  }

  // 8. Weekday + day-of-month when a month banner context is known (e.g. "Mon 14" under "December 2026")
  if (fallbackMonthYear?.month) {
    const wdDayMatch = /^([A-Za-z0-9]+)\s+([0-9]{1,2})(?:st|nd|rd|th)?$/i.exec(normalized);
    if (wdDayMatch) {
      const wd = TIMETABLE_DAY_MAP[wdDayMatch[1].toLowerCase().replace(/[^a-z0-9]/g, '')];
      const dayNum = Number(wdDayMatch[2]);
      if (wd && dayNum >= 1 && dayNum <= 31) {
        const candidateMonths = [
          fallbackMonthYear.month,
          fallbackMonthYear.month === 12 ? 1 : fallbackMonthYear.month + 1,
          fallbackMonthYear.month === 1 ? 12 : fallbackMonthYear.month - 1,
        ];
        for (const m of candidateMonths) {
          const yr =
            fallbackMonthYear.year ?? Number(resolveYearlessDayMonthISO(15, m, refISO).slice(0, 4));
          const candidate =
            fallbackMonthYear.year && m === fallbackMonthYear.month
              ? buildValidatedCalendarISO(yr, m, dayNum)
              : resolveYearlessDayMonthISO(dayNum, m, refISO);
          if (candidate && getWeekdayNumber(candidate) === wd) {
            return candidate;
          }
        }
      }
    }
  }

  return '';
}

/**
 * Extracts a printed calendar month + year banner such as "December 2026" or "December".
 */
export function extractMonthYearHint(text: string): { month: number; year?: number } | null {
  const norm = text
    .replace(/\b(2)[89](0[0-9]{2}|60)\b/g, '2026')
    .replace(/\s+/g, ' ')
    .trim();
  const withYear = /^([A-Za-z]{3,14})\s+(20[0-9]{2})$/i.exec(norm);
  if (withYear) {
    const month = TIMETABLE_MONTH_LOOKUP[withYear[1].toLowerCase()];
    if (month) return { month, year: Number(withYear[2]) };
  }
  const justMonth = /^([A-Za-z]{3,14})$/i.exec(norm);
  if (justMonth) {
    const month = TIMETABLE_MONTH_LOOKUP[justMonth[1].toLowerCase()];
    if (month && justMonth[1].length >= 4) return { month };
  }
  return null;
}

/**
 * Deterministic zero-AI parser for pasted or OCR-extracted UK school timetable text.
 * Supports WEEK A / WEEK B / Week 1 / Week 2 headings, bulleted or date-tagged weekday headings
 * (both with and without a year, e.g. "Mon 14 Dec", "Thursday 17 Dec", "14/12"),
 * 2-pipe single-line rows ("Subject | Rm 91 | Teacher 08:55 - 09:55"), SIMS vertical rows
 * ("Science" + "46 | Miss G L Henderson"), OCR-degraded dividers ("46 I Miss...", "46 Miss..."),
 * named venues ("Main staff room", "Sports Field"), and multi-line wrapped subjects.
 */
export function parsePastedTimetableText(
  rawText: string,
  defaultWeek: TimetableWeekCode = 'A',
  referenceDateISO: string = getTodayISO()
): {
  lessons: TimetableScannedLesson[];
  detectedRotation: TimetableRotation;
  detectedWeekStyle: TimetableWeekStyle;
  matchedDates: TimetableMatchedDate[];
} {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/\s+/g, ' '))
    .filter(Boolean);

  const refISO = PATTERNS.DATE.test(referenceDateISO) ? referenceDateISO : getTodayISO();
  let headerMonthYear: { month?: number; year?: number } | undefined;

  let currentWeek: TimetableWeekCode = defaultWeek;
  let currentDay: TimetableDayNumber = 1;
  let currentSourceDate = '';
  let sawWeekA = false;
  let sawWeekB = false;
  let sawNumericWeek = false;

  const lessons: TimetableLesson[] = [];
  const sourceDateByLessonId = new Map<string, string>();
  const matchedDatesMap = new Map<string, TimetableDayNumber>();
  let pendingSubject = '';
  let pendingStart = '';
  let pendingEnd = '';
  let pendingPeriod = '';
  let pendingRoom = '';
  let pendingTeacher = '';

  const matchWeekdayToken = (word: string): TimetableDayNumber | null => {
    const clean = word.toLowerCase().replace(/[^a-z0-9]/g, '');
    return TIMETABLE_DAY_MAP[clean] ?? null;
  };

  const inferKind = (subject: string): TimetableLessonKind => {
    if (/^(break|lunch|recess)$/i.test(subject)) return 'break';
    if (/^(am\s*reg|pm\s*reg|reg|registration|tutor|form\s*time|assembly)$/i.test(subject)) {
      return 'registration';
    }
    return 'lesson';
  };

  const flushPending = (room = '', teacher = '') => {
    if (!pendingSubject) return;
    const id = makeSafeId('lsn');
    const subject = pendingSubject.slice(0, LIMITS.TIMETABLE_SUBJECT_MAX);
    const finalRoom = cleanOkmRoomToken(room || pendingRoom).slice(0, LIMITS.TIMETABLE_ROOM_MAX);
    const finalTeacher = (teacher || pendingTeacher)
      .trim()
      .slice(0, LIMITS.TIMETABLE_TEACHER_MAX);
    if (currentSourceDate && getWeekdayNumber(currentSourceDate) === currentDay) {
      sourceDateByLessonId.set(id, currentSourceDate);
    }
    lessons.push({
      id,
      week: currentWeek,
      day: currentDay,
      period: pendingPeriod.slice(0, LIMITS.TIMETABLE_PERIOD_MAX),
      startTime: pendingStart,
      endTime: pendingEnd,
      subject,
      room: finalRoom,
      teacher: finalTeacher,
      kind: inferKind(subject),
    });
    pendingSubject = '';
    pendingStart = '';
    pendingEnd = '';
    pendingPeriod = '';
    pendingRoom = '';
    pendingTeacher = '';
  };

  const extractInlineTimes = (text: string) => {
    const matches = Array.from(text.matchAll(/\b([0-9]{1,2}[:.][0-9]{2})\b/g));
    const cleanedTimes = matches
      .map((m) => normalizeTimetableTime(m[1]))
      .filter(Boolean);
    const stripped = text
      .replace(/\b[0-9]{1,2}[:.][0-9]{2}\s*(?:[-–—to]+\s*[0-9]{1,2}[:.][0-9]{2})?\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return { cleanedTimes, stripped };
  };

  const looksLikeNonLessonBanner = (text: string): boolean => {
    const t = text.trim();
    if (!t) return true;
    if (/^page\s+\d+\s+of\s+\d+/i.test(t)) return true;
    if (/^hello\s+[a-z]+(?:\s+[a-z]+)*$/i.test(t)) return true;
    if (/^(?:privacy\s*policy|sims[\s\-]*parent(?:\.co\.uk)?|back\s*to\s*top)$/i.test(t)) {
      return true;
    }
    // Single-char or pure-symbol OCR chrome noise from nav rails / icons
    if (t.replace(/[^A-Za-z]/g, '').length < 2) return true;
    if (/\b(?:two-week\s+rotating\s+timetable|year\s+\d{1,2}\s+schedule|lesson\s+times:|alternating\s+cycle|for\s+import\s+into\s+app)\b/i.test(t)) {
      return true;
    }
    if (/^\d{1,2}(?:st|nd|rd|th)?\s*[-–—]\s*\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,14}(?:\s+20\d{2})?$/i.test(t)) {
      return true;
    }
    return false;
  };

  for (const rawLine of lines) {
    // Strip leading decorative bullet markers (e.g. "• Monday 14th December 2026")
    let line = rawLine.replace(/^[•▪▸◦·*\-—–|_[\]()]+/, '').replace(/[•▪▸◦·*\-—–|]+$/, '').trim();
    if (!line) continue;

    // Month header banner (e.g. "December 2026")
    const mh = extractMonthYearHint(line);
    if (mh) {
      headerMonthYear = mh;
      continue;
    }

    // Week heading: "WEEK A", "Week B", "WEEK B — NEXT WEEK", "Week A — This Week", "Week 1", "Week 2"
    const weekMatch = /^(?:week\s*|wk\s*)(a|b|1|2)\b(?:\s*[—–\-•|]\s*(?:this|next)\s*week.*)?$/i.exec(
      line
    ) || (line.length <= 36 ? /^(?:week\s*|wk\s*)(a|b|1|2)\b/i.exec(line) : null);
    if (
      weekMatch &&
      !/\btimetable\b/i.test(line) &&
      (line.length <= 36 || /\b(?:this|next)\s*week\b/i.test(line))
    ) {
      flushPending();
      currentSourceDate = '';
      const token = weekMatch[1].toUpperCase();
      if (token === 'B' || token === '2') {
        currentWeek = 'B';
        sawWeekB = true;
        if (token === '2') sawNumericWeek = true;
      } else {
        currentWeek = 'A';
        sawWeekA = true;
        if (token === '1') sawNumericWeek = true;
      }
      continue;
    }

    if (looksLikeNonLessonBanner(line)) {
      continue;
    }

    // Banner line carrying a printed full or year-less calendar date (e.g. "Today | 10th Dec", "Mon 14 Dec", "Thursday 17 Dec", "14/12")
    const isWeekRangeHeader =
      /^(?:week\s*commencing|w\/c|term\b)/i.test(line) ||
      /\b[0-9]{1,2}(?:st|nd|rd|th)?\s*[-–—]\s*[0-9]{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,14}\b/i.test(
        line
      );
    if (isWeekRangeHeader) {
      currentSourceDate = '';
    }
    const firstWordMatch = /^([^\s|:,.\-—–]+)(.*)$/.exec(line);
    const leadingDay = firstWordMatch ? matchWeekdayToken(firstWordMatch[1]) : null;
    const startsWithRelative = /^(?:today|tomorrow|yesterday)\b/i.test(line);
    const parsedBannerISO =
      !isWeekRangeHeader && !/[|¦]/.test(line)
        ? parsePrintedCalendarDateToISO(line, refISO, headerMonthYear)
        : '';
    const dateBannerWeekday = parsedBannerISO ? getWeekdayNumber(parsedBannerISO) : null;

    if (
      dateBannerWeekday &&
      (startsWithRelative || leadingDay !== null || line.length <= 44)
    ) {
      flushPending();
      currentDay = dateBannerWeekday;
      currentSourceDate = parsedBannerISO;
      matchedDatesMap.set(parsedBannerISO, dateBannerWeekday);
      continue;
    }

    // Day heading: "Monday", "Tuesday (Week A)", "Monday  Monday", or "Tuesday | Business | 33 | Miss..."
    if (leadingDay !== null) {
      const restAfterDay = (firstWordMatch?.[2] || '')
        .replace(/^[|¦,:.\-\s—–]+/, '')
        .trim();
      const restFirstToken = restAfterDay.split(/\s+/)[0] || '';
      const restIsRepeatedWeekday = matchWeekdayToken(restFirstToken) === leadingDay;
      const isPureDayHeading =
        !restAfterDay ||
        restIsRepeatedWeekday ||
        /^(?:\(?\s*week\s*[ab12]\s*\)?)$/i.test(restAfterDay) ||
        /^[0-9]{1,2}(?:st|nd|rd|th)?(?:\s+[a-z]{3,14})?(?:\s+20[0-9]{2})?$/i.test(restAfterDay);
      if (isPureDayHeading) {
        flushPending();
        currentDay = leadingDay;
        currentSourceDate = parsedBannerISO && dateBannerWeekday === leadingDay ? parsedBannerISO : '';
        if (currentSourceDate) matchedDatesMap.set(currentSourceDate, leadingDay);
        continue;
      }
      // Line begins with a weekday AND continues directly with a lesson on the same line
      if (restAfterDay.length >= 3) {
        flushPending();
        currentDay = leadingDay;
        currentSourceDate = '';
        line = restAfterDay;
      }
    }

    // Multi-pipe / single-line row (e.g. "Religious | Rm 91 | Miss E L Clark 08:55 - 09:55",
    // "Games | Sports Field | Mrs L Baynham 08:55 - 09:55", "Maths | Rm 94 | Mrs R K Weatherhead")
    if (/[|¦]/.test(line)) {
      const { cleanedTimes, stripped: lineWithoutTimes } = extractInlineTimes(line);
      const rawSegments = lineWithoutTimes.split(/[|¦]/).map((s) => s.trim());

      // Case A: 2+ pipes on one line => Subject | Room | Teacher (or Subject | | Teacher)
      if (rawSegments.length >= 3) {
        flushPending();
        const subjSeg = rawSegments[0].replace(/^(?:P[0-9]{1,2}|Period\s*[0-9]{1,2})\s*[:\-–]?\s+/i, '').trim();
        const periodHit = /^(P[0-9]{1,2}|Period\s*[0-9]{1,2})\s*[:\-–]?\s+(.+)$/i.exec(
          rawSegments[0]
        );
        const finalSubj = periodHit ? periodHit[2].trim() : subjSeg;
        const finalPer = periodHit ? periodHit[1].replace(/\s+/g, ' ').trim() : '';

        if (finalSubj) {
          pendingSubject = finalSubj;
          pendingPeriod = finalPer;
          pendingStart = cleanedTimes[0] || '';
          pendingEnd = cleanedTimes[1] || '';
          flushPending(rawSegments[1] || '', rawSegments.slice(2).join(' ').trim());
        }
        continue;
      }

      // Case B: 1 pipe (e.g. "46 | Miss G L Henderson 09:55", "Main staff room | Mrs K S J Jenkins", "| Miss K McColl")
      if (rawSegments.length === 2) {
        const leftRaw = rawSegments[0];
        const rightRaw = rawSegments[1];
        if (!pendingStart && cleanedTimes[0]) pendingStart = cleanedTimes[0];
        else if (!pendingEnd && cleanedTimes[0]) pendingEnd = cleanedTimes[0];
        if (!pendingEnd && cleanedTimes[1]) pendingEnd = cleanedTimes[1];

        if (pendingSubject) {
          flushPending(leftRaw, rightRaw);
          continue;
        }

        // Single-line "Subject | Room" or "Subject | Teacher" (no pendingSubject yet)
        if (leftRaw) {
          pendingSubject = leftRaw;
          if (cleanedTimes[0]) pendingStart = cleanedTimes[0];
          if (cleanedTimes[1]) pendingEnd = cleanedTimes[1];
          const rightSplit = splitRoomAndTeacher(rightRaw);
          if (rightSplit.matched) {
            flushPending(rightSplit.room, rightSplit.teacher);
          } else if (isNamedVenueText(rightRaw) || /^[0-9]{1,3}[A-Za-z]?$|^[A-Z]{1,2}[0-9]{1,3}$/.test(rightRaw)) {
            flushPending(rightRaw, '');
          } else {
            flushPending('', rightRaw);
          }
          continue;
        }
      }
    }

    // Line has non-pipe content; extract inline times first
    const { cleanedTimes, stripped } = extractInlineTimes(line);

    // Standalone time line(s) e.g. "08:55", "09:55", or "08:55 - 09:55"
    if (cleanedTimes.length > 0 && !stripped) {
      if (!pendingStart) {
        pendingStart = cleanedTimes[0];
        if (cleanedTimes[1]) pendingEnd = cleanedTimes[1];
      } else if (!pendingEnd) {
        pendingEnd = cleanedTimes[0];
      }
      continue;
    }

    // When a subject is already pending, check Room+Teacher, standalone Room/Venue, or standalone Teacher
    if (pendingSubject && stripped) {
      const split = splitRoomAndTeacher(stripped);
      if (split.matched) {
        if (!pendingStart && cleanedTimes[0]) pendingStart = cleanedTimes[0];
        else if (!pendingEnd && cleanedTimes[0]) pendingEnd = cleanedTimes[0];
        if (!pendingEnd && cleanedTimes[1]) pendingEnd = cleanedTimes[1];
        flushPending(split.room, split.teacher);
        continue;
      }

      // Standalone room/venue line (e.g. "Room 46", "Rm 32", "Main staff room", "Sports Field", or bare "46")
      const isRoomPrefix = /^(?:okm|o\.?k\.?m\.?|rm\.?|room)\s*[:.\-]?\s*\S+/i.test(stripped);
      const isBareRoomCode = /^[0-9]{1,3}[A-Za-z]?$|^[A-Z]{1,3}[0-9]{1,3}$/.test(stripped);
      if (isRoomPrefix || isNamedVenueText(stripped) || isBareRoomCode) {
        if (!pendingStart && cleanedTimes[0]) pendingStart = cleanedTimes[0];
        else if (!pendingEnd && cleanedTimes[0]) pendingEnd = cleanedTimes[0];
        if (!pendingEnd && cleanedTimes[1]) pendingEnd = cleanedTimes[1];
        pendingRoom = cleanOkmRoomToken(stripped);
        // Only flush immediately if we don't expect a separate teacher line (or leave room attached and flush on next subject/day)
        continue;
      }

      // Multi-line subject continuation before times/room arrive (e.g. "Hospitality &" + "Catering")
      const looksLikeSubjectContinuation =
        !pendingRoom &&
        !pendingTeacher &&
        cleanedTimes.length === 0 &&
        (/(?:&|\band|\bof|\bfor|\bin|-)$/i.test(pendingSubject) ||
          /^(?:Catering|Cert|Certificate|Wellbeing|Technology|Studies|Science|Education|Arts?)$/i.test(
            stripped
          ));
      if (looksLikeSubjectContinuation && pendingSubject.length + stripped.length + 1 <= LIMITS.TIMETABLE_SUBJECT_MAX) {
        pendingSubject = `${pendingSubject} ${stripped}`.trim();
        continue;
      }
    }

    // Fallback for single-line row where OCR turned "|" into "I", "l", or spaces (e.g. "Religious I Rm 91 I Miss E L Clark 08:55 - 09:55")
    if (!pendingSubject && stripped && /\s+(?:Miss|Mrs|Mr|Ms|Mx|Dr|Prof)\.?\s+[A-Z]/i.test(stripped)) {
      const teacherPos = stripped.search(/\s+(?:Miss|Mrs|Mr|Ms|Mx|Dr|Prof)\.?\s+[A-Z]/i);
      const beforeTeacher = stripped.slice(0, teacherPos).replace(/[Il!\/\\\][]$/, '').trim();
      const teacherPart = stripped.slice(teacherPos).trim();
      const partsBySep = beforeTeacher.split(/\s+[Il!\/\\\][]\s+/).map((p) => p.trim()).filter(Boolean);
      let recoveredSubj = beforeTeacher;
      let recoveredRoom = '';
      if (partsBySep.length >= 2) {
        recoveredSubj = partsBySep[0];
        recoveredRoom = partsBySep.slice(1).join(' ');
      } else {
        const trailingRoomPrefix = /\s+((?:okm|o\.?k\.?m\.?|rm\.?|room)\s*[:.\-]?\s*\S+|[0-9]{1,3}[A-Za-z]?|[A-Z]{1,3}[0-9]{1,3}|main\s+staff\s+room|sports?\s*(?:\/|\s+)?field|sports\s+hall|gym|lab\s*[0-9]*)$/i.exec(
          beforeTeacher
        );
        if (trailingRoomPrefix && trailingRoomPrefix.index > 2) {
          recoveredSubj = beforeTeacher.slice(0, trailingRoomPrefix.index).trim();
          recoveredRoom = trailingRoomPrefix[1].trim();
        }
      }
      if (recoveredSubj) {
        pendingSubject = recoveredSubj;
        pendingStart = cleanedTimes[0] || '';
        pendingEnd = cleanedTimes[1] || '';
        flushPending(recoveredRoom, teacherPart);
        continue;
      }
    }

    // New subject line (optional period prefix "P1: Maths 08:55-09:55")
    if (stripped) {
      let subjectText = stripped;
      let nextPeriod = '';
      const pMatch = /^(P[0-9]{1,2}|Period\s*[0-9]{1,2}|Reg|AM\s*Reg|PM\s*Reg)\s*[:\-–]?\s+(.+)$/i.exec(
        stripped
      );
      if (pMatch) {
        nextPeriod = pMatch[1].replace(/\s+/g, ' ').trim();
        subjectText = pMatch[2].trim();
      }
      if (pendingSubject) {
        flushPending();
      }
      pendingSubject = subjectText;
      pendingPeriod = nextPeriod;
      if (cleanedTimes[0]) pendingStart = cleanedTimes[0];
      if (cleanedTimes[1]) pendingEnd = cleanedTimes[1];
    }
  }

  flushPending();

  const detectedRotation: TimetableRotation =
    sawWeekB || (sawWeekA && lessons.some((l) => l.week === 'B')) ? 'two_week' : 'single';
  const detectedWeekStyle: TimetableWeekStyle = sawNumericWeek ? '12' : 'AB';

  const deduped = deduplicateTimetableLessons(lessons, detectedRotation);
  const sanitized = sanitizeTimetableLessonsList(deduped, detectedRotation);
  const scannedLessons: TimetableScannedLesson[] = sanitized.map((l) => {
    const sourceDate = sourceDateByLessonId.get(l.id);
    return sourceDate ? { ...l, sourceDate } : l;
  });

  const matchedDates: TimetableMatchedDate[] = Array.from(matchedDatesMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, day]) => ({ date, day }));

  return {
    lessons: scannedLessons,
    detectedRotation,
    detectedWeekStyle,
    matchedDates,
  };
}


