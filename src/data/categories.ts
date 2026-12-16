import type { CSSProperties } from 'react';
import type {
  BankHolidayRegion,
  EventCategory,
  MemberColor,
  MemberColorPreset,
  MemberRole,
  RecurrenceConfig,
  RecurrenceRule,
  ReminderTopic,
} from '../types';

export interface CategoryMeta {
  id: EventCategory;
  label: string;
  shortLabel: string;
  description: string;
  dotClass: string;
  textClass: string;
  bandClass: string;
  tintClass: string;
}

export const CATEGORIES: CategoryMeta[] = [
  {
    id: 'school',
    label: 'School',
    shortLabel: 'School',
    description: 'Assemblies, parents’ evenings, trips, non-uniform days',
    dotClass: 'bg-sky-600 dark:bg-sky-400',
    textClass: 'text-sky-800 dark:text-sky-300',
    bandClass: 'bg-sky-100/90 text-sky-950 dark:bg-sky-950/75 dark:text-sky-100',
    tintClass: 'bg-sky-50/70 dark:bg-sky-950/35',
  },
  {
    id: 'health',
    label: 'Health & Hospital',
    shortLabel: 'Health',
    description: 'Hospital clinics, GP, dentist, optician, vaccinations',
    dotClass: 'bg-rose-600 dark:bg-rose-400',
    textClass: 'text-rose-800 dark:text-rose-300',
    bandClass: 'bg-rose-100/90 text-rose-950 dark:bg-rose-950/75 dark:text-rose-100',
    tintClass: 'bg-rose-50/70 dark:bg-rose-950/35',
  },
  {
    id: 'sports',
    label: 'Sports & Clubs',
    shortLabel: 'Sports',
    description: 'Matches, swimming, training, fixtures, music lessons',
    dotClass: 'bg-emerald-600 dark:bg-emerald-400',
    textClass: 'text-emerald-800 dark:text-emerald-300',
    bandClass: 'bg-emerald-100/90 text-emerald-950 dark:bg-emerald-950/75 dark:text-emerald-100',
    tintClass: 'bg-emerald-50/70 dark:bg-emerald-950/35',
  },
  {
    id: 'birthday',
    label: 'Birthdays & Milestones',
    shortLabel: 'Birthday',
    description: 'Annual birthdays, anniversaries, special dates',
    dotClass: 'bg-fuchsia-700 dark:bg-fuchsia-400',
    textClass: 'text-fuchsia-800 dark:text-fuchsia-300',
    bandClass: 'bg-fuchsia-100/80 text-fuchsia-950 dark:bg-fuchsia-950/70 dark:text-fuchsia-100',
    tintClass: 'bg-fuchsia-50/70 dark:bg-fuchsia-950/35',
  },
  {
    id: 'school_holiday',
    label: 'School Holidays',
    shortLabel: 'Holiday',
    description: 'Half-terms, Easter, Summer, and Christmas breaks',
    dotClass: 'bg-amber-600 dark:bg-amber-400',
    textClass: 'text-amber-800 dark:text-amber-300',
    bandClass: 'bg-amber-100/95 text-amber-950 dark:bg-amber-950/65 dark:text-amber-100',
    tintClass: 'bg-amber-50/80 dark:bg-amber-950/30',
  },
  {
    id: 'inset',
    label: 'Inset Days',
    shortLabel: 'Inset',
    description: 'Teacher training and school closure days',
    dotClass: 'bg-orange-600 dark:bg-orange-400',
    textClass: 'text-orange-800 dark:text-orange-300',
    bandClass: 'bg-orange-100/95 text-orange-950 dark:bg-orange-950/65 dark:text-orange-100',
    tintClass: 'bg-orange-50/80 dark:bg-orange-950/30',
  },
  {
    id: 'bank_holiday',
    label: 'Bank Holidays',
    shortLabel: 'Bank Hol',
    description: 'Official UK bank holidays',
    dotClass: 'bg-teal-700 dark:bg-teal-400',
    textClass: 'text-teal-800 dark:text-teal-300',
    bandClass: 'bg-teal-100/85 text-teal-950 dark:bg-teal-950/65 dark:text-teal-100',
    tintClass: 'bg-teal-50/75 dark:bg-teal-950/30',
  },
  {
    id: 'work',
    label: 'Work & Rota',
    shortLabel: 'Work',
    description: 'Work shifts, long days, twilights, nights, and days off',
    dotClass: 'bg-indigo-600 dark:bg-indigo-400',
    textClass: 'text-indigo-800 dark:text-indigo-300',
    bandClass: 'bg-indigo-100/90 text-indigo-950 dark:bg-indigo-950/75 dark:text-indigo-100',
    tintClass: 'bg-indigo-50/70 dark:bg-indigo-950/35',
  },
  {
    id: 'other',
    label: 'Worth Remembering',
    shortLabel: 'Other',
    description: 'Everything else worth keeping on the family calendar',
    dotClass: 'bg-stone-500 dark:bg-stone-400',
    textClass: 'text-stone-700 dark:text-stone-300',
    bandClass: 'bg-[#EDE7DD] text-stone-900 dark:bg-[#2F2A24] dark:text-stone-100',
    tintClass: 'bg-[#F4EFE0] dark:bg-[#1C2A45]',
  },
];

