import {
  LIMITS,
  PATTERNS,
  type ExpandedEventOccurrence,
  type FamilyEvent,
  type RecurrenceConfig,
  type RecurrenceEndType,
  type RecurrenceRule,
  type RecurrenceUnit,
  type ReminderNote,
  type WeekdayCode,
} from '../types';
import { isBirthdayCategory } from '../data/categories';

export interface WeekdayItem {
  code: WeekdayCode;
  short: string;
  full: string;
  letter: string;
  /** Monday = 0 .. Sunday = 6 */
  monIndex: number;
  /** JS Date.getDay(): Sun = 0 .. Sat = 6 */
  jsDay: number;
}

export const WEEKDAY_ITEMS: readonly WeekdayItem[] = [
  { code: 'MO', short: 'Mon', full: 'Monday', letter: 'M', monIndex: 0, jsDay: 1 },
  { code: 'TU', short: 'Tue', full: 'Tuesday', letter: 'T', monIndex: 1, jsDay: 2 },
  { code: 'WE', short: 'Wed', full: 'Wednesday', letter: 'W', monIndex: 2, jsDay: 3 },
  { code: 'TH', short: 'Thu', full: 'Thursday', letter: 'T', monIndex: 3, jsDay: 4 },
  { code: 'FR', short: 'Fri', full: 'Friday', letter: 'F', monIndex: 4, jsDay: 5 },
  { code: 'SA', short: 'Sat', full: 'Saturday', letter: 'S', monIndex: 5, jsDay: 6 },
  { code: 'SU', short: 'Sun', full: 'Sunday', letter: 'S', monIndex: 6, jsDay: 0 },
] as const;

const VALID_RULES = new Set<RecurrenceRule>([
  'none',
  'daily',
  'weekly',
  'fortnightly',
  'monthly',
  'yearly',
  'custom',
]);

