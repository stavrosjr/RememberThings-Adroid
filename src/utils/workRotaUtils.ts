import {
  LIMITS,
  PATTERNS,
  type FamilyEvent,
  type WorkRotaScanEntry,
  type WorkShiftCode,
  type WorkShiftDefaults,
} from '../types';
import { compressImageFileForScan } from './documentScan';

export const WORK_SHIFT_CODES: WorkShiftCode[] = ['LD', 'TW', 'N', 'D', 'DO'];

export const DEFAULT_WORK_SHIFT_HOURS: WorkShiftDefaults = {
  LD: {
    label: 'Long Day',
    startTime: '07:30',
    endTime: '20:00',
    overnight: false,
  },
  TW: {
    label: 'Twilight',
    startTime: '11:00',
    endTime: '23:00',
    overnight: false,
  },
  N: {
    label: 'Night Shift',
    startTime: '19:30',
    endTime: '08:00',
    overnight: true,
  },
  D: {
    label: 'Day Shift',
    defaultStartTime: '09:00',
    durationMinutes: 480,
  },
  DO: {
    label: 'Day Off',
  },
};

export interface ParsedWorkRotaTag {
  isWorkRota: boolean;
  code: WorkShiftCode | null;
  rawLabel: string;
  starred: boolean;
  versionStamp: string;
  batchId: string;
}

export type RotaDiffStatus = 'new' | 'updated_star' | 'changed' | 'unchanged';

export interface ComputedShiftWindow {
  allDay: boolean;
  startTime: string;
  endTime: string;
  overnight: boolean;
  title: string;
  notes: string;
}

export interface StagedWorkRotaDiffItem {
  date: string; // YYYY-MM-DD
  code: WorkShiftCode;
  rawLabel: string;
  printedStartTime: string; // HH:MM or ''
  startTime: string; // HH:MM or ''
  endTime: string; // HH:MM or ''
  allDay: boolean;
  overnight: boolean;
  starred: boolean;
  supersededCode: WorkShiftCode | '';
  supersededRawLabel: string;
  status: RotaDiffStatus;
  selected: boolean;
  existingEvent: FamilyEvent | null;
  previousSummary: string;
  title: string;
  notes: string;
}

export interface DroppedWorkRotaEvent {
  event: FamilyEvent;
  selectedToRemove: boolean;
}

function clampLabel(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const clean = raw.trim().replace(/\s+/g, ' ').slice(0, LIMITS.WORK_ROTA_LABEL_MAX);
  return clean || fallback;
}

function clampTime(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return PATTERNS.TIME.test(trimmed) ? trimmed : fallback;
}

function clampDuration(raw: unknown, fallback: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  const intVal = Math.trunc(num);
  return Math.max(
    LIMITS.WORK_ROTA_DURATION_MIN,
    Math.min(LIMITS.WORK_ROTA_DURATION_MAX, intVal)
  );
}

export function cloneWorkShiftDefaults(
  src: WorkShiftDefaults = DEFAULT_WORK_SHIFT_HOURS
): WorkShiftDefaults {
  return {
    LD: { ...src.LD },
    TW: { ...src.TW },
    N: { ...src.N },
    D: { ...src.D },
    DO: { ...src.DO },
  };
}

