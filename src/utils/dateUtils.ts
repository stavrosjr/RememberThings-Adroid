import { isBirthdayCategory } from '../data/categories';
import type { ExpandedEventOccurrence, FamilyEvent, StagedHolidayItem } from '../types';
import { buildICSRRule, expandSingleEventOccurrences } from './recurrenceUtils';

export function toISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayISO(): string {
  return toISODate(new Date());
}

export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDaysISO(iso: string, days: number): string {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

export function diffDaysISO(fromISO: string, toISO: string): number {
  const a = parseISODate(fromISO);
  const b = parseISODate(toISO);
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86_400_000);
}

export function formatShortDate(iso: string): string {
  const d = parseISODate(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function formatFullDate(iso: string): string {
  const d = parseISODate(iso);
  return d.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDayHeading(iso: string, todayISO = getTodayISO()): string {
  const delta = diffDaysISO(todayISO, iso);
  const d = parseISODate(iso);
  const formatted = d.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
  if (delta === 0) return `Today · ${formatted}`;
  if (delta === 1) return `Tomorrow · ${formatted}`;
  if (delta === -1) return `Yesterday · ${formatted}`;
  return formatted;
}

export function formatDateRange(startISO: string, endISO: string): string {
  if (!endISO || startISO === endISO) return formatShortDate(startISO);
  const s = parseISODate(startISO);
  const e = parseISODate(endISO);
  if (s.getFullYear() === e.getFullYear() && s.getMonth() === e.getMonth()) {
    const month = s.toLocaleDateString('en-GB', { month: 'short' });
    return `${s.getDate()}–${e.getDate()} ${month}`;
  }
  if (s.getFullYear() === e.getFullYear()) {
    return `${formatShortDate(startISO)} – ${formatShortDate(endISO)}`;
  }
  return `${formatShortDate(startISO)} ${s.getFullYear()} – ${formatShortDate(endISO)} ${e.getFullYear()}`;
}

export function formatCountdown(daysAway: number): string {
  if (daysAway < 0) return `${Math.abs(daysAway)}d ago`;
  if (daysAway === 0) return 'Today';
  if (daysAway === 1) return 'Tomorrow';
  if (daysAway < 14) return `In ${daysAway} days`;
  const weeks = Math.round(daysAway / 7);
  if (daysAway < 60) return `In ${weeks} wks`;
  const months = Math.round(daysAway / 30);
  return `In ${months} mo`;
}

export function getMonthLabel(year: number, monthIndex: number): string {
  return new Date(year, monthIndex, 1).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
  });
}

/**
 * Generates a 42-cell (6-week) Monday-start calendar grid for the given month.
 */
export function getMondayStartMonthGrid(year: number, monthIndex: number): Array<{
  iso: string;
  dayNumber: number;
  inCurrentMonth: boolean;
}> {
  const firstOfMonth = new Date(year, monthIndex, 1);
  // Convert JS Sun=0..Sat=6 to Mon=0..Sun=6
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const gridStart = new Date(year, monthIndex, 1 - startOffset);
  const cells: Array<{ iso: string; dayNumber: number; inCurrentMonth: boolean }> = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    cells.push({
      iso: toISODate(d),
      dayNumber: d.getDate(),
      inCurrentMonth: d.getMonth() === monthIndex,
    });
  }
  return cells;
}

/**
 * Expands recurring and single events inside [windowStartISO, windowEndISO] inclusive.
 */
export function expandEventsInRange(
  events: FamilyEvent[],
  windowStartISO: string,
  windowEndISO: string
): ExpandedEventOccurrence[] {
  const results: ExpandedEventOccurrence[] = [];

  for (const event of events) {
    const occs = expandSingleEventOccurrences(event, windowStartISO, windowEndISO);
    for (const occ of occs) {
      results.push(occ);
    }
  }

  return results.sort((a, b) => {
    if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
    if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
    if (a.event.startTime !== b.event.startTime) return a.event.startTime.localeCompare(b.event.startTime);
    return a.event.title.localeCompare(b.event.title);
  });
}