const VALID_UNITS = new Set<RecurrenceUnit>(['day', 'week', 'month', 'year']);
const VALID_END_TYPES = new Set<RecurrenceEndType>(['never', 'date', 'count']);
const VALID_WEEKDAYS = new Set<WeekdayCode>(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']);

const WEEKDAY_ORDER = new Map<WeekdayCode, number>(
  WEEKDAY_ITEMS.map((item) => [item.code, item.monIndex])
);
const WEEKDAY_SHORT = new Map<WeekdayCode, string>(
  WEEKDAY_ITEMS.map((item) => [item.code, item.short])
);

// Local pure ISO helpers to avoid circular imports with dateUtils.ts
function toISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseISO(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function addDays(iso: string, days: number): string {
  const d = parseISO(iso);
  d.setDate(d.getDate() + days);
  return toISO(d);
}

function diffDays(fromISO: string, toISOVal: string): number {
  const a = parseISO(fromISO);
  const b = parseISO(toISOVal);
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86_400_000);
}

function addMonthsSafe(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const targetMonthIndex = m - 1 + months;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDay = new Date(targetYear, normalizedMonth + 1, 0).getDate();
  return toISO(new Date(targetYear, normalizedMonth, Math.min(d, lastDay)));
}

function addYearsSafe(iso: string, years: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const targetYear = y + years;
  const lastDay = new Date(targetYear, m, 0).getDate();
  return toISO(new Date(targetYear, m - 1, Math.min(d, lastDay)));
}

function formatShortUK(iso: string): string {
  if (!PATTERNS.DATE.test(iso)) return iso;
  return parseISO(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function formatShortUKWithYear(iso: string): string {
  if (!PATTERNS.DATE.test(iso)) return iso;
  const d = parseISO(iso);
  const currentYear = new Date().getFullYear();
  if (d.getFullYear() === currentYear) {
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.trunc(n);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

export function sortAndDedupeWeekdays(codes: readonly unknown[]): WeekdayCode[] {
  const seen = new Set<WeekdayCode>();
  for (const raw of codes) {
    if (typeof raw === 'string' && VALID_WEEKDAYS.has(raw as WeekdayCode)) {
      seen.add(raw as WeekdayCode);
    }
  }
  return Array.from(seen).sort((a, b) => (WEEKDAY_ORDER.get(a) ?? 0) - (WEEKDAY_ORDER.get(b) ?? 0));
}

export function isoToWeekdayCode(iso: string): WeekdayCode {
  if (!PATTERNS.DATE.test(iso)) return 'MO';
  const jsDay = parseISO(iso).getDay(); // 0=Sun..6=Sat
  const monIndex = (jsDay + 6) % 7;
  return WEEKDAY_ITEMS[monIndex].code;
}

export function coerceRecurrenceRule(raw: unknown): RecurrenceRule {
  if (typeof raw === 'string' && VALID_RULES.has(raw as RecurrenceRule)) {
    return raw as RecurrenceRule;
  }
  return 'none';
}

export function parseRecurrenceConfigFromFirestore(raw: unknown): RecurrenceConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const map = raw as Record<string, unknown>;
  const unit: RecurrenceUnit =
    typeof map.unit === 'string' && VALID_UNITS.has(map.unit as RecurrenceUnit)
      ? (map.unit as RecurrenceUnit)
      : 'week';
  const interval = clampInt(
    map.interval,
    LIMITS.RECURRENCE_INTERVAL_MIN,
    LIMITS.RECURRENCE_INTERVAL_MAX,
    1
  );
  const weekdays =
    unit === 'week' && Array.isArray(map.weekdays) ? sortAndDedupeWeekdays(map.weekdays) : [];
  const rawEndType: RecurrenceEndType =
    typeof map.endType === 'string' && VALID_END_TYPES.has(map.endType as RecurrenceEndType)
      ? (map.endType as RecurrenceEndType)
      : 'never';
  const rawEndDate = typeof map.endDate === 'string' ? map.endDate.trim() : '';

  let endType: RecurrenceEndType = rawEndType;
  let endDate = '';
  let endCount = 0;

  if (endType === 'date') {
    if (PATTERNS.DATE.test(rawEndDate)) {
      endDate = rawEndDate;
    } else {
      endType = 'never';
    }
  } else if (endType === 'count') {
    endCount = clampInt(
      map.endCount,
      LIMITS.RECURRENCE_COUNT_MIN,
      LIMITS.RECURRENCE_COUNT_MAX,
      6
    );
  }

  return { interval, unit, weekdays, endType, endDate, endCount };
}

export function presetToBaseSpec(
  rule: RecurrenceRule
): { interval: number; unit: RecurrenceUnit } {
  switch (rule) {
    case 'daily':
      return { interval: 1, unit: 'day' };
    case 'weekly':
      return { interval: 1, unit: 'week' };
    case 'fortnightly':
      return { interval: 2, unit: 'week' };
    case 'monthly':
      return { interval: 1, unit: 'month' };
    case 'yearly':
      return { interval: 1, unit: 'year' };
    default:
      return { interval: 1, unit: 'week' };
  }
}

export function buildDefaultRecurrenceConfig(
  rule: RecurrenceRule,
  anchorISO?: string
): RecurrenceConfig {
  const base = presetToBaseSpec(rule);
  const defaultWeekdays: WeekdayCode[] =
    rule === 'custom' && anchorISO && PATTERNS.DATE.test(anchorISO)
      ? [isoToWeekdayCode(anchorISO)]
      : [];
  return {
    interval: base.interval,
    unit: base.unit,
    weekdays: defaultWeekdays,
    endType: 'never',
    endDate: '',
    endCount: 0,
  };
}

export function suggestDefaultEndDate(anchorISO?: string, unit: RecurrenceUnit = 'week'): string {
  const base = anchorISO && PATTERNS.DATE.test(anchorISO) ? anchorISO : toISO(new Date());
  if (unit === 'day') return addDays(base, 30);
  if (unit === 'week') return addMonthsSafe(base, 3);
  if (unit === 'month') return addYearsSafe(base, 1);
  return addYearsSafe(base, 3);
}

/**
 * Normalises a recurrence config to strictly satisfy Firestore rules.
 * Returns null for `rule === 'none'`, and also returns null for simple preset rules
 * with `endType === 'never'` so documents stay compact and backward-compatible.
 */
export function normalizeRecurrenceConfig(
  rule: RecurrenceRule,
  cfg: RecurrenceConfig | null | undefined,
  anchorISO?: string
): RecurrenceConfig | null {
  if (rule === 'none') return null;

  const rawEndType: RecurrenceEndType =
    cfg && VALID_END_TYPES.has(cfg.endType) ? cfg.endType : 'never';
  const cleanEndDate = cfg && typeof cfg.endDate === 'string' ? cfg.endDate.trim() : '';

  let endType: RecurrenceEndType = rawEndType;
  let endDate = '';
  let endCount = 0;

  if (endType === 'date') {
    if (PATTERNS.DATE.test(cleanEndDate)) {
      endDate = cleanEndDate;
    } else {
      endType = 'never';
    }
  } else if (endType === 'count') {
    endCount = clampInt(
      cfg?.endCount,
      LIMITS.RECURRENCE_COUNT_MIN,
      LIMITS.RECURRENCE_COUNT_MAX,
      6
    );
  }

  if (rule !== 'custom') {
    if (endType === 'never') return null;
    const base = presetToBaseSpec(rule);
    return {
      interval: base.interval,
      unit: base.unit,
      weekdays: [],
      endType,
      endDate,
      endCount,
    };
  }

  const baseFallback = buildDefaultRecurrenceConfig('custom', anchorISO);
  const unit: RecurrenceUnit =
    cfg && VALID_UNITS.has(cfg.unit) ? cfg.unit : baseFallback.unit;
  const interval = clampInt(
    cfg?.interval,
    LIMITS.RECURRENCE_INTERVAL_MIN,
    LIMITS.RECURRENCE_INTERVAL_MAX,
    baseFallback.interval
  );
  const weekdays =
    unit === 'week' && Array.isArray(cfg?.weekdays)
      ? sortAndDedupeWeekdays(cfg.weekdays)
      : [];

  return {
    interval,
    unit,
    weekdays,
    endType,
    endDate,
    endCount,
  };
}

export function sanitizeRecurrenceForFirestore(
  rule: RecurrenceRule | undefined,
  cfg: RecurrenceConfig | null | undefined,
  anchorISO?: string
): { recurrence: RecurrenceRule; recurrenceConfig: RecurrenceConfig | null } {
  const cleanRule = coerceRecurrenceRule(rule);
  if (cleanRule === 'none') {
    return { recurrence: 'none', recurrenceConfig: null };
  }
  return {
    recurrence: cleanRule,
    recurrenceConfig: normalizeRecurrenceConfig(cleanRule, cfg, anchorISO),
  };
}

export function resolveEffectiveRecurrence(
  rule: RecurrenceRule | undefined,
  cfg: RecurrenceConfig | null | undefined,
  anchorISO?: string
): RecurrenceConfig | null {
  const cleanRule = coerceRecurrenceRule(rule);
  if (cleanRule === 'none') return null;
  const normalized = normalizeRecurrenceConfig(cleanRule, cfg, anchorISO);
  if (normalized) return normalized;
  const base = presetToBaseSpec(cleanRule);
  return {
    interval: base.interval,
    unit: base.unit,
    weekdays: [],
    endType: 'never',
    endDate: '',
    endCount: 0,
  };
}

/**
 * Expands a single FamilyEvent into all occurrences overlapping [windowStartISO, windowEndISO].
 */
export function expandSingleEventOccurrences(
  event: FamilyEvent,
  windowStartISO: string,
  windowEndISO: string
): ExpandedEventOccurrence[] {
  if (!PATTERNS.DATE.test(event.startDate)) return [];
  const cleanEnd = PATTERNS.DATE.test(event.endDate) && event.endDate >= event.startDate
    ? event.endDate
    : event.startDate;
  const durationDays = Math.max(0, diffDays(event.startDate, cleanEnd));

  const effectiveRule: RecurrenceRule =
    isBirthdayCategory(event.category) && event.recurrence === 'none'
      ? 'yearly'
      : coerceRecurrenceRule(event.recurrence);

  if (effectiveRule === 'none') {
    if (cleanEnd >= windowStartISO && event.startDate <= windowEndISO) {
      return [
        {
          occurrenceKey: `${event.id}_${event.startDate}`,
          event,
          startDate: event.startDate,
          endDate: cleanEnd,
          turningAge: null,
        },
      ];
    }
    return [];
  }

  const spec = resolveEffectiveRecurrence(
    effectiveRule,
    isBirthdayCategory(event.category) ? null : event.recurrenceConfig,
    event.startDate
  );
  if (!spec) return [];

  const hardEndISO =
    spec.endType === 'date' && spec.endDate
      ? spec.endDate < windowEndISO
        ? spec.endDate
        : windowEndISO
      : windowEndISO;

  if (spec.endType === 'date' && spec.endDate && spec.endDate < event.startDate) {
    return [];
  }

  const maxCount = spec.endType === 'count' ? spec.endCount : Number.POSITIVE_INFINITY;
  const out: ExpandedEventOccurrence[] = [];

  if (spec.unit === 'day') {
    const step = spec.interval;
    const gap = diffDays(event.startDate, windowStartISO) - durationDays;
    let k = gap > 0 ? Math.floor(gap / step) : 0;
    let safety = 0;
    while (k < maxCount && safety < 500) {
      safety++;
      const cursor = addDays(event.startDate, k * step);
      if (cursor > hardEndISO) break;
      const occEnd = addDays(cursor, durationDays);
      if (occEnd >= windowStartISO && cursor >= event.startDate) {
        out.push({
          occurrenceKey: `${event.id}_${cursor}`,
          event,
          startDate: cursor,
          endDate: occEnd,
          turningAge: null,
        });
      }
      k++;
    }
    return out;
  }

  if (spec.unit === 'week') {
    const anchorCode = isoToWeekdayCode(event.startDate);
    const activeCodes = spec.weekdays.length > 0 ? spec.weekdays : [anchorCode];

    // Fast path: single weekday matching startDate
    if (activeCodes.length === 1 && activeCodes[0] === anchorCode) {
      const step = spec.interval * 7;
      const gap = diffDays(event.startDate, windowStartISO) - durationDays;
      let k = gap > 0 ? Math.floor(gap / step) : 0;
      let safety = 0;
      while (k < maxCount && safety < 400) {
        safety++;
        const cursor = addDays(event.startDate, k * step);
        if (cursor > hardEndISO) break;
        const occEnd = addDays(cursor, durationDays);
        if (occEnd >= windowStartISO && cursor >= event.startDate) {
          out.push({
            occurrenceKey: `${event.id}_${cursor}`,
            event,
            startDate: cursor,
            endDate: occEnd,
            turningAge: null,
          });
        }
        k++;
      }
      return out;
    }

    // Multi-weekday (or shifted weekday) weekly cadence anchored to Monday of startDate's week
    const anchorDateObj = parseISO(event.startDate);
    const anchorMonOffset = (anchorDateObj.getDay() + 6) % 7;
    const anchorMonday = addDays(event.startDate, -anchorMonOffset);
    const dayOffsets = activeCodes.map((c) => WEEKDAY_ORDER.get(c) ?? 0);

    if (spec.endType === 'count') {
      let emittedCount = 0;
      let w = 0;
      let safety = 0;
      while (emittedCount < maxCount && safety < 2500) {
        safety++;
        const weekMon = addDays(anchorMonday, w * 7);
        if (weekMon > hardEndISO) break;
        for (const off of dayOffsets) {
          const cursor = addDays(weekMon, off);
          if (cursor < event.startDate) continue;
          if (cursor > hardEndISO) return out;
          emittedCount++;
          const occEnd = addDays(cursor, durationDays);
          if (occEnd >= windowStartISO) {
            out.push({
              occurrenceKey: `${event.id}_${cursor}`,
              event,
              startDate: cursor,
              endDate: occEnd,
              turningAge: null,
            });
          }
          if (emittedCount >= maxCount) return out;
        }
        w += spec.interval;
      }
      return out;
    }

    const earliestRelevantMonday = addDays(windowStartISO, -durationDays - 6);
    const daysFromAnchor = diffDays(anchorMonday, earliestRelevantMonday);
    const stepDays = spec.interval * 7;
    let w = daysFromAnchor > 0 ? Math.floor(daysFromAnchor / stepDays) * spec.interval : 0;
    let safety = 0;
    while (safety < 400) {
      safety++;
      const weekMon = addDays(anchorMonday, w * 7);
      if (weekMon > hardEndISO) break;
      for (const off of dayOffsets) {
        const cursor = addDays(weekMon, off);
        if (cursor < event.startDate || cursor > hardEndISO) continue;
        const occEnd = addDays(cursor, durationDays);
        if (occEnd >= windowStartISO) {
          out.push({
            occurrenceKey: `${event.id}_${cursor}`,
            event,
            startDate: cursor,
            endDate: occEnd,
            turningAge: null,
          });
        }
      }
      w += spec.interval;
    }
    return out;
  }

  if (spec.unit === 'month') {
    const s = parseISO(event.startDate);
    const ws = parseISO(windowStartISO);
    const approxMonths = (ws.getFullYear() - s.getFullYear()) * 12 + (ws.getMonth() - s.getMonth()) - 1;
    let k = approxMonths > 0 ? Math.floor(approxMonths / spec.interval) : 0;
    let safety = 0;
    while (k < maxCount && safety < 200) {
      safety++;
      const cursor = addMonthsSafe(event.startDate, k * spec.interval);
      if (cursor > hardEndISO) break;
      const occEnd = addDays(cursor, durationDays);
      if (occEnd >= windowStartISO && cursor >= event.startDate) {
        out.push({
          occurrenceKey: `${event.id}_${cursor}`,
          event,
          startDate: cursor,
          endDate: occEnd,
          turningAge: null,
        });
      }
      k++;
    }
    return out;
  }

  // Yearly
  const startYear = Number(event.startDate.slice(0, 4));
  const winStartYear = Number(windowStartISO.slice(0, 4)) - 1;
  const winEndYear = Number(hardEndISO.slice(0, 4));
  const monthPart = Number(event.startDate.slice(5, 7));
  const dayPart = Number(event.startDate.slice(8, 10));

  if (isBirthdayCategory(event.category) && spec.interval === 1 && spec.endType === 'never') {
    for (let y = winStartYear; y <= winEndYear; y++) {
      const lastDay = new Date(y, monthPart, 0).getDate();
      const cursor = toISO(new Date(y, monthPart - 1, Math.min(dayPart, lastDay)));
      const occEnd = addDays(cursor, durationDays);
      if (occEnd >= windowStartISO && cursor <= hardEndISO) {
        const turningAge =
          event.birthYear && event.birthYear >= 1900 && y >= event.birthYear
            ? y - event.birthYear
            : null;
        out.push({
          occurrenceKey: `${event.id}_${cursor}`,
          event,
          startDate: cursor,
          endDate: occEnd,
          turningAge,
        });
      }
    }
    return out;
  }

  const yearGap = winStartYear - startYear;
  let k = yearGap > 0 ? Math.floor(yearGap / spec.interval) : 0;
  let safety = 0;
  while (k < maxCount && safety < 150) {
    safety++;
    const y = startYear + k * spec.interval;
    if (y > winEndYear) break;
    const lastDay = new Date(y, monthPart, 0).getDate();
    const cursor = toISO(new Date(y, monthPart - 1, Math.min(dayPart, lastDay)));
    if (cursor > hardEndISO) break;
    const occEnd = addDays(cursor, durationDays);
    if (occEnd >= windowStartISO && cursor >= event.startDate) {
      const turningAge =
        event.birthYear && event.birthYear >= 1900 && y >= event.birthYear
          ? y - event.birthYear
          : null;
      out.push({
        occurrenceKey: `${event.id}_${cursor}`,
        event,
        startDate: cursor,
        endDate: occEnd,
        turningAge,
      });
    }
    k++;
  }
  return out;
}

export interface NextReminderStep {
  nextDueDate: string;
  finished: boolean;
  nextCompletedCount: number;
  message: string;
}

/**
 * Steps a single recurring occurrence strictly forward from `anchor` according to `rule`/`config`.
 * Returns `null` when `rule` is `'none'`.
 */
export function stepRecurrenceDate(
  anchor: string,
  rule?: RecurrenceRule,
  config?: RecurrenceConfig | null
): string | null {
  const coerced = coerceRecurrenceRule(rule);
  const spec = resolveEffectiveRecurrence(coerced, config, anchor);
  if (!spec) return null;

  if (spec.unit === 'day') {
    return addDays(anchor, spec.interval);
  }
  if (spec.unit === 'week') {
    const anchorDateObj = parseISO(anchor);
    const anchorMonOffset = (anchorDateObj.getDay() + 6) % 7;
    const anchorMonday = addDays(anchor, -anchorMonOffset);
    const anchorCode = WEEKDAY_ITEMS[anchorMonOffset].code;
    const activeCodes = spec.weekdays.length > 0 ? spec.weekdays : [anchorCode];
    const laterInSameWeek = activeCodes
      .map((c) => WEEKDAY_ORDER.get(c) ?? 0)
      .find((off) => off > anchorMonOffset);

    if (laterInSameWeek !== undefined) {
      return addDays(anchorMonday, laterInSameWeek);
    }
    const nextWeekMonday = addDays(anchorMonday, spec.interval * 7);
    const firstOffset = WEEKDAY_ORDER.get(activeCodes[0]) ?? anchorMonOffset;
    return addDays(nextWeekMonday, firstOffset);
  }
  if (spec.unit === 'month') {
    return addMonthsSafe(anchor, spec.interval);
  }
  return addYearsSafe(anchor, spec.interval);
}

/**
 * Advances a recurring reminder strictly past its current due date (or today if blank)
 * and evaluates `endType: 'count'` / `endType: 'date'` stop rules cleanly.
 */
export function computeNextReminderStep(
  reminder: ReminderNote,
  todayISO: string
): NextReminderStep {
  const rule = coerceRecurrenceRule(reminder.recurrence);
  const completedSoFar = clampInt(
    reminder.recurrenceCompleted ?? 0,
    0,
    LIMITS.RECURRENCE_COMPLETED_MAX,
    0
  );
  const anchor =
    reminder.dueDate && PATTERNS.DATE.test(reminder.dueDate) ? reminder.dueDate : todayISO;
  const spec = resolveEffectiveRecurrence(rule, reminder.recurrenceConfig, anchor);

  if (!spec) {
    return {
      nextDueDate: reminder.dueDate,
      finished: true,
      nextCompletedCount: completedSoFar,
      message: 'Reminder completed',
    };
  }

  const nextCompletedCount = Math.min(LIMITS.RECURRENCE_COMPLETED_MAX, completedSoFar + 1);

  if (spec.endType === 'count' && nextCompletedCount >= spec.endCount) {
    return {
      nextDueDate: anchor,
      finished: true,
      nextCompletedCount,
      message: `All done — finished ${spec.endCount} of ${spec.endCount} repeats`,
    };
  }

  const nextISO = stepRecurrenceDate(anchor, rule, reminder.recurrenceConfig) ?? anchor;

  if (spec.endType === 'date' && spec.endDate && nextISO > spec.endDate) {
    return {
      nextDueDate: anchor,
      finished: true,
      nextCompletedCount,
      message: `All done — repeat ended ${formatShortUKWithYear(spec.endDate)}`,
    };
  }

  const countSuffix =
    spec.endType === 'count' ? ` (${nextCompletedCount}/${spec.endCount})` : '';

  return {
    nextDueDate: nextISO,
    finished: false,
    nextCompletedCount,
    message: `Done — next due ${formatShortUK(nextISO)}${countSuffix}`,
  };
}

function formatWeekdayList(codes: WeekdayCode[]): string {
  if (codes.length === 0) return '';
  if (
    codes.length === 5 &&
    codes.includes('MO') &&
    codes.includes('TU') &&
    codes.includes('WE') &&
    codes.includes('TH') &&
    codes.includes('FR')
  ) {
    return 'weekdays';
  }
  if (codes.length === 2 && codes.includes('SA') && codes.includes('SU')) {
    return 'weekends';
  }
  const names = codes.map((c) => WEEKDAY_SHORT.get(c) || c);
  if (names.length === 1) return `on ${names[0]}`;
  if (names.length === 2) return `on ${names[0]} & ${names[1]}`;
  return `on ${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

/**
 * Formats a concise UK plain-English recurrence summary for inline metadata.
 * Returns empty string when rule is 'none' or absent.
 */
export function formatRecurrenceSummary(
  rule?: RecurrenceRule,
  cfg?: RecurrenceConfig | null,
  completedCount?: number
): string {
  const spec = resolveEffectiveRecurrence(rule, cfg);
  if (!spec) return '';

  let base = '';
  if (spec.unit === 'day') {
    base = spec.interval === 1 ? 'Every day' : `Every ${spec.interval} days`;
  } else if (spec.unit === 'week') {
    if (spec.weekdays.length === 7 && spec.interval === 1) {
      base = 'Every day';
    } else {
      const freq = spec.interval === 1 ? 'Every week' : `Every ${spec.interval} weeks`;
      const dayText = formatWeekdayList(spec.weekdays);
      if (dayText === 'weekdays' && spec.interval === 1) {
        base = 'Every weekday';
      } else if (dayText === 'weekends' && spec.interval === 1) {
        base = 'Every weekend';
      } else if (dayText) {
        base = `${freq} ${dayText}`;
      } else {
        base = freq;
      }
    }
  } else if (spec.unit === 'month') {
    base = spec.interval === 1 ? 'Every month' : `Every ${spec.interval} months`;
  } else {
    base = spec.interval === 1 ? 'Every year' : `Every ${spec.interval} years`;
  }

  if (spec.endType === 'date' && spec.endDate) {
    return `${base} · ends ${formatShortUKWithYear(spec.endDate)}`;
  }

  if (spec.endType === 'count' && spec.endCount > 0) {
    if (typeof completedCount === 'number' && completedCount > 0) {
      const done = Math.min(completedCount, spec.endCount);
      return `${base} · ${done} of ${spec.endCount} done`;
    }
    return `${base} · ${spec.endCount} ${spec.endCount === 1 ? 'time' : 'times'}`;
  }

  return base;
}

/**
 * Emits an RFC 5545 RRULE line for iCalendar (.ics) exports.
 */
export function buildICSRRule(
  rule: RecurrenceRule,
  cfg?: RecurrenceConfig | null
): string | null {
  const spec = resolveEffectiveRecurrence(rule, cfg);
  if (!spec) return null;

  const freqMap: Record<RecurrenceUnit, string> = {
    day: 'DAILY',
    week: 'WEEKLY',
    month: 'MONTHLY',
    year: 'YEARLY',
  };

  const parts: string[] = [`FREQ=${freqMap[spec.unit]}`];
  if (spec.interval > 1) {
    parts.push(`INTERVAL=${spec.interval}`);
  }
  if (spec.unit === 'week' && spec.weekdays.length > 0) {
    parts.push(`BYDAY=${spec.weekdays.join(',')}`);
  }
  if (spec.endType === 'date' && spec.endDate && PATTERNS.DATE.test(spec.endDate)) {
    parts.push(`UNTIL=${spec.endDate.replace(/-/g, '')}T235959Z`);
  } else if (spec.endType === 'count' && spec.endCount >= 1) {
    parts.push(`COUNT=${spec.endCount}`);
  }

  return `RRULE:${parts.join(';')}`;
}
