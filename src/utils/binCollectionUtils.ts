import {
  PATTERNS,
  type BinCollectionKind,
  type BinCollectionOccurrence,
  type BinScheduleCacheDoc,
  type BridgendLookupResult,
  type BridgendServiceRecord,
  type BridgendServiceStream,
  type FamilyEvent,
  type HouseholdBinSettings,
} from '../types';
import { Capacitor } from '@capacitor/core';
import { resolveApiUrl } from './apiClient';
import { addDaysISO, diffDaysISO, getTodayISO } from './dateUtils';
import {
  FetchTimeoutError,
  OfflineError,
  fetchWithTimeout,
  isNavigatorOffline,
} from './fetchUtils';

export const DEFAULT_BRIDGEND_PROPERTY_ID = '100100490265';
export const BRIDGEND_PORTAL_ORIGIN = 'https://bridgendportal.azurewebsites.net';
export const BRIDGEND_ALL_BINS_REFERENCE_ISO = '2026-12-18'; // Confirmed Friday "all bins" week

export const BIN_SCHEDULE_DOC_ID = 'bridgend';
export const BIN_EVENT_ID_PREFIX = 'bin_bc_';
export const BIN_EVENT_TAG_PREFIX = 'bin:bridgend:';
export const BIN_REMINDER_ID = 'bin_bridgend_next';

export const BIN_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const BIN_STORAGE_KEY_PREFIX = 'rememberthings_bin_schedule_v1_';

export function buildDefaultBinSettings(): HouseholdBinSettings {
  return {
    provider: 'bridgend',
    propertyId: DEFAULT_BRIDGEND_PROPERTY_ID,
    postcode: '',
    house: '',
    address: '',
    autoSync: true,
    lastSyncedAt: '',
    lastStatus: '',
    lastDiagnosticCode: '',
    lastError: '',
  };
}

export function normalizeBinSettings(raw: unknown): HouseholdBinSettings {
  const defaults = buildDefaultBinSettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;
  const propId =
    typeof obj.propertyId === 'string' && /^[0-9]{6,16}$/.test(obj.propertyId.trim())
      ? obj.propertyId.trim()
      : defaults.propertyId;
  return {
    provider: 'bridgend',
    propertyId: propId,
    postcode: typeof obj.postcode === 'string' ? obj.postcode.trim().toUpperCase().slice(0, 20) : '',
    house: typeof obj.house === 'string' ? obj.house.trim().slice(0, 60) : '',
    address: typeof obj.address === 'string' ? obj.address.trim().slice(0, 180) : '',
    autoSync: obj.autoSync === undefined ? true : Boolean(obj.autoSync),
    lastSyncedAt: typeof obj.lastSyncedAt === 'string' ? obj.lastSyncedAt.slice(0, 40) : '',
    lastStatus: typeof obj.lastStatus === 'string' ? obj.lastStatus.slice(0, 32) : '',
    lastDiagnosticCode:
      typeof obj.lastDiagnosticCode === 'string' ? obj.lastDiagnosticCode.slice(0, 64) : '',
    lastError: typeof obj.lastError === 'string' ? obj.lastError.slice(0, 240) : '',
  };
}

export function isBinCollectionEvent(
  event: Pick<FamilyEvent, 'id' | 'sourceTag'> | null | undefined
): boolean {
  if (!event) return false;
  if (typeof event.sourceTag === 'string' && event.sourceTag.startsWith(BIN_EVENT_TAG_PREFIX)) {
    return true;
  }
  return typeof event.id === 'string' && event.id.startsWith(BIN_EVENT_ID_PREFIX);
}

export function getBinCollectionKind(
  event: Pick<FamilyEvent, 'id' | 'sourceTag' | 'title'> | null | undefined
): BinCollectionKind | null {
  if (!isBinCollectionEvent(event)) return null;
  const tag = (event?.sourceTag || '').toLowerCase();
  if (tag.startsWith(`${BIN_EVENT_TAG_PREFIX}all`)) return 'all_bins';
  if (tag.startsWith(`${BIN_EVENT_TAG_PREFIX}recycling`)) return 'recycling';
  const title = (event?.title || '').toLowerCase();
  if (/all\s*bins|refuse|black\s*bag|rubbish/.test(title)) return 'all_bins';
  return 'recycling';
}

