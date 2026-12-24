import type { BankHolidayRegion, FamilyEvent } from '../types';
import { addDaysISO, diffDaysISO, formatShortDate, parseISODate, toISODate } from './dateUtils';

export const UK_OCCASION_EVENT_ID_PREFIX = 'uk_occ_';
export const UK_OCCASION_SOURCE_TAG_PREFIX = 'uk-occasion:';

export function buildUKOccasionEventId(year: number, slug: string): string {
  const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, '-');
  return `${UK_OCCASION_EVENT_ID_PREFIX}${year}_${safeSlug}`.slice(0, 128);
}

export function encodeUKOccasionSourceTag(slug: string): string {
  return `${UK_OCCASION_SOURCE_TAG_PREFIX}${slug}`.slice(0, 120);
}

export function isUKOccasionEvent(
  event: Pick<FamilyEvent, 'id' | 'sourceTag'> | null | undefined
): boolean {
  if (!event) return false;
  if (typeof event.sourceTag === 'string' && event.sourceTag.startsWith(UK_OCCASION_SOURCE_TAG_PREFIX)) {
    return true;
  }
  return typeof event.id === 'string' && event.id.startsWith(UK_OCCASION_EVENT_ID_PREFIX);
}

export type UKOccasionIconKey =
  | 'heart'
  | 'pancakes'
  | 'daffodil'
  | 'mothering'
  | 'egg'
  | 'father'
  | 'ghost'
  | 'flame'
  | 'remembrance'
  | 'tree'
  | 'sparkles'
  | 'clock-forward'
  | 'clock-back';

export interface UKOccasion {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  dateISO: string;
  categoryLabel: string;
  description: string;
  icon: UKOccasionIconKey;
  iconColorClass: string;
  badgeBgClass: string;
}

export interface UpcomingUKOccasion extends UKOccasion {
  daysAway: number;
  formattedDate: string;
  countdown: string;
}

/**
 * Returns true when the configured household region includes Wales
 * (e.g. 'england-and-wales', 'England & Wales', or 'Wales').
 */
export function regionIncludesWales(region?: BankHolidayRegion | string | null): boolean {
  if (!region) return true; // Default household region is 'england-and-wales'
  const normalized = region.trim().toLowerCase();
  if (!normalized) return true;
  return normalized === 'england-and-wales' || normalized.includes('wales');
}

/**
 * Anonymous Gregorian algorithm for Western (Gregorian) Easter Sunday.
 */
export function computeEasterSundayISO(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3 = Mar, 4 = Apr
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return toISODate(new Date(year, month - 1, day));
}

function getNthWeekdayOfMonthISO(
  year: number,
  monthIndex: number,
  weekday: number, // 0 = Sun .. 6 = Sat
  nth: number
): string {
  const firstDay = new Date(year, monthIndex, 1).getDay();
  const offset = (weekday - firstDay + 7) % 7;
  const dayOfMonth = 1 + offset + (nth - 1) * 7;
  return toISODate(new Date(year, monthIndex, dayOfMonth));
}