export const CATEGORY_MAP: Record<EventCategory, CategoryMeta> = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c])
) as Record<EventCategory, CategoryMeta>;

export const BANK_HOLIDAY_REGIONS: Array<{ id: BankHolidayRegion; label: string }> = [
  { id: 'england-and-wales', label: 'England & Wales' },
  { id: 'scotland', label: 'Scotland' },
  { id: 'northern-ireland', label: 'Northern Ireland' },
];

export const ACADEMIC_YEARS = ['2026-2027', '2027-2028', '2025-2026'] as const;

export const RECURRENCE_OPTIONS: Array<{ id: RecurrenceRule; label: string }> = [
  { id: 'none', label: 'Does not repeat' },
  { id: 'daily', label: 'Every day' },
  { id: 'weekly', label: 'Every week' },
  { id: 'fortnightly', label: 'Every 2 weeks' },
  { id: 'monthly', label: 'Every month' },
  { id: 'yearly', label: 'Every year' },
  { id: 'custom', label: 'Custom…' },
];

export const MEMBER_ROLES: Array<{ id: MemberRole; label: string }> = [
  { id: 'parent', label: 'Parent / Carer' },
  { id: 'child', label: 'Child' },
  { id: 'relative', label: 'Extended family' },
  { id: 'pet', label: 'Pet' },
  { id: 'other', label: 'Friend / Other' },
];

export type BirthdayGroup = 'household' | 'extended' | 'pet' | 'friend' | 'anniversary';

export const BIRTHDAY_GROUPS: Array<{
  id: BirthdayGroup;
  label: string;
  shortLabel: string;
  placeholder: string;
  detailPlaceholder: string;
}> = [
  {
    id: 'household',
    label: 'Household',
    shortLabel: 'Household',
    placeholder: 'e.g. Maya',
    detailPlaceholder: 'e.g. Gift ideas, favourite cake...',
  },
  {
    id: 'extended',
    label: 'Extended family',
    shortLabel: 'Extended',
    placeholder: 'e.g. Gran, Uncle Dave, Cousin Mia',
    detailPlaceholder: 'e.g. Grandmother · Likes gardening & dark chocolate',
  },
  {
    id: 'pet',
    label: 'Pet',
    shortLabel: 'Pet',
    placeholder: 'e.g. Barnaby',
    detailPlaceholder: 'e.g. Cockapoo · Likes squeaky toys & peanut butter treats',
  },
  {
    id: 'friend',
    label: 'Friend',
    shortLabel: 'Friend',
    placeholder: 'e.g. Sam from school',
    detailPlaceholder: 'e.g. Neighbour / school friend · Gift ideas',
  },
  {
    id: 'anniversary',
    label: 'Anniversary / milestone',
    shortLabel: 'Milestone',
    placeholder: 'e.g. Wedding Anniversary',
    detailPlaceholder: 'e.g. Married in 2016 · Dinner ideas',
  },
];