export function encodeBinEventSourceTag(kind: BinCollectionKind, propertyId: string): string {
  const kindKey = kind === 'all_bins' ? 'all' : 'recycling';
  return `${BIN_EVENT_TAG_PREFIX}${kindKey}:${propertyId}`.slice(0, 120);
}

export function buildBinEventId(propertyId: string, dateISO: string): string {
  const cleanProp = (propertyId || DEFAULT_BRIDGEND_PROPERTY_ID).replace(/[^0-9]/g, '') || DEFAULT_BRIDGEND_PROPERTY_ID;
  const compactDate = dateISO.replace(/[^0-9]/g, '');
  return `${BIN_EVENT_ID_PREFIX}${cleanProp}_${compactDate}`.slice(0, 128);
}

export function formatBinCollectionTitle(kind: BinCollectionKind): string {
  return kind === 'all_bins' ? 'All bins (Recycling & Refuse)' : 'Recycling collection';
}

export function formatBinShortLabel(kind: BinCollectionKind): string {
  return kind === 'all_bins' ? 'All bins' : 'Recycling';
}

function isNearDateWindow(candidateISO: string, portalDates: string[]): string | null {
  let bestDate: string | null = null;
  let bestAbsDelta = Infinity;
  for (const pd of portalDates) {
    if (!PATTERNS.DATE.test(pd)) continue;
    const delta = diffDaysISO(candidateISO, pd); // pd - candidateISO
    if (delta >= -3 && delta <= 3 && Math.abs(delta) < bestAbsDelta) {
      bestAbsDelta = Math.abs(delta);
      bestDate = pd;
    }
  }
  return bestDate;
}

function pickRegularWeekdayAnchor(
  service: BridgendServiceRecord | undefined,
  fallbackISO: string
): string {
  if (!service) return fallbackISO;
  const last = service.lastServiceDate;
  if (PATTERNS.DATE.test(last)) {
    const [y, m, d] = last.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (dow >= 1 && dow <= 5) {
      return last;
    }
  }
  const next = service.nextServiceDate;
  if (PATTERNS.DATE.test(next)) {
    const [y, m, d] = next.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (dow >= 1 && dow <= 5) {
      return next;
    }
  }
  return fallbackISO;
}

/**
 * Projects Bridgend collection dates using live portal Last/Next Service dates
 * combined with the Bridgend schedule cadence:
 * - Recycling collection: every week
 * - All bins (Recycling + Refuse Sacks): every other week (anchored to confirmed refuse week e.g. Fri 18 Dec 2026)
 * Preserves bank-holiday date shifts reported by the portal (e.g. Sun 27 Dec & Sun 3 Jan)
 * without emitting an extra collection on the normal weekday in that shifted week.
 */