export function getNextBirthdayOccurrence(
  event: FamilyEvent,
  todayISO = getTodayISO()
): { nextDate: string; daysAway: number; turningAge: number | null } {
  const todayYear = Number(todayISO.slice(0, 4));
  const month = Number(event.startDate.slice(5, 7));
  const day = Number(event.startDate.slice(8, 10));

  const buildForYear = (y: number) => {
    const lastDay = new Date(y, month, 0).getDate();
    return toISODate(new Date(y, month - 1, Math.min(day, lastDay)));
  };

  let nextDate = buildForYear(todayYear);
  let targetYear = todayYear;
  if (nextDate < todayISO) {
    targetYear = todayYear + 1;
    nextDate = buildForYear(targetYear);
  }
  const daysAway = diffDaysISO(todayISO, nextDate);
  const turningAge =
    event.birthYear && event.birthYear >= 1900 && targetYear >= event.birthYear
      ? targetYear - event.birthYear
      : null;
  return { nextDate, daysAway, turningAge };
}

export function makeSafeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function generateInviteCode(length = 10): string {
  // Unambiguous uppercase alphanumeric characters (excludes 0/O, 1/I/L)
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const values = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(values);
  } else {
    for (let i = 0; i < length; i++) values[i] = Math.floor(Math.random() * 256);
  }
  let code = '';
  for (let i = 0; i < length; i++) {
    code += chars[values[i] % chars.length];
  }
  return code;
}

export function deriveInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase().slice(0, 3);
}

export function isSafeHttpUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