export function birthdayGroupToSourceTag(group: BirthdayGroup): string {
  return `birthday:${group}`;
}

export function resolveBirthdayGroup(
  event: { title: string; sourceTag?: string; memberIds?: string[] },
  profiles: Array<{ id: string; role: MemberRole }>
): BirthdayGroup {
  const tag = (event.sourceTag || '').trim().toLowerCase();
  if (tag === 'birthday:pet' || tag.startsWith('birthday:pet:')) return 'pet';
  if (tag === 'birthday:extended' || tag.startsWith('birthday:extended:')) return 'extended';
  if (tag === 'birthday:friend' || tag.startsWith('birthday:friend:')) return 'friend';
  if (tag === 'birthday:anniversary' || tag.startsWith('birthday:anniversary:')) return 'anniversary';
  if (tag === 'birthday:household' || tag.startsWith('birthday:household:')) return 'household';

  const ids = event.memberIds || [];
  if (ids.length > 0) {
    const linked = profiles.filter((p) => ids.includes(p.id));
    if (linked.some((p) => p.role === 'pet')) return 'pet';
    if (linked.some((p) => p.role === 'relative')) return 'extended';
    if (linked.some((p) => p.role === 'parent' || p.role === 'child')) return 'household';
    if (linked.some((p) => p.role === 'other')) return 'friend';
  }

  const lower = (event.title || '').toLowerCase();
  if (/\b(anniversary|wedding)\b/.test(lower)) return 'anniversary';
  if (/\b(gotcha day|puppy|kitten|dog|cat|rabbit|hamster|guinea pig)\b/.test(lower)) return 'pet';
  if (tag === 'profile-birthday') return 'household';
  if (
    /\b(gran|granny|nan|nanny|nanna|grandma|grandad|grandpa|gramps|aunt|auntie|uncle|cousin|niece|nephew|in-law|brother|sister|stepmum|stepdad|godmother|godfather|godparent)\b/.test(
      lower
    )
  ) {
    return 'extended';
  }
  return 'friend';
}

export interface OtherEventOption {
  id: string;
  label: string;
  shortLabel: string;
  tagPrefix: string;
  placeholder: string;
}

export const OTHER_EVENT_OPTIONS: OtherEventOption[] = [
  {
    id: 'general',
    label: 'General / Other',
    shortLabel: 'General',
    tagPrefix: 'other:general',
    placeholder: 'e.g. Concert, Dinner, Cinema, Book club...',
  },
  {
    id: 'social',
    label: 'Social & Party',
    shortLabel: 'Social',
    tagPrefix: 'other:social',
    placeholder: 'e.g. Summer BBQ, Playdate, Drinks with friends...',
  },
  {
    id: 'travel',
    label: 'Travel & Holiday',
    shortLabel: 'Travel',
    tagPrefix: 'other:travel',
    placeholder: 'e.g. Flight to Spain, Weekend away, Hotel booking...',
  },
  {
    id: 'pet',
    label: 'Pet & Vet',
    shortLabel: 'Pet & Vet',
    tagPrefix: 'other:pet',
    placeholder: 'e.g. Vet booster, Grooming, Flea treatment...',
  },
  {
    id: 'car',
    label: 'Car & Transport',
    shortLabel: 'Car',
    tagPrefix: 'other:car',
    placeholder: 'e.g. MOT test, Annual service, New tyres, Train...',
  },
  {
    id: 'home',
    label: 'Home & Trades',
    shortLabel: 'Home',
    tagPrefix: 'other:home',
    placeholder: 'e.g. Boiler service, Sofa delivery, Plumber visit...',
  },
  {
    id: 'admin',
    label: 'Admin & Finance',
    shortLabel: 'Admin',
    tagPrefix: 'other:admin',
    placeholder: 'e.g. Passport renewal, Car insurance, Tax return...',
  },
  {
    id: 'custom',
    label: 'Custom label...',
    shortLabel: 'Custom',
    tagPrefix: 'other:custom',
    placeholder: 'e.g. Scouts, Volunteering, Gardening...',
  },
];