export function projectBridgendCollections(
  services: BridgendServiceRecord[],
  fromISO: string = getTodayISO(),
  weeksAhead = 10
): BinCollectionOccurrence[] {
  if (!Array.isArray(services) || services.length === 0) return [];
  const startWindow = PATTERNS.DATE.test(fromISO) ? fromISO : getTodayISO();
  const endWindow = addDaysISO(startWindow, Math.max(2, weeksAhead) * 7);

  const recyclingSvc = services.find((s) => s.stream === 'recycling');
  const refuseSvc = services.find((s) => s.stream === 'refuse');

  const recyclingPortalDates = [
    recyclingSvc?.lastServiceDate || '',
    recyclingSvc?.nextServiceDate || '',
  ].filter((d) => PATTERNS.DATE.test(d));

  const refusePortalDates = [
    refuseSvc?.lastServiceDate || '',
    refuseSvc?.nextServiceDate || '',
  ].filter((d) => PATTERNS.DATE.test(d));

  const refuseRegularAnchor = pickRegularWeekdayAnchor(
    refuseSvc,
    BRIDGEND_ALL_BINS_REFERENCE_ISO
  );
  const recyclingRegularAnchor = pickRegularWeekdayAnchor(
    recyclingSvc,
    refuseRegularAnchor
  );

  const confirmedSet = new Set<string>([...recyclingPortalDates, ...refusePortalDates]);
  const allPortalDates = Array.from(confirmedSet);
  const streamMap = new Map<string, Set<BridgendServiceStream>>();
  const markStream = (dateISO: string, stream: BridgendServiceStream) => {
    if (!PATTERNS.DATE.test(dateISO)) return;
    let set = streamMap.get(dateISO);
    if (!set) {
      set = new Set<BridgendServiceStream>();
      streamMap.set(dateISO, set);
    }
    set.add(stream);
  };

  // Seed exact portal dates first
  for (const pd of recyclingPortalDates) {
    markStream(pd, 'recycling');
  }
  for (const pd of refusePortalDates) {
    markStream(pd, 'refuse');
    markStream(pd, 'recycling'); // Weekly recycling also falls on refuse week
  }

  // Project weekly recycling (reusing any bank-holiday shifted portal date in that week)
  const weekDiffStart = Math.floor(diffDaysISO(recyclingRegularAnchor, startWindow) / 7) - 1;
  const weekDiffEnd = Math.ceil(diffDaysISO(recyclingRegularAnchor, endWindow) / 7) + 1;
  for (let w = weekDiffStart; w <= weekDiffEnd; w++) {
    const candidate = addDaysISO(recyclingRegularAnchor, w * 7);
    const shifted = isNearDateWindow(candidate, allPortalDates);
    const resolved = shifted || candidate;
    markStream(resolved, 'recycling');
  }

  // Project fortnightly refuse (all bins)
  const fortnightDiffStart = Math.floor(diffDaysISO(refuseRegularAnchor, startWindow) / 14) - 1;
  const fortnightDiffEnd = Math.ceil(diffDaysISO(refuseRegularAnchor, endWindow) / 14) + 1;
  for (let k = fortnightDiffStart; k <= fortnightDiffEnd; k++) {
    const candidate = addDaysISO(refuseRegularAnchor, k * 14);
    const shifted = isNearDateWindow(candidate, [...refusePortalDates, ...recyclingPortalDates]);
    const resolved = shifted || candidate;
    markStream(resolved, 'refuse');
    markStream(resolved, 'recycling');
  }

  const out: BinCollectionOccurrence[] = [];
  const sortedDates = Array.from(streamMap.keys()).sort();
  for (const dateISO of sortedDates) {
    if (dateISO < startWindow || dateISO > endWindow) continue;
    const streams = Array.from(streamMap.get(dateISO) || []);
    const hasRefuse = streams.includes('refuse');
    const kind: BinCollectionKind = hasRefuse ? 'all_bins' : 'recycling';
    const isPortalConfirmed = confirmedSet.has(dateISO);
    const note = isPortalConfirmed
      ? kind === 'all_bins'
        ? 'Confirmed by Bridgend portal · Put out recycling and refuse sacks.'
        : 'Confirmed by Bridgend portal · Put out recycling containers.'
      : kind === 'all_bins'
        ? 'Scheduled all-bins week (every 2 weeks) · Recycling & refuse sacks.'
        : 'Scheduled weekly recycling collection.';

    out.push({
      date: dateISO,
      kind,
      title: formatBinCollectionTitle(kind),
      streams,
      isPortalConfirmed,
      note,
    });
  }

  return out;
}

export function sanitizeServicesList(raw: unknown): BridgendServiceRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: BridgendServiceRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 120) : '';
    if (!name) continue;
    const streamRaw = typeof rec.stream === 'string' ? rec.stream : 'other';
    const stream: BridgendServiceStream =
      streamRaw === 'recycling' ||
      streamRaw === 'refuse' ||
      streamRaw === 'food' ||
      streamRaw === 'garden'
        ? streamRaw
        : 'other';
    out.push({
      serviceId: typeof rec.serviceId === 'string' ? rec.serviceId.slice(0, 24) : '',
      name,
      stream,
      schedule: typeof rec.schedule === 'string' ? rec.schedule.trim().slice(0, 120) : '',
      lastServiceDate:
        typeof rec.lastServiceDate === 'string' && PATTERNS.DATE.test(rec.lastServiceDate)
          ? rec.lastServiceDate
          : '',
      nextServiceDate:
        typeof rec.nextServiceDate === 'string' && PATTERNS.DATE.test(rec.nextServiceDate)
          ? rec.nextServiceDate
          : '',
    });
    if (out.length >= 12) break;
  }
  return out;
}

