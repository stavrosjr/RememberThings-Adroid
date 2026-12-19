import {
  DISPLAY_PRESET_STORAGE_KEY,
  type DisplayPreset,
  type EventCategory,
  type ExpandedEventOccurrence,
  type ReminderTopic,
} from '../../types';
import { isWeekendISO } from '../../utils/dateUtils';

export type KitchenSection =
  | 'today'
  | 'month'
  | 'school'
  | 'work'
  | 'hospital'
  | 'birthdays'
  | 'reminders';

export type TextScale = 'normal' | 'large';

export interface DisplayFocusRequest {
  dateISO?: string;
  memberId?: string;
  childId?: string;
  lessonId?: string;
  eventId?: string;
  nonce: number;
}

export const DISPLAY_SCALE_STORAGE_KEY = 'rememberthings_display_scale';
export const DISPLAY_AUTONIGHT_STORAGE_KEY = 'rememberthings_display_autonight';
export const DISPLAY_WAKELOCK_STORAGE_KEY = 'rememberthings_display_wakelock';
export const DISPLAY_LESSONS_OPEN_STORAGE_KEY = 'rt_display_lessons_open';

export const HOLIDAY_CATS = new Set<EventCategory>(['school_holiday', 'inset', 'bank_holiday']);
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function filterHolidayForWeekend(occ: ExpandedEventOccurrence, dayISO: string): boolean {
  return !(
    occ.event.category === 'school_holiday' &&
    occ.startDate !== occ.endDate &&
    isWeekendISO(dayISO)
  );
}

export function formatSchoolBreakLabel(occ: ExpandedEventOccurrence): string {
  const rawTitle = occ.event.title.trim();
  const isConcise = rawTitle.length > 0 && rawTitle.length <= 24;
  if (occ.event.category === 'inset') {
    if (isConcise && /inset|training|teacher/i.test(rawTitle)) return rawTitle;
    return 'Inset day';
  }
  if (occ.event.category === 'bank_holiday') {
    return isConcise ? rawTitle : 'Bank holiday';
  }
  return isConcise ? rawTitle : 'School holiday';
}

export const SECTION_TITLES: Record<KitchenSection, string> = {
  today: 'Today',
  month: 'Month',
  school: 'School',
  work: 'Work',
  hospital: 'Hospital',
  birthdays: 'Birthdays',
  reminders: 'Reminders',
};

export function inferDefaultDisplayPreset(): DisplayPreset {
  if (typeof window === 'undefined') return 'tablet';
  const w = window.innerWidth;
  const h = window.innerHeight;
  // Echo Show 8 reports ~1280x800 landscape (often slightly shorter with Silk chrome)
  if (w >= 900 && w <= 1360 && h <= 860 && w >= h) {
    return 'show8';
  }
  return 'tablet';
}

export function readStoredPreset(override?: DisplayPreset | null): DisplayPreset {
  if (override === 'show8' || override === 'tablet') return override;
  try {
    const params = new URLSearchParams(window.location.search);
    const paramPreset = params.get('preset');
    if (paramPreset === 'show8' || paramPreset === 'tablet') {
      return paramPreset;
    }
    const stored = localStorage.getItem(DISPLAY_PRESET_STORAGE_KEY);
    if (stored === 'show8' || stored === 'tablet') return stored;
  } catch {
    // ignore storage/url errors
  }
  return inferDefaultDisplayPreset();
}

export function readStoredScaleForPreset(preset: DisplayPreset): TextScale {
  try {
    const raw = localStorage.getItem(DISPLAY_SCALE_STORAGE_KEY);
    if (raw === 'large' || raw === 'normal') return raw;
  } catch {
    // ignore
  }
  return preset === 'show8' ? 'large' : 'normal';
}

export function readStoredFlag(key: string, fallback: boolean): boolean {
  try {
    const val = localStorage.getItem(key);
    if (val === '1') return true;
    if (val === '0') return false;
  } catch {
    // ignore
  }
  return fallback;
}

export function getPresetDefaultAddTopic(section: KitchenSection): ReminderTopic {
  if (section === 'school') return 'school';
  if (section === 'hospital') return 'health';
  return 'other';
}

export function getPresetDefaultAddCategory(section: KitchenSection): EventCategory | undefined {
  if (section === 'school') return 'school';
  if (section === 'work') return 'work';
  if (section === 'hospital') return 'health';
  if (section === 'birthdays') return 'birthday';
  return undefined;
}