// -----------------------------------------------------------------------------
// iCalendar (.ics) Export & Local Browser Import
// -----------------------------------------------------------------------------
function escapeICS(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function toICSDate(iso: string): string {
  return iso.replace(/-/g, '');
}

function toICSDateTime(iso: string, time: string): string {
  const cleanTime = (time || '09:00').replace(':', '');
  return `${iso.replace(/-/g, '')}T${cleanTime}00`;
}

export function exportEventsToICS(events: FamilyEvent[], filename = 'rememberthings-family-calendar.ics'): void {
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//RememberThings//Family Tracker//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  for (const evt of events) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${evt.id}@rememberthings.local`);
    lines.push(`DTSTAMP:${nowStamp}`);
    if (evt.allDay || !evt.startTime) {
      lines.push(`DTSTART;VALUE=DATE:${toICSDate(evt.startDate)}`);
      // DTEND in iCalendar DATE format is exclusive
      lines.push(`DTEND;VALUE=DATE:${toICSDate(addDaysISO(evt.endDate, 1))}`);
    } else {
      const endTime = evt.endTime || evt.startTime;
      let endDate = evt.endDate >= evt.startDate ? evt.endDate : evt.startDate;
      if (evt.endTime && endDate === evt.startDate && evt.endTime <= evt.startTime) {
        endDate = addDaysISO(endDate, 1);
      }
      lines.push(`DTSTART:${toICSDateTime(evt.startDate, evt.startTime)}`);
      lines.push(`DTEND:${toICSDateTime(endDate, endTime)}`);
    }
    lines.push(`SUMMARY:${escapeICS(evt.title)}`);
    if (evt.location) lines.push(`LOCATION:${escapeICS(evt.location)}`);
    const descParts = [evt.clinician ? `Clinician/Dept: ${evt.clinician}` : '', evt.notes].filter(Boolean);
    if (evt.checklist.length > 0) {
      descParts.push(
        'Checklist:\n' + evt.checklist.map((c) => `${c.done ? '[x]' : '[ ]'} ${c.text}`).join('\n')
      );
    }
    if (descParts.length > 0) {
      lines.push(`DESCRIPTION:${escapeICS(descParts.join('\n\n'))}`);
    }
    const rule = isBirthdayCategory(evt.category) && evt.recurrence === 'none' ? 'yearly' : evt.recurrence;
    const rrule = buildICSRRule(rule, isBirthdayCategory(evt.category) ? null : evt.recurrenceConfig);
    if (rrule) lines.push(rrule);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function unescapeICS(val: string): string {
  return val
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseICSDateToken(raw: string): { iso: string; isDateOnly: boolean } | null {
  const clean = raw.trim();
  const match = clean.match(/^(\d{4})(\d{2})(\d{2})(?:T\d{6}Z?)?$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  const iso = `${match[1]}-${match[2]}-${match[3]}`;
  return { iso, isDateOnly: clean.length === 8 };
}

/**
 * Parses a locally uploaded .ics file into staged review items in the browser.
 */
export function parseICSFileContent(content: string, existingTags: Set<string>): StagedHolidayItem[] {
  if (!content || typeof content !== 'string' || content.includes('\u0000')) {
    return [];
  }
  // Unfold folded iCalendar lines per RFC 5545
  const unfolded = content.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const items: StagedHolidayItem[] = [];
  let inEvent = false;
  let summary = '';
  let dtStart = '';
  let dtEnd = '';
  let isAllDay = true;
  let description = '';

  const flush = () => {
    if (!summary || !dtStart) return;
    let endISO = dtEnd || dtStart;
    if (isAllDay && dtEnd && dtEnd > dtStart) {
      // RFC 5545 all-day DTEND is exclusive
      endISO = addDaysISO(dtEnd, -1);
    }
    if (endISO < dtStart) endISO = dtStart;

    const lower = `${summary} ${description}`.toLowerCase();
    let category: StagedHolidayItem['category'] = 'school';
    if (lower.includes('inset') || lower.includes('training day') || lower.includes('non-pupil') || lower.includes('staff day')) {
      category = 'inset';
    } else if (lower.includes('bank holiday') || lower.includes('good friday') || lower.includes('easter monday')) {
      category = 'bank_holiday';
    } else if (lower.includes('holiday') || lower.includes('half term') || lower.includes('half-term') || lower.includes('break') || lower.includes('closed')) {
      category = 'school_holiday';
    }

    const sourceTag = `ics:${dtStart}:${endISO}:${summary.toLowerCase().slice(0, 48)}`;
    const isDuplicate = existingTags.has(sourceTag);

    items.push({
      id: makeSafeId('ics'),
      selected: !isDuplicate,
      isDuplicate,
      title: summary.slice(0, 120),
      startDate: dtStart,
      endDate: endISO,
      category,
      childcareNeeded: category === 'inset',
      note: description.slice(0, 200),
      sourceTag: sourceTag.slice(0, 120),
      sourceUrl: '',
    });
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      summary = '';
      dtStart = '';
      dtEnd = '';
      isAllDay = true;
      description = '';
      continue;
    }
    if (line === 'END:VEVENT') {
      if (inEvent) flush();
      inEvent = false;
      if (items.length >= 100) break;
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const keyPart = line.slice(0, colonIdx).toUpperCase();
    const valPart = line.slice(colonIdx + 1);

    if (keyPart === 'SUMMARY' || keyPart.startsWith('SUMMARY;')) {
      summary = unescapeICS(valPart);
    } else if (keyPart === 'DESCRIPTION' || keyPart.startsWith('DESCRIPTION;')) {
      description = unescapeICS(valPart);
    } else if (keyPart === 'DTSTART' || keyPart.startsWith('DTSTART;')) {
      const parsed = parseICSDateToken(valPart);
      if (parsed) {
        dtStart = parsed.iso;
        isAllDay = parsed.isDateOnly || keyPart.includes('VALUE=DATE');
      }
    } else if (keyPart === 'DTEND' || keyPart.startsWith('DTEND;')) {
      const parsed = parseICSDateToken(valPart);
      if (parsed) dtEnd = parsed.iso;
    }
  }

  return items.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

// ---------------------------------------------------------------------------
// Term-Date → School Holiday Calculation Helpers (weekdays only, Mon–Fri)
// ---------------------------------------------------------------------------

export function isWeekendISO(iso: string): boolean {
  const d = parseISODate(iso);
  const dow = d.getDay(); // 0 Sun, 6 Sat
  return dow === 0 || dow === 6;
}

export function nextWeekdayISO(iso: string): string {
  let cur = addDaysISO(iso, 1);
  let guard = 0;
  while (isWeekendISO(cur) && guard < 7) {
    cur = addDaysISO(cur, 1);
    guard++;
  }
  return cur;
}

export function prevWeekdayISO(iso: string): string {
  let cur = addDaysISO(iso, -1);
  let guard = 0;
  while (isWeekendISO(cur) && guard < 7) {
    cur = addDaysISO(cur, -1);
    guard++;
  }
  return cur;
}

export function countWeekdaysISO(startISO: string, endISO: string): number {
  if (!startISO || !endISO || endISO < startISO) return 0;
  let count = 0;
  let cur = startISO;
  let guard = 0;
  while (cur <= endISO && guard < 400) {
    if (!isWeekendISO(cur)) count++;
    cur = addDaysISO(cur, 1);
    guard++;
  }
  return count;
}

export function guessBreakTitleByDate(startISO: string): string {
  const month = Number(startISO.slice(5, 7));
  if (month === 10 || month === 11) return 'Autumn Half Term';
  if (month === 12 || month === 1) return 'Christmas Holiday';
  if (month === 2) return 'Spring Half Term';
  if (month === 3 || month === 4) return 'Easter Holiday';
  if (month === 5 || month === 6) return 'May Half Term';
  if (month === 7 || month === 8) return 'Summer Holiday';
  return 'School Holiday';
}

export interface CalculatedBreakRange {
  title: string;
  startDate: string;
  endDate: string;
  weekdayCount: number;
  lastDayOfTerm: string;
  firstDayBack: string;
  termNote: string;
}

/**
 * Given the last day of term (e.g. Fri 18 Dec 2026) and the first day back
 * (e.g. Mon 4 Jan 2027), returns the weekday-only (Mon–Fri) school holiday
 * range in between (e.g. Mon 21 Dec 2026 → Fri 1 Jan 2027, 10 weekdays).
 */
export function calculateHolidayFromTermDates(
  lastDayOfTerm: string,
  firstDayBack: string,
  customTitle?: string
): CalculatedBreakRange | null {
  if (!lastDayOfTerm || !firstDayBack || firstDayBack <= lastDayOfTerm) return null;
  const startDate = nextWeekdayISO(lastDayOfTerm);
  const endDate = prevWeekdayISO(firstDayBack);
  if (!startDate || !endDate || endDate < startDate) return null;
  const weekdayCount = countWeekdaysISO(startDate, endDate);
  if (weekdayCount <= 0) return null;

  const fmtBoundary = (iso: string) =>
    parseISODate(iso).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });

  return {
    title: customTitle?.trim() || guessBreakTitleByDate(startDate),
    startDate,
    endDate,
    weekdayCount,
    lastDayOfTerm,
    firstDayBack,
    termNote: `Term ends ${fmtBoundary(lastDayOfTerm)} · Back ${fmtBoundary(firstDayBack)}`,
  };
}

export interface TermBlockInput {
  id: string;
  label: string;
  startDate: string;
  endDate: string;
}

/**
 * Derives every weekday-only holiday break between consecutive term blocks
 * (sorted chronologically by startDate).
 */
export function deriveHolidaysFromTermBlocks(
  blocks: TermBlockInput[],
  includeSummerEndISO?: string
): CalculatedBreakRange[] {
  const valid = blocks
    .filter((b) => b.startDate && b.endDate && b.endDate >= b.startDate)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  const out: CalculatedBreakRange[] = [];
  for (let i = 0; i < valid.length - 1; i++) {
    const gap = calculateHolidayFromTermDates(valid[i].endDate, valid[i + 1].startDate);
    if (gap) out.push(gap);
  }

  if (includeSummerEndISO && valid.length > 0) {
    const last = valid[valid.length - 1];
    const summer = calculateHolidayFromTermDates(last.endDate, includeSummerEndISO, 'Summer Holiday');
    if (summer) out.push(summer);
  }

  return out;
}

/**
 * Splits a comma-separated school string into unique, trimmed school names.
 */
export function parseSchoolList(raw: string): string[] {
  const seen = new Map<string, string>();
  for (const part of (raw || '').split(',')) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) seen.set(key, clean);
  }
  return Array.from(seen.values());
}

/**
 * Toggles a school name inside a comma-separated location string.
 */
export function toggleSchoolInLocation(current: string, school: string): string {
  const target = school.trim();
  if (!target) return current;
  const list = parseSchoolList(current);
  const exists = list.some((s) => s.toLowerCase() === target.toLowerCase());
  const next = exists
    ? list.filter((s) => s.toLowerCase() !== target.toLowerCase())
    : [...list, target];
  return next.join(', ');
}

/**
 * Extracts unique, trimmed individual school names already used on school / holiday / inset events.
 */
export function extractSavedSchoolNames(events: FamilyEvent[]): string[] {
  const seen = new Map<string, string>();
  for (const ev of events) {
    if (ev.category !== 'inset' && ev.category !== 'school_holiday' && ev.category !== 'school') {
      continue;
    }
    for (const clean of parseSchoolList(ev.location || '')) {
      const key = clean.toLowerCase();
      if (!seen.has(key)) seen.set(key, clean);
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}