export function resolveOtherSubtype(sourceTag?: string): { id: string; customLabel: string } {
  const tag = (sourceTag || '').trim();
  if (!tag.startsWith('other:')) return { id: 'general', customLabel: '' };
  if (tag.startsWith('other:custom:')) {
    return { id: 'custom', customLabel: tag.slice('other:custom:'.length) };
  }
  const sub = tag.slice('other:'.length).toLowerCase();
  const match = OTHER_EVENT_OPTIONS.find((o) => o.id === sub);
  return match ? { id: match.id, customLabel: '' } : { id: 'general', customLabel: '' };
}

export function formatOtherSubtypeTag(id: string, customLabel?: string): string {
  if (id === 'custom' && customLabel && customLabel.trim()) {
    return `other:custom:${customLabel.trim().slice(0, 40)}`;
  }
  if (id === 'general' || !id) return '';
  return `other:${id}`;
}

export function getOtherSubtypeDisplay(sourceTag?: string): string | null {
  const { id, customLabel } = resolveOtherSubtype(sourceTag);
  if (id === 'custom' && customLabel) return customLabel;
  const match = OTHER_EVENT_OPTIONS.find((o) => o.id === id);
  if (!match || match.id === 'general') return null;
  return match.shortLabel;
}

export interface MemberColorPresetMeta {
  label: string;
  hex: string;
  avatarBg: string;
  avatarText: string;
  swatch: string;
  shiftBadgeClass: string;
}

export const MEMBER_COLORS: Record<MemberColorPreset, MemberColorPresetMeta> = {
  blue: {
    label: 'Sky',
    hex: '#0284c7',
    avatarBg: 'bg-sky-100 dark:bg-sky-950/80',
    avatarText: 'text-sky-900 dark:text-sky-200',
    swatch: 'bg-sky-600',
    shiftBadgeClass:
      'bg-sky-100 text-sky-950 border-sky-300/80 dark:bg-sky-950/85 dark:text-sky-100 dark:border-sky-700/70',
  },
  emerald: {
    label: 'Meadow',
    hex: '#059669',
    avatarBg: 'bg-emerald-100 dark:bg-emerald-950/80',
    avatarText: 'text-emerald-900 dark:text-emerald-200',
    swatch: 'bg-emerald-600',
    shiftBadgeClass:
      'bg-emerald-100 text-emerald-950 border-emerald-300/80 dark:bg-emerald-950/85 dark:text-emerald-100 dark:border-emerald-700/70',
  },
  amber: {
    label: 'Honey',
    hex: '#f59e0b',
    avatarBg: 'bg-amber-100 dark:bg-amber-950/80',
    avatarText: 'text-amber-950 dark:text-amber-200',
    swatch: 'bg-amber-500',
    shiftBadgeClass:
      'bg-amber-100 text-amber-950 border-amber-300/80 dark:bg-amber-950/85 dark:text-amber-100 dark:border-amber-700/70',
  },
  rose: {
    label: 'Berry',
    hex: '#e11d48',
    avatarBg: 'bg-rose-100 dark:bg-rose-950/80',
    avatarText: 'text-rose-900 dark:text-rose-200',
    swatch: 'bg-rose-600',
    shiftBadgeClass:
      'bg-rose-100 text-rose-950 border-rose-300/80 dark:bg-rose-950/85 dark:text-rose-100 dark:border-rose-700/70',
  },
  violet: {
    label: 'Plum',
    hex: '#c026d3',
    avatarBg: 'bg-fuchsia-100 dark:bg-fuchsia-950/80',
    avatarText: 'text-fuchsia-900 dark:text-fuchsia-200',
    swatch: 'bg-fuchsia-600',
    shiftBadgeClass:
      'bg-fuchsia-100 text-fuchsia-950 border-fuchsia-300/80 dark:bg-fuchsia-950/85 dark:text-fuchsia-100 dark:border-fuchsia-700/70',
  },
  cyan: {
    label: 'Teal',
    hex: '#0d9488',
    avatarBg: 'bg-teal-100 dark:bg-teal-950/80',
    avatarText: 'text-teal-900 dark:text-teal-200',
    swatch: 'bg-teal-600',
    shiftBadgeClass:
      'bg-teal-100 text-teal-950 border-teal-300/80 dark:bg-teal-950/85 dark:text-teal-100 dark:border-teal-700/70',
  },
  orange: {
    label: 'Apricot',
    hex: '#f97316',
    avatarBg: 'bg-orange-100 dark:bg-orange-950/80',
    avatarText: 'text-orange-950 dark:text-orange-200',
    swatch: 'bg-orange-500',
    shiftBadgeClass:
      'bg-orange-100 text-orange-950 border-orange-300/80 dark:bg-orange-950/85 dark:text-orange-100 dark:border-orange-700/70',
  },
  slate: {
    label: 'Stone',
    hex: '#78716c',
    avatarBg: 'bg-stone-200 dark:bg-stone-800',
    avatarText: 'text-stone-900 dark:text-stone-200',
    swatch: 'bg-stone-500',
    shiftBadgeClass:
      'bg-stone-200 text-stone-900 border-stone-300 dark:bg-stone-800 dark:text-stone-100 dark:border-stone-600',
  },
};