export function sanitizeWorkShiftDefaults(raw: unknown): WorkShiftDefaults {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const ld = (rec.LD && typeof rec.LD === 'object' ? rec.LD : {}) as Record<string, unknown>;
  const tw = (rec.TW && typeof rec.TW === 'object' ? rec.TW : {}) as Record<string, unknown>;
  const n = (rec.N && typeof rec.N === 'object' ? rec.N : {}) as Record<string, unknown>;
  const d = (rec.D && typeof rec.D === 'object' ? rec.D : {}) as Record<string, unknown>;
  const doCfg = (rec.DO && typeof rec.DO === 'object' ? rec.DO : {}) as Record<string, unknown>;

  const ldStart = clampTime(ld.startTime, DEFAULT_WORK_SHIFT_HOURS.LD.startTime);
  const ldEnd = clampTime(ld.endTime, DEFAULT_WORK_SHIFT_HOURS.LD.endTime);
  const twStart = clampTime(tw.startTime, DEFAULT_WORK_SHIFT_HOURS.TW.startTime);
  const twEnd = clampTime(tw.endTime, DEFAULT_WORK_SHIFT_HOURS.TW.endTime);
  const nStart = clampTime(n.startTime, DEFAULT_WORK_SHIFT_HOURS.N.startTime);
  const nEnd = clampTime(n.endTime, DEFAULT_WORK_SHIFT_HOURS.N.endTime);

  return {
    LD: {
      label: clampLabel(ld.label, DEFAULT_WORK_SHIFT_HOURS.LD.label),
      startTime: ldStart,
      endTime: ldEnd,
      overnight: typeof ld.overnight === 'boolean' ? ld.overnight : ldEnd <= ldStart,
    },
    TW: {
      label: clampLabel(tw.label, DEFAULT_WORK_SHIFT_HOURS.TW.label),
      startTime: twStart,
      endTime: twEnd,
      overnight: typeof tw.overnight === 'boolean' ? tw.overnight : twEnd <= twStart,
    },
    N: {
      label: clampLabel(n.label, DEFAULT_WORK_SHIFT_HOURS.N.label),
      startTime: nStart,
      endTime: nEnd,
      overnight: typeof n.overnight === 'boolean' ? n.overnight : nEnd <= nStart,
    },
    D: {
      label: clampLabel(d.label, DEFAULT_WORK_SHIFT_HOURS.D.label),
      defaultStartTime: clampTime(d.defaultStartTime, DEFAULT_WORK_SHIFT_HOURS.D.defaultStartTime),
      durationMinutes: clampDuration(d.durationMinutes, DEFAULT_WORK_SHIFT_HOURS.D.durationMinutes),
    },
    DO: {
      label: clampLabel(doCfg.label, DEFAULT_WORK_SHIFT_HOURS.DO.label),
    },
  };
}

export function buildWorkRotaEventId(profileId: string, dateISO: string): string {
  const cleanPid = profileId.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 64);
  const compactDate = dateISO.replace(/-/g, '');
  return `rota_${cleanPid}_${compactDate}`.slice(0, 128);
}

export function makeWorkBatchId(): string {
  const ts = Date.now().toString(36).slice(-5);
  const rnd = Math.random().toString(36).slice(2, 6);
  return `${ts}${rnd}`.replace(/[^a-z0-9]/gi, '').slice(0, 10);
}

export function isValidWorkShiftCode(val: unknown): val is WorkShiftCode {
  return val === 'LD' || val === 'TW' || val === 'N' || val === 'D' || val === 'DO';
}

export function encodeWorkRotaSourceTag(params: {
  code: WorkShiftCode;
  rawLabel: string;
  starred: boolean;
  versionStamp: string;
  batchId?: string;
}): string {
  const cleanSub = params.rawLabel
    .replace(/[|=]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 20);
  const cleanStamp = params.versionStamp
    .replace(/[|=]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 32);
  const cleanBatch = (params.batchId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 12);
  const starFlag = params.starred ? '1' : '0';
  const base = `work-rota|c=${params.code}|sub=${cleanSub}|star=${starFlag}|v=${cleanStamp}`;
  const full = cleanBatch ? `${base}|b=${cleanBatch}` : base;
  return full.slice(0, LIMITS.EVENT_SOURCE_TAG_MAX);
}

export function parseWorkRotaSourceTag(sourceTag: string | undefined): ParsedWorkRotaTag {
  const raw = (sourceTag || '').trim();
  if (!raw.startsWith('work-rota')) {
    return {
      isWorkRota: false,
      code: null,
      rawLabel: '',
      starred: false,
      versionStamp: '',
      batchId: '',
    };
  }
  const parts = raw.split('|').slice(1);
  let code: WorkShiftCode | null = null;
  let rawLabel = '';
  let starred = false;
  let versionStamp = '';
  let batchId = '';
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq);
    const v = part.slice(eq + 1);
    if (k === 'c' && isValidWorkShiftCode(v)) code = v;
    else if (k === 'sub') rawLabel = v;
    else if (k === 'star') starred = v === '1';
    else if (k === 'v') versionStamp = v;
    else if (k === 'b') batchId = v.trim();
  }
  return {
    isWorkRota: true,
    code,
    rawLabel,
    starred,
    versionStamp,
    batchId,
  };
}