function getLastWeekdayOfMonthISO(
  year: number,
  monthIndex: number,
  weekday: number // 0 = Sun .. 6 = Sat
): string {
  const lastDay = new Date(year, monthIndex + 1, 0);
  const offset = (lastDay.getDay() - weekday + 7) % 7;
  return toISODate(new Date(year, monthIndex, lastDay.getDate() - offset));
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function makeFixedISO(year: number, month1To12: number, day: number): string {
  return `${year}-${pad2(month1To12)}-${pad2(day)}`;
}

const yearCache = new Map<string, UKOccasion[]>();

export function getUKOccasionsForYear(
  year: number,
  region?: BankHolidayRegion | string | null
): UKOccasion[] {
  const includeWales = regionIncludesWales(region);
  const cacheKey = `${year}:${includeWales ? 'wales' : 'nowales'}`;
  const cached = yearCache.get(cacheKey);
  if (cached) return cached;

  const easterISO = computeEasterSundayISO(year);
  const pancakeDayISO = addDaysISO(easterISO, -47);
  const motheringSundayISO = addDaysISO(easterISO, -21);
  const fathersDayISO = getNthWeekdayOfMonthISO(year, 5, 0, 3); // 3rd Sunday in June
  const remembranceSundayISO = getNthWeekdayOfMonthISO(year, 10, 0, 2); // 2nd Sunday in Nov
  const clocksForwardISO = getLastWeekdayOfMonthISO(year, 2, 0); // Last Sunday in March
  const clocksForwardEveISO = addDaysISO(clocksForwardISO, -1);
  const clocksBackISO = getLastWeekdayOfMonthISO(year, 9, 0); // Last Sunday in October
  const clocksBackEveISO = addDaysISO(clocksBackISO, -1);

  const occasions: UKOccasion[] = [
    {
      id: `${year}-valentines-day`,
      slug: 'valentines-day',
      name: "Valentine's Day",
      shortName: "Valentine's",
      dateISO: makeFixedISO(year, 2, 14),
      categoryLabel: 'UK occasion',
      description: 'Annual celebration on 14 February.',
      icon: 'heart',
      iconColorClass: 'text-rose-600 dark:text-rose-400',
      badgeBgClass: 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300',
    },
    {
      id: `${year}-pancake-day`,
      slug: 'pancake-day',
      name: 'Pancake Day (Shrove Tuesday)',
      shortName: 'Pancake Day',
      dateISO: pancakeDayISO,
      categoryLabel: 'UK occasion',
      description: 'Shrove Tuesday · 47 days before Easter Sunday.',
      icon: 'pancakes',
      iconColorClass: 'text-amber-600 dark:text-amber-400',
      badgeBgClass: 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
    },
    ...(includeWales
      ? [
          {
            id: `${year}-st-davids-day`,
            slug: 'st-davids-day',
            name: "St David's Day",
            shortName: "St David's Day",
            dateISO: makeFixedISO(year, 3, 1),
            categoryLabel: 'Welsh occasion',
            description: 'Feast day of Saint David, patron saint of Wales.',
            icon: 'daffodil' as const,
            iconColorClass: 'text-yellow-600 dark:text-yellow-400',
            badgeBgClass: 'bg-yellow-100 dark:bg-yellow-950/60 text-yellow-800 dark:text-yellow-300',
          },
        ]
      : []),
    {
      id: `${year}-mothering-sunday`,
      slug: 'mothering-sunday',
      name: 'Mothering Sunday',
      shortName: 'Mothering Sunday',
      dateISO: motheringSundayISO,
      categoryLabel: 'UK occasion',
      description: 'Fourth Sunday of Lent · three weeks before Easter.',
      icon: 'mothering',
      iconColorClass: 'text-pink-600 dark:text-pink-400',
      badgeBgClass: 'bg-pink-100 dark:bg-pink-950/60 text-pink-700 dark:text-pink-300',
    },
    {
      id: `${year}-easter-sunday`,
      slug: 'easter-sunday',
      name: 'Easter Sunday',
      shortName: 'Easter Sunday',
      dateISO: easterISO,
      categoryLabel: 'UK occasion',
      description: 'Easter weekend celebration.',
      icon: 'egg',
      iconColorClass: 'text-violet-600 dark:text-violet-400',
      badgeBgClass: 'bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300',
    },
    {
      id: `${year}-fathers-day`,
      slug: 'fathers-day',
      name: "Father's Day",
      shortName: "Father's Day",
      dateISO: fathersDayISO,
      categoryLabel: 'UK occasion',
      description: 'Third Sunday in June.',
      icon: 'father',
      iconColorClass: 'text-sky-600 dark:text-sky-400',
      badgeBgClass: 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300',
    },
    {
      id: `${year}-halloween`,
      slug: 'halloween',
      name: 'Halloween',
      shortName: 'Halloween',
      dateISO: makeFixedISO(year, 10, 31),
      categoryLabel: 'UK occasion',
      description: 'Evening of 31 October.',
      icon: 'ghost',
      iconColorClass: 'text-orange-600 dark:text-orange-400',
      badgeBgClass: 'bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300',
    },
    {
      id: `${year}-bonfire-night`,
      slug: 'bonfire-night',
      name: 'Bonfire Night',
      shortName: 'Bonfire Night',
      dateISO: makeFixedISO(year, 11, 5),
      categoryLabel: 'UK occasion',
      description: 'Guy Fawkes Night on 5 November.',
      icon: 'flame',
      iconColorClass: 'text-orange-600 dark:text-amber-400',
      badgeBgClass: 'bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-amber-300',
    },
    {
      id: `${year}-remembrance-sunday`,
      slug: 'remembrance-sunday',
      name: 'Remembrance Sunday',
      shortName: 'Remembrance',
      dateISO: remembranceSundayISO,
      categoryLabel: 'UK occasion',
      description: 'Second Sunday in November · Two-minute silence at 11:00.',
      icon: 'remembrance',
      iconColorClass: 'text-red-600 dark:text-red-400',
      badgeBgClass: 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300',
    },
    {
      id: `${year}-christmas-eve`,
      slug: 'christmas-eve',
      name: 'Christmas Eve',
      shortName: 'Christmas Eve',
      dateISO: makeFixedISO(year, 12, 24),
      categoryLabel: 'UK occasion',
      description: '24 December · Evening before Christmas Day.',
      icon: 'tree',
      iconColorClass: 'text-emerald-700 dark:text-emerald-400',
      badgeBgClass: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
    },
    {
      id: `${year}-new-years-eve`,
      slug: 'new-years-eve',
      name: "New Year's Eve",
      shortName: "New Year's Eve",
      dateISO: makeFixedISO(year, 12, 31),
      categoryLabel: 'UK occasion',
      description: '31 December · Final evening of the year.',
      icon: 'sparkles',
      iconColorClass: 'text-indigo-600 dark:text-gold-400',
      badgeBgClass: 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-gold-300',
    },
    {
      id: `${year}-clocks-forward-eve`,
      slug: 'clocks-forward-eve',
      name: 'Clocks go forward tonight (BST)',
      shortName: 'Clocks forward tonight',
      dateISO: clocksForwardEveISO,
      categoryLabel: 'UK occasion',
      description: 'Heads-up · Clocks go forward 1 hour tonight at 01:00 GMT (lose 1 hour).',
      icon: 'clock-forward',
      iconColorClass: 'text-amber-600 dark:text-amber-400',
      badgeBgClass: 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
    },
    {
      id: `${year}-clocks-forward`,
      slug: 'clocks-forward',
      name: 'Clocks go forward (BST)',
      shortName: 'Clocks forward',
      dateISO: clocksForwardISO,
      categoryLabel: 'UK occasion',
      description: 'British Summer Time starts · Clocks go forward 1 hour at 01:00 GMT.',
      icon: 'clock-forward',
      iconColorClass: 'text-amber-600 dark:text-amber-400',
      badgeBgClass: 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
    },
    {
      id: `${year}-clocks-back-eve`,
      slug: 'clocks-back-eve',
      name: 'Clocks go back tonight (GMT)',
      shortName: 'Clocks back tonight',
      dateISO: clocksBackEveISO,
      categoryLabel: 'UK occasion',
      description: 'Heads-up · Clocks go back 1 hour tonight at 02:00 BST (extra hour).',
      icon: 'clock-back',
      iconColorClass: 'text-sky-600 dark:text-sky-400',
      badgeBgClass: 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300',
    },
    {
      id: `${year}-clocks-back`,
      slug: 'clocks-back',
      name: 'Clocks go back (GMT)',
      shortName: 'Clocks back',
      dateISO: clocksBackISO,
      categoryLabel: 'UK occasion',
      description: 'British Summer Time ends · Clocks go back 1 hour at 02:00 BST.',
      icon: 'clock-back',
      iconColorClass: 'text-sky-600 dark:text-sky-400',
      badgeBgClass: 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300',
    },
  ];

  occasions.sort((a, b) => a.dateISO.localeCompare(b.dateISO) || a.name.localeCompare(b.name));
  yearCache.set(cacheKey, occasions);
  return occasions;
}

export function getUKOccasionsForDate(
  dateISO: string,
  region?: BankHolidayRegion | string | null
): UKOccasion[] {
  if (!dateISO || dateISO.length < 10) return [];
  const year = Number(dateISO.slice(0, 4));
  if (!Number.isFinite(year) || year < 1900 || year > 2200) return [];
  return getUKOccasionsForYear(year, region).filter((occ) => occ.dateISO === dateISO);
}

export function getUKOccasionsForMonth(
  year: number,
  monthIndex: number,
  region?: BankHolidayRegion | string | null
): UKOccasion[] {
  const monthPrefix = `${year}-${pad2(monthIndex + 1)}-`;
  return getUKOccasionsForYear(year, region).filter((occ) => occ.dateISO.startsWith(monthPrefix));
}

export function getUKOccasionsInRange(
  startISO: string,
  endISO: string,
  region?: BankHolidayRegion | string | null
): UKOccasion[] {
  if (!startISO || !endISO || endISO < startISO) return [];
  const startYear = parseISODate(startISO).getFullYear();
  const endYear = parseISODate(endISO).getFullYear();
  const results: UKOccasion[] = [];
  for (let year = startYear; year <= endYear; year++) {
    for (const occ of getUKOccasionsForYear(year, region)) {
      if (occ.dateISO >= startISO && occ.dateISO <= endISO) {
        results.push(occ);
      }
    }
  }
  return results.sort((a, b) => a.dateISO.localeCompare(b.dateISO) || a.name.localeCompare(b.name));
}

export function formatOccasionCountdown(daysAway: number): string {
  if (daysAway <= 0) return 'Today';
  if (daysAway === 1) return 'Tomorrow';
  return `in ${daysAway} days`;
}

export function getUpcomingUKOccasions(
  todayISO: string,
  region?: BankHolidayRegion | string | null,
  daysAhead = 14
): UpcomingUKOccasion[] {
  const safeDays = Math.max(0, Math.floor(daysAhead));
  const endISO = addDaysISO(todayISO, safeDays);
  return getUKOccasionsInRange(todayISO, endISO, region).map((occ) => {
    const daysAway = Math.max(0, diffDaysISO(todayISO, occ.dateISO));
    return {
      ...occ,
      daysAway,
      formattedDate: formatShortDate(occ.dateISO),
      countdown: formatOccasionCountdown(daysAway),
    };
  });
}