export function readBinScheduleCache(householdId: string): BinScheduleCacheDoc | null {
  if (typeof window === 'undefined' || !householdId) return null;
  try {
    const raw = window.localStorage.getItem(`${BIN_STORAGE_KEY_PREFIX}${householdId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BinScheduleCacheDoc> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const services = sanitizeServicesList(parsed.services);
    if (services.length === 0) return null;
    return {
      id: BIN_SCHEDULE_DOC_ID,
      householdId,
      provider: 'bridgend',
      propertyId:
        typeof parsed.propertyId === 'string' && parsed.propertyId
          ? parsed.propertyId
          : DEFAULT_BRIDGEND_PROPERTY_ID,
      postcode: typeof parsed.postcode === 'string' ? parsed.postcode : '',
      house: typeof parsed.house === 'string' ? parsed.house : '',
      address: typeof parsed.address === 'string' ? parsed.address : '',
      portalUrl:
        typeof parsed.portalUrl === 'string' && PATTERNS.HTTP_URL.test(parsed.portalUrl)
          ? parsed.portalUrl
          : `${BRIDGEND_PORTAL_ORIGIN}/property/${DEFAULT_BRIDGEND_PROPERTY_ID}`,
      fetchedAt: typeof parsed.fetchedAt === 'string' ? parsed.fetchedAt : '',
      lastStatus: typeof parsed.lastStatus === 'string' ? parsed.lastStatus : 'ok',
      lastDiagnosticCode:
        typeof parsed.lastDiagnosticCode === 'string' ? parsed.lastDiagnosticCode : '',
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : '',
      services,
      occurrences: projectBridgendCollections(services),
      updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : '',
    };
  } catch {
    return null;
  }
}

export function writeBinScheduleCache(householdId: string, docData: BinScheduleCacheDoc): void {
  if (typeof window === 'undefined' || !householdId) return;
  try {
    window.localStorage.setItem(
      `${BIN_STORAGE_KEY_PREFIX}${householdId}`,
      JSON.stringify(docData)
    );
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchBridgendBinCollection(params: {
  propertyId?: string;
  postcode?: string;
  house?: string;
}): Promise<BridgendLookupResult> {
  const cleanProp = (params.propertyId || '').trim();
  const cleanPostcode = (params.postcode || '').trim().toUpperCase();
  const cleanHouse = (params.house || '').trim();

  const body: Record<string, string> = {};
  if (cleanProp) body.propertyId = cleanProp;
  if (cleanPostcode) body.postcode = cleanPostcode;
  if (cleanHouse) body.house = cleanHouse;

  const fallbackProp = cleanProp || DEFAULT_BRIDGEND_PROPERTY_ID;
  const fallbackPortalUrl = `${BRIDGEND_PORTAL_ORIGIN}/property/${encodeURIComponent(fallbackProp)}`;

  const queryStr = new URLSearchParams(body).toString();
  const resolvedPostUrl = resolveApiUrl('/api/bin-collection');
  const resolvedGetUrl = `${resolvedPostUrl}${queryStr ? `?${queryStr}` : ''}`;
  const sameOriginGetUrl = `/api/bin-collection${queryStr ? `?${queryStr}` : ''}`;

  const attemptFetch = async (
    url: string,
    init: RequestInit
  ): Promise<{ resp: Response; data: Partial<BridgendLookupResult> | null }> => {
    const resp = await fetchWithTimeout(url, init, 15_000);
    const rawText = await resp.text();
    let data: Partial<BridgendLookupResult> | null = null;
    try {
      data = rawText ? (JSON.parse(rawText) as Partial<BridgendLookupResult>) : null;
    } catch {
      data = null;
    }
    return { resp, data };
  };

  try {
    let resp: Response;
    let data: Partial<BridgendLookupResult> | null = null;

    const attempts: Array<{ url: string; init: RequestInit }> = [
      {
        url: resolvedPostUrl,
        init: {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body),
        },
      },
      {
        url: !Capacitor.isNativePlatform() ? sameOriginGetUrl : resolvedGetUrl,
        init: {
          method: 'GET',
          headers: { Accept: 'application/json' },
        },
      },
    ];

    let lastErr: unknown = null;
    let lastAttemptResult: { resp: Response; data: Partial<BridgendLookupResult> | null } | null = null;

    for (let i = 0; i < attempts.length; i++) {
      try {
        const res = await attemptFetch(attempts[i].url, attempts[i].init);
        lastAttemptResult = res;
        // If server returned structured JSON (even 4xx/502 portal diagnostic), return immediately
        if (res.data && typeof res.data === 'object') {
          resp = res.resp;
          data = res.data;
          lastErr = null;
          break;
        }
        // Unreadable HTML proxy response (e.g. 502/503 during restart) -> brief pause then fallback
        if (i < attempts.length - 1 && !isNavigatorOffline()) {
          await new Promise((r) => setTimeout(r, 650));
          continue;
        }
      } catch (err) {
        lastErr = err;
        if (err instanceof OfflineError || isNavigatorOffline()) {
          throw err;
        }
        if (i < attempts.length - 1) {
          await new Promise((r) => setTimeout(r, 650));
          continue;
        }
      }
    }

    if (lastErr) {
      throw lastErr;
    }

    if (!lastAttemptResult) {
      throw new Error('No response received from bin lookup server');
    }
    resp = lastAttemptResult.resp;
    data = lastAttemptResult.data;

    if (!data || typeof data !== 'object') {
      return {
        ok: false,
        status: 'error',
        diagnosticCode: `INVALID_SERVER_RESPONSE_HTTP_${resp.status}`,
        message: `Server returned an unreadable response (HTTP ${resp.status}).`,
        httpStatus: resp.status,
        portalUrl: fallbackPortalUrl,
        propertyId: fallbackProp,
        address: '',
        postcode: cleanPostcode,
        house: cleanHouse,
        fetchedAt: new Date().toISOString(),
        cached: false,
        services: [],
        candidates: [],
      };
    }

    const services = sanitizeServicesList(data.services);
    const candidates = Array.isArray(data.candidates)
      ? data.candidates.filter(
          (c): c is { propertyId: string; address: string } =>
            Boolean(c) && typeof c.propertyId === 'string' && typeof c.address === 'string'
        )
      : [];

    return {
      ok: Boolean(data.ok),
      status: (data.status as BridgendLookupResult['status']) || (data.ok ? 'ok' : 'error'),
      diagnosticCode: typeof data.diagnosticCode === 'string' ? data.diagnosticCode : 'UNKNOWN',
      message:
        typeof data.message === 'string' && data.message
          ? data.message
          : data.ok
            ? 'Bin collection schedule updated.'
            : 'Could not look up Bridgend bin dates.',
      httpStatus: typeof data.httpStatus === 'number' ? data.httpStatus : resp.status,
      portalUrl:
        typeof data.portalUrl === 'string' && PATTERNS.HTTP_URL.test(data.portalUrl)
          ? data.portalUrl
          : fallbackPortalUrl,
      propertyId: typeof data.propertyId === 'string' ? data.propertyId : fallbackProp,
      address: typeof data.address === 'string' ? data.address : '',
      postcode: typeof data.postcode === 'string' ? data.postcode : cleanPostcode,
      house: typeof data.house === 'string' ? data.house : cleanHouse,
      fetchedAt: typeof data.fetchedAt === 'string' ? data.fetchedAt : new Date().toISOString(),
      cached: Boolean(data.cached),
      services,
      candidates,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isOffline = err instanceof OfflineError || isNavigatorOffline();
    const isTimeout = err instanceof FetchTimeoutError || /timeout|abort/i.test(msg);
    const safeReason = msg.replace(/\s+/g, ' ').trim().slice(0, 80);

    return {
      ok: false,
      status: 'error',
      diagnosticCode: isOffline
        ? 'CLIENT_OFFLINE'
        : isTimeout
          ? 'CLIENT_TIMEOUT'
          : 'CLIENT_NETWORK_ERROR',
      message: isOffline
        ? 'You appear to be offline. Using any cached collection dates.'
        : isTimeout
          ? 'Bin lookup timed out. Cached collection dates will continue to display offline.'
          : `Could not reach the bin lookup server${safeReason ? ` (${safeReason})` : ''}. Using any cached collection dates.`,
      portalUrl: fallbackPortalUrl,
      propertyId: fallbackProp,
      address: '',
      postcode: cleanPostcode,
      house: cleanHouse,
      fetchedAt: new Date().toISOString(),
      cached: false,
      services: [],
      candidates: [],
    };
  }
}