export function isWorkRotaEvent(event: Pick<FamilyEvent, 'category' | 'sourceTag'>): boolean {
  return event.category === 'work' && event.sourceTag.startsWith('work-rota');
}

export function isWorkRotaDayOff(
  event: Pick<FamilyEvent, 'category' | 'sourceTag' | 'title'>
): boolean {
  if (event.category !== 'work') return false;
  const parsed = parseWorkRotaSourceTag(event.sourceTag);
  if (parsed.code) return parsed.code === 'DO';
  return /\(DO\)|\bDay off\b/i.test(event.title);
}

export function isWorkRotaStarred(event: Pick<FamilyEvent, 'category' | 'sourceTag'>): boolean {
  if (event.category !== 'work') return false;
  return parseWorkRotaSourceTag(event.sourceTag).starred;
}

export function getWorkShiftBadgeCode(
  event: Pick<FamilyEvent, 'category' | 'sourceTag' | 'title' | 'startTime'>
): string {
  const parsed = parseWorkRotaSourceTag(event.sourceTag);
  if (parsed.isWorkRota && parsed.code) {
    if (parsed.code === 'DO') return 'DO';
    const cleanRaw = parsed.rawLabel.trim();
    if (cleanRaw && cleanRaw.length <= 4) return cleanRaw;
    return parsed.code;
  }

  const titleMatch =
    /\((LD|TW|N|D|DO)\b/i.exec(event.title) ||
    /^(LD|TW|N|D|DO)\b/i.exec(event.title.trim());
  if (titleMatch) return titleMatch[1].toUpperCase();
  if (/\bDay\s*off\b/i.test(event.title)) return 'DO';
  if (event.startTime) return event.startTime;
  return event.title.trim().slice(0, 8) || 'Shift';
}

export function formatWorkRotaDisplayTitle(
  event: Pick<FamilyEvent, 'category' | 'sourceTag' | 'title' | 'memberIds'>,
  profileName?: string,
  opts?: { compact?: boolean; includePerson?: boolean }
): string {
  const parsed = parseWorkRotaSourceTag(event.sourceTag);
  const compact = Boolean(opts?.compact);
  const includePerson = Boolean(opts?.includePerson && profileName);

  if (parsed.isWorkRota && parsed.code === 'DO') {
    const base = compact ? 'DO' : 'Day off (DO)';
    return includePerson ? `${base} · ${profileName}` : base;
  }

  if (compact && parsed.isWorkRota && parsed.code) {
    const badge = parsed.rawLabel || parsed.code;
    return includePerson ? `${badge} · ${profileName}` : badge;
  }

  return includePerson ? `${profileName} · ${event.title}` : event.title;
}

export function calculateWorkEventDurationMinutes(
  event: Pick<FamilyEvent, 'category' | 'sourceTag' | 'title' | 'allDay' | 'startTime' | 'endTime'>,
  defaults?: WorkShiftDefaults
): number {
  if (event.category !== 'work') return 0;
  if (isWorkRotaDayOff(event) || event.allDay) return 0;
  if (PATTERNS.TIME.test(event.startTime) && PATTERNS.TIME.test(event.endTime)) {
    const startMins = hhmmToMinutes(event.startTime);
    const endMins = hhmmToMinutes(event.endTime);
    const diff = endMins > startMins ? endMins - startMins : 1440 - startMins + endMins;
    return Math.max(0, Math.min(1440, diff));
  }
  const parsed = parseWorkRotaSourceTag(event.sourceTag);
  if (parsed.code && defaults) {
    if (parsed.code === 'D') return defaults.D.durationMinutes;
    if (parsed.code === 'LD' || parsed.code === 'TW' || parsed.code === 'N') {
      const cfg = defaults[parsed.code];
      const s = hhmmToMinutes(cfg.startTime);
      const e = hhmmToMinutes(cfg.endTime);
      return e > s ? e - s : 1440 - s + e;
    }
  }
  return 0;
}

export function formatWorkDurationCompact(totalMinutes: number): string {
  if (totalMinutes <= 0) return '0h';
  const hours = Math.round((totalMinutes / 60) * 10) / 10;
  return `${hours}h`;
}

export interface WorkImportBatchSummary {
  batchKey: string;
  batchId: string;
  versionStamp: string;
  label: string;
  profileIds: string[];
  eventIds: string[];
  minDate: string;
  maxDate: string;
  count: number;
}

export function collectWorkImportBatches(
  events: FamilyEvent[],
  profileMap?: Map<string, { name: string }>
): WorkImportBatchSummary[] {
  const groups = new Map<
    string,
    {
      batchId: string;
      versionStamp: string;
      profileIds: Set<string>;
      eventIds: string[];
      minDate: string;
      maxDate: string;
    }
  >();

  for (const ev of events) {
    if (!isWorkRotaEvent(ev)) continue;
    const parsed = parseWorkRotaSourceTag(ev.sourceTag);
    const key = parsed.batchId
      ? `b:${parsed.batchId}`
      : parsed.versionStamp
        ? `v:${parsed.versionStamp}`
        : 'legacy';
    let group = groups.get(key);
    if (!group) {
      group = {
        batchId: parsed.batchId,
        versionStamp: parsed.versionStamp,
        profileIds: new Set<string>(),
        eventIds: [],
        minDate: ev.startDate,
        maxDate: ev.startDate,
      };
      groups.set(key, group);
    }
    for (const pid of ev.memberIds) group.profileIds.add(pid);
    group.eventIds.push(ev.id);
    if (ev.startDate < group.minDate) group.minDate = ev.startDate;
    if (ev.startDate > group.maxDate) group.maxDate = ev.startDate;
  }

  const list: WorkImportBatchSummary[] = [];
  for (const [batchKey, g] of groups.entries()) {
    const names = Array.from(g.profileIds)
      .map((id) => profileMap?.get(id)?.name)
      .filter(Boolean);
    const who = names.length > 0 ? names.join(', ') : 'Work';
    const stampPart = g.versionStamp ? ` · ${g.versionStamp}` : '';
    const label = `${who}${stampPart} (${g.eventIds.length} ${
      g.eventIds.length === 1 ? 'shift' : 'shifts'
    })`;
    list.push({
      batchKey,
      batchId: g.batchId,
      versionStamp: g.versionStamp,
      label,
      profileIds: Array.from(g.profileIds),
      eventIds: g.eventIds,
      minDate: g.minDate,
      maxDate: g.maxDate,
      count: g.eventIds.length,
    });
  }

  return list.sort((a, b) => {
    if (a.batchId && b.batchId && a.batchId !== b.batchId) {
      return b.batchId.localeCompare(a.batchId);
    }
    if (a.batchId && !b.batchId) return -1;
    if (!a.batchId && b.batchId) return 1;
    return b.maxDate.localeCompare(a.maxDate);
  });
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function minutesToHHMM(totalMinutes: number): string {
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addMinutesHHMM(
  startHHMM: string,
  durationMinutes: number
): { endTime: string; overnight: boolean } {
  const startMins = hhmmToMinutes(startHHMM);
  const rawEnd = startMins + durationMinutes;
  return {
    endTime: minutesToHHMM(rawEnd),
    overnight: rawEnd >= 1440,
  };
}

export function computeShiftWindow(
  params: {
    code: WorkShiftCode;
    rawLabel: string;
    printedStartTime: string;
    starred: boolean;
    supersededCode: WorkShiftCode | '';
    supersededRawLabel: string;
    lastUpdatedStamp: string;
  },
  defaults: WorkShiftDefaults
): ComputedShiftWindow {
  const cleanSub = params.rawLabel.trim();
  const codeTag = cleanSub || params.code;

  if (params.code === 'DO') {
    const label = defaults.DO.label || 'Day Off';
    const notesParts: string[] = [];
    if (params.supersededRawLabel || params.supersededCode) {
      notesParts.push(`Updated from ${params.supersededRawLabel || params.supersededCode}`);
    }
    if (params.lastUpdatedStamp) {
      notesParts.push(`Rota version: ${params.lastUpdatedStamp}`);
    }
    return {
      allDay: true,
      startTime: '',
      endTime: '',
      overnight: false,
      title: `${label} (DO)`.slice(0, LIMITS.EVENT_TITLE_MAX),
      notes: notesParts.join(' · ').slice(0, LIMITS.EVENT_NOTES_MAX),
    };
  }

  let startTime = '';
  let endTime = '';
  let overnight = false;
  let title = '';

  if (params.code === 'D') {
    startTime = PATTERNS.TIME.test(params.printedStartTime)
      ? params.printedStartTime
      : defaults.D.defaultStartTime;
    const calc = addMinutesHHMM(startTime, defaults.D.durationMinutes);
    endTime = calc.endTime;
    overnight = calc.overnight;
    title = `${defaults.D.label} (D ${startTime})`;
  } else {
    const cfg = defaults[params.code];
    const hasPrinted = PATTERNS.TIME.test(params.printedStartTime);
    if (hasPrinted) {
      startTime = params.printedStartTime;
      const defaultDuration =
        ((hhmmToMinutes(cfg.endTime) - hhmmToMinutes(cfg.startTime) + 1440) % 1440) || 480;
      const calc = addMinutesHHMM(startTime, defaultDuration);
      endTime = calc.endTime;
      overnight = calc.overnight;
    } else {
      startTime = cfg.startTime;
      endTime = cfg.endTime;
      overnight = cfg.overnight || cfg.endTime <= cfg.startTime;
    }
    title = `${cfg.label} (${codeTag})`;
  }

  const notesParts: string[] = [];
  if (overnight && endTime) {
    notesParts.push(`Overnight shift (finishes ${endTime} next morning)`);
  }
  if (params.starred) {
    notesParts.push(
      params.supersededRawLabel || params.supersededCode
        ? `Updated ★ from ${params.supersededRawLabel || params.supersededCode}`
        : 'Updated shift (★ on rota)'
    );
  }
  if (params.lastUpdatedStamp) {
    notesParts.push(`Rota updated: ${params.lastUpdatedStamp}`);
  }

  return {
    allDay: false,
    startTime,
    endTime,
    overnight,
    title: title.slice(0, LIMITS.EVENT_TITLE_MAX),
    notes: notesParts.join(' · ').slice(0, LIMITS.EVENT_NOTES_MAX),
  };
}

function findMatchingExistingEvent(
  events: FamilyEvent[],
  profileId: string,
  dateISO: string
): FamilyEvent | null {
  const deterministicId = buildWorkRotaEventId(profileId, dateISO);
  const byId = events.find((ev) => ev.id === deterministicId);
  if (byId) return byId;

  return (
    events.find(
      (ev) =>
        ev.category === 'work' &&
        ev.startDate === dateISO &&
        (ev.memberIds.length === 0 || ev.memberIds.includes(profileId))
    ) || null
  );
}

function summarizeExistingEvent(ev: FamilyEvent): string {
  const parsed = parseWorkRotaSourceTag(ev.sourceTag);
  const label = parsed.rawLabel || parsed.code || ev.title;
  if (ev.allDay || !ev.startTime) {
    return `${label} (All day)`;
  }
  return ev.endTime ? `${label} (${ev.startTime}–${ev.endTime})` : `${label} (${ev.startTime})`;
}

export function classifyWorkRotaDiffs(params: {
  entries: WorkRotaScanEntry[];
  existingEvents: FamilyEvent[];
  defaults: WorkShiftDefaults;
  profileId: string;
  lastUpdatedStamp: string;
}): {
  items: StagedWorkRotaDiffItem[];
  dropped: DroppedWorkRotaEvent[];
} {
  const items: StagedWorkRotaDiffItem[] = [];
  const sorted = [...params.entries].sort((a, b) => a.date.localeCompare(b.date));
  const seenDates = new Set<string>();

  for (const entry of sorted) {
    if (!PATTERNS.DATE.test(entry.date) || seenDates.has(entry.date)) continue;
    seenDates.add(entry.date);

    const existing = findMatchingExistingEvent(params.existingEvents, params.profileId, entry.date);
    const computed = computeShiftWindow(
      {
        code: entry.code,
        rawLabel: entry.rawLabel,
        printedStartTime: entry.startTime,
        starred: entry.starred,
        supersededCode: entry.supersededCode,
        supersededRawLabel: entry.supersededRawLabel,
        lastUpdatedStamp: params.lastUpdatedStamp,
      },
      params.defaults
    );

    let status: RotaDiffStatus = 'new';
    let previousSummary = '';

    if (existing) {
      previousSummary = summarizeExistingEvent(existing);
      const existingParsed = parseWorkRotaSourceTag(existing.sourceTag);
      const sameCore =
        existing.title === computed.title &&
        existing.allDay === computed.allDay &&
        existing.startTime === computed.startTime &&
        existing.endTime === computed.endTime &&
        existingParsed.code === entry.code;

      const cleanVersion = params.lastUpdatedStamp
        .replace(/[|=]/g, ' ')
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, 32);
      const sameStarVersion =
        !entry.starred ||
        (existingParsed.starred &&
          (!cleanVersion || existingParsed.versionStamp === cleanVersion));

      if (sameCore && sameStarVersion) {
        status = 'unchanged';
      } else if (entry.starred) {
        status = 'updated_star';
      } else {
        status = 'changed';
      }
    } else if (entry.starred && (entry.supersededCode || entry.supersededRawLabel)) {
      status = 'updated_star';
      previousSummary = entry.supersededRawLabel || entry.supersededCode;
    }

    items.push({
      date: entry.date,
      code: entry.code,
      rawLabel: entry.rawLabel || entry.code,
      printedStartTime: entry.startTime,
      startTime: computed.startTime,
      endTime: computed.endTime,
      allDay: computed.allDay,
      overnight: computed.overnight,
      starred: entry.starred,
      supersededCode: entry.supersededCode,
      supersededRawLabel: entry.supersededRawLabel,
      status,
      selected: status !== 'unchanged',
      existingEvent: existing,
      previousSummary,
      title: computed.title,
      notes: computed.notes,
    });
  }

  const dropped: DroppedWorkRotaEvent[] = [];
  if (sorted.length > 0) {
    const minDate = sorted[0].date;
    const maxDate = sorted[sorted.length - 1].date;
    for (const ev of params.existingEvents) {
      if (!isWorkRotaEvent(ev)) continue;
      if (!ev.memberIds.includes(params.profileId)) continue;
      if (ev.startDate >= minDate && ev.startDate <= maxDate && !seenDates.has(ev.startDate)) {
        dropped.push({
          event: ev,
          selectedToRemove: false,
        });
      }
    }
    dropped.sort((a, b) => a.event.startDate.localeCompare(b.event.startDate));
  }

  return { items, dropped };
}

export function recomputeDiffItemWithDefaults(
  item: StagedWorkRotaDiffItem,
  defaults: WorkShiftDefaults,
  lastUpdatedStamp: string
): StagedWorkRotaDiffItem {
  const computed = computeShiftWindow(
    {
      code: item.code,
      rawLabel: item.rawLabel,
      printedStartTime: item.printedStartTime,
      starred: item.starred,
      supersededCode: item.supersededCode,
      supersededRawLabel: item.supersededRawLabel,
      lastUpdatedStamp,
    },
    defaults
  );

  let status: RotaDiffStatus = item.existingEvent ? 'changed' : 'new';
  if (item.existingEvent) {
    const existingParsed = parseWorkRotaSourceTag(item.existingEvent.sourceTag);
    const sameCore =
      item.existingEvent.title === computed.title &&
      item.existingEvent.allDay === computed.allDay &&
      item.existingEvent.startTime === computed.startTime &&
      item.existingEvent.endTime === computed.endTime &&
      existingParsed.code === item.code;
    if (sameCore && !item.starred) {
      status = 'unchanged';
    } else if (item.starred) {
      status = 'updated_star';
    }
  } else if (item.starred && (item.supersededCode || item.supersededRawLabel)) {
    status = 'updated_star';
  }

  return {
    ...item,
    startTime: computed.startTime,
    endTime: computed.endTime,
    allDay: computed.allDay,
    overnight: computed.overnight,
    title: computed.title,
    notes: computed.notes,
    status,
    selected: status !== 'unchanged' ? true : item.selected,
  };
}

/**
 * Prepares a rota screenshot for Gemini Vision scanning: caps longest edge at 1600px
 * and compresses resized uploads at 0.82 JPEG quality so dense shift tables stay sharp.
 */
export async function prepareRotaScreenshotForScan(file: File): Promise<{
  mimeType: string;
  dataBase64: string;
  previewUrl: string;
}> {
  const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (!allowedMimes.has(file.type)) {
    throw new Error('Please upload a PNG, JPG, or WebP screenshot of the work rota.');
  }

  return compressImageFileForScan(file, 'dense', { maxPassthroughBytes: 1_200_000 });
}