export const PRESET_COLOR_KEYS: MemberColorPreset[] = [
  'blue',
  'emerald',
  'amber',
  'rose',
  'violet',
  'cyan',
  'orange',
  'slate',
];

export function isPresetMemberColor(color?: string | null): color is MemberColorPreset {
  return Boolean(color && Object.prototype.hasOwnProperty.call(MEMBER_COLORS, color));
}

export function normalizeHexColor(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (/^#[0-9a-fA-F]{6}$/.test(withHash)) {
    return withHash.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(withHash)) {
    const [, r, g, b] = withHash.toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

export function resolveMemberColorHex(
  color?: MemberColor | string | null,
  fallbackHex = '#0284c7'
): string {
  if (isPresetMemberColor(color)) {
    return MEMBER_COLORS[color].hex;
  }
  const normalized = normalizeHexColor(color);
  return normalized ?? fallbackHex;
}

export function sanitizeMemberColor(
  color?: MemberColor | string | null,
  fallback: MemberColor = 'blue'
): MemberColor {
  if (isPresetMemberColor(color)) return color;
  const trimmed = typeof color === 'string' ? color.trim() : '';
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return fallback;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = normalizeHexColor(hex) ?? '#0284c7';
  const r = Number.parseInt(clean.slice(1, 3), 16);
  const g = Number.parseInt(clean.slice(3, 5), 16);
  const b = Number.parseInt(clean.slice(5, 7), 16);
  return [r, g, b];
}

export function getContrastTextColor(hexColor: string): '#141E30' | '#FFFFFF' {
  const [r, g, b] = parseHexRgb(hexColor);
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.38 ? '#141E30' : '#FFFFFF';
}

export function getCustomShiftBadgeStyle(
  hexColor: string,
  isDark = false
): CSSProperties {
  const [r, g, b] = parseHexRgb(hexColor);
  if (isDark) {
    const lr = Math.round(r + (255 - r) * 0.72);
    const lg = Math.round(g + (255 - g) * 0.72);
    const lb = Math.round(b + (255 - b) * 0.72);
    return {
      backgroundColor: `rgba(${r}, ${g}, ${b}, 0.24)`,
      borderColor: `rgba(${r}, ${g}, ${b}, 0.55)`,
      color: `rgb(${lr}, ${lg}, ${lb})`,
    };
  }
  const dr = Math.round(r * 0.42);
  const dg = Math.round(g * 0.42);
  const db = Math.round(b * 0.42);
  return {
    backgroundColor: `rgba(${r}, ${g}, ${b}, 0.14)`,
    borderColor: `rgba(${r}, ${g}, ${b}, 0.38)`,
    color: `rgb(${dr}, ${dg}, ${db})`,
  };
}

export const WORK_DAY_OFF_BADGE_CLASS =
  'bg-stone-100 text-stone-500 border-stone-200/80 dark:bg-[#1F2D49] dark:text-stone-400 dark:border-[#2C3F63]';

export const DEFAULT_WORK_SHIFT_BADGE_CLASS =
  'bg-indigo-100 text-indigo-950 border-indigo-300/80 dark:bg-indigo-950/85 dark:text-indigo-100 dark:border-indigo-700/70';

export const REMINDER_TOPICS: Array<{ id: ReminderTopic; label: string }> = [
  { id: 'renewal', label: 'Renewal & Admin' },
  { id: 'school', label: 'School' },
  { id: 'health', label: 'Health' },
  { id: 'home', label: 'Home & Car' },
  { id: 'pet', label: 'Pets' },
  { id: 'shopping', label: 'To Buy / Pack' },
  { id: 'other', label: 'General' },
];

export interface PetReminderPreset {
  label: string;
  title: string;
  notes: string;
  recurrence?: RecurrenceRule;
  recurrenceConfig?: RecurrenceConfig | null;
}

export const PET_REMINDER_PRESETS: PetReminderPreset[] = [
  {
    label: 'Flea & worming',
    title: 'Flea & worming treatment',
    notes: 'Check weight dosage before applying.',
    recurrence: 'custom',
    recurrenceConfig: {
      interval: 4,
      unit: 'week',
      weekdays: [],
      endType: 'never',
      endDate: '',
      endCount: 0,
    },
  },
  {
    label: 'Vaccinations',
    title: 'Annual booster vaccinations',
    notes: 'Bring vaccination card to the vet.',
    recurrence: 'yearly',
    recurrenceConfig: null,
  },
  {
    label: 'Vet check-up',
    title: 'Routine vet check-up',
    notes: '',
    recurrence: 'yearly',
    recurrenceConfig: null,
  },
  {
    label: 'Pet insurance',
    title: 'Pet insurance renewal',
    notes: 'Check renewal quote and policy excess.',
    recurrence: 'yearly',
    recurrenceConfig: null,
  },
  {
    label: 'Grooming',
    title: 'Grooming appointment',
    notes: '',
    recurrence: 'custom',
    recurrenceConfig: {
      interval: 6,
      unit: 'week',
      weekdays: [],
      endType: 'never',
      endDate: '',
      endCount: 0,
    },
  },
  {
    label: 'Food & meds',
    title: 'Order pet food / medication',
    notes: '',
    recurrence: 'none',
    recurrenceConfig: null,
  },
];

/** Immediate household members shown in the Calendar & My Day person selector. */
export function isImmediateHouseholdRole(role: MemberRole): boolean {
  return role === 'parent' || role === 'child';
}

/** Adult household roles eligible for the Work & Rota section. */
export function isAdultWorkRole(role: MemberRole): boolean {
  return role === 'parent' || role === 'other';
}

/** Profiles shown in selectable person pills (excludes extended family). */
export function isSelectablePillRole(role: MemberRole): boolean {
  return role !== 'relative';
}

/**
 * Multi-select household filter:
 * - Empty selection = Everyone (show all).
 * - Unassigned items (memberIds empty) always show.
 * - Items linked to any selected immediate household member always show.
 * - Items linked ONLY to non-household profiles (extended family, pets, friends)
 *   stay visible by default so birthdays and family milestones are never hidden.
 * - Only items exclusively tied to unticked immediate household members are hidden.
 */
export function matchesHouseholdFilter(
  memberIds: string[],
  selectedIds: string[],
  profileMap: Map<string, { role: MemberRole }>
): boolean {
  if (selectedIds.length === 0) return true;
  if (!memberIds || memberIds.length === 0) return true;
  if (memberIds.some((id) => selectedIds.includes(id))) return true;

  const hasNonImmediateSelected = selectedIds.some((id) => {
    const p = profileMap.get(id);
    return p ? !isImmediateHouseholdRole(p.role) : false;
  });

  const hasAnyScopedMember = memberIds.some((id) => {
    const profile = profileMap.get(id);
    if (!profile) return false;
    return hasNonImmediateSelected
      ? isSelectablePillRole(profile.role)
      : isImmediateHouseholdRole(profile.role);
  });

  return !hasAnyScopedMember;
}

export function toPossessiveName(names: string[]): string {
  const joined =
    names.length === 1
      ? names[0]
      : names.length === 2
        ? `${names[0]} & ${names[1]}`
        : `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
  return joined.endsWith('s') || joined.endsWith('S') ? `${joined}’` : `${joined}’s`;
}

/**
 * Generates an auto-populated birthday title from a person's/pet's name
 * (e.g. "Gran" -> "Gran’s Birthday", or "Wedding" anniversary if specified).
 */
export function formatBirthdayAutoTitle(
  rawName: string,
  group: BirthdayGroup = 'extended',
  maxLen = 140
): string {
  const clean = rawName.trim();
  if (!clean) return '';
  if (group === 'anniversary') {
    if (/\b(anniversary|wedding)\b/i.test(clean)) {
      return clean.slice(0, maxLen);
    }
    return `${toPossessiveName([clean])} Anniversary`.slice(0, maxLen);
  }
  if (/\b(birthday|b-?day|gotcha)\b/i.test(clean)) {
    return clean.slice(0, maxLen);
  }
  return `${toPossessiveName([clean])} Birthday`.slice(0, maxLen);
}

/**
 * When a single person is selected on a non-birthday event, prefixes their
 * possessive name onto the title unless their name already appears in it.
 */
export function formatSinglePersonEventTitle(
  rawTitle: string,
  singlePersonName?: string,
  maxLen = 140
): string {
  const clean = rawTitle.trim();
  const person = (singlePersonName || '').trim();
  if (!clean || !person) return clean.slice(0, maxLen);
  if (clean.toLowerCase().includes(person.toLowerCase())) {
    return clean.slice(0, maxLen);
  }
  return `${toPossessiveName([person])} ${clean}`.slice(0, maxLen);
}

/**
 * Ensures birthday titles displayed on Calendar/My Day always include the
 * person's or pet's name when linked to a profile.
 */
export function formatBirthdayDisplayTitle(
  event: { title: string; category: EventCategory; memberIds: string[] },
  profileMap: Map<string, { name: string }>
): string {
  const clean = (event.title || '').trim();
  if (event.category !== 'birthday') return clean;

  const linkedNames = (event.memberIds || [])
    .map((id) => profileMap.get(id)?.name?.trim())
    .filter((n): n is string => Boolean(n));

  if (linkedNames.length === 0) return clean || 'Birthday';

  const lower = clean.toLowerCase();
  const alreadyHasName = linkedNames.some((name) => lower.includes(name.toLowerCase()));
  if (alreadyHasName) return clean;

  const possessive = toPossessiveName(linkedNames);
  if (!clean || /^(happy\s+)?(birthday|b-?day)$/i.test(clean)) {
    return `${possessive} Birthday`;
  }
  if (/^gotcha\s*day$/i.test(clean)) {
    return `${possessive} Gotcha Day`;
  }
  if (/^anniversary$/i.test(clean)) {
    return `${possessive} Anniversary`;
  }
  return `${linkedNames.join(' & ')} · ${clean}`;
}

/**
 * Normalises a birthday title when saving from the Event modal so generic
 * titles or bare names include both the name and "Birthday".
 */
export function formatBirthdayTitleForSave(
  rawTitle: string,
  linkedNames: string[],
  maxLen = 140
): string {
  const clean = rawTitle.trim();
  if (!clean) return '';

  const validNames = linkedNames.map((n) => n.trim()).filter(Boolean);
  if (validNames.length > 0) {
    const lower = clean.toLowerCase();
    const matchesBareName = validNames.some((n) => n.toLowerCase() === lower);
    if (matchesBareName) {
      return `${toPossessiveName([clean])} Birthday`.slice(0, maxLen);
    }
    const alreadyHasName = validNames.some((n) => lower.includes(n.toLowerCase()));
    if (!alreadyHasName) {
      const possessive = toPossessiveName(validNames);
      if (/^(happy\s+)?(birthday|b-?day)$/i.test(clean)) {
        return `${possessive} Birthday`.slice(0, maxLen);
      }
      if (/^gotcha\s*day$/i.test(clean)) {
        return `${possessive} Gotcha Day`.slice(0, maxLen);
      }
    }
  }

  return clean.slice(0, maxLen);
}

