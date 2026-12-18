import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

type BankHolidayDivision = 'england-and-wales' | 'scotland' | 'northern-ireland';
type CouncilSourceMode = 'official-page' | 'official-page-parsed' | 'web-search' | 'pasted-text' | 'manual-assist';

const ALLOWED_DIVISIONS = new Set<string>(['england-and-wales', 'scotland', 'northern-ireland']);
const ALLOWED_YEARS = new Set<string>(['2025-2026', '2026-2027', '2027-2028']);
const ALLOWED_SCAN_MIMES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const SAFE_QUERY_RE = /^[a-zA-Z0-9\s,'&.\-()]{2,80}$/;
const UK_POSTCODE_RE = /^[A-Z]{1,2}[0-9][A-Z0-9]?\s*[0-9][A-Z]{2}$/i;
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const HTTP_URL_RE = /^https?:\/\/.+/i;
const OFFICIAL_GOV_HOST_RE = /\.(gov\.uk|gov\.scot|gov\.wales)$/i;
const EXCLUDED_GOV_HOSTS = new Set<string>([
  'gov.uk',
  'www.gov.uk',
  'nationalarchives.gov.uk',
  'www.nationalarchives.gov.uk',
  'webarchive.nationalarchives.gov.uk',
  'legislation.gov.uk',
  'www.legislation.gov.uk',
  'assets.publishing.service.gov.uk',
  'www.publishing.service.gov.uk',
]);

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_COUNCIL_HTML_BYTES = 1_500_000;
const MAX_SCAN_BASE64_CHARS = 11_200_000;
const MAX_SCAN_RAW_BYTES = 8_200_000;
const MAX_PASTE_TEXT_CHARS = 40_000;

interface BankHolidayItem {
  title: string;
  date: string;
  notes: string;
  bunting: boolean;
}

interface CouncilHolidaySuggestion {
  title: string;
  startDate: string;
  endDate: string;
  category: 'school_holiday' | 'inset';
  note: string;
}

interface GroundingSource {
  title: string;
  url: string;
}

interface CouncilLookupResult {
  status: 'ok' | 'manual_assist';
  sourceMode: CouncilSourceMode;
  councilName: string;
  officialUrl: string;
  resolvedViaPostcode: boolean;
  postcode: string;
  district: string;
  county: string;
  country: string;
  suggestedDivision: BankHolidayDivision;
  academicYear: string;
  summaryNote: string;
  message?: string;
  holidays: CouncilHolidaySuggestion[];
  sources: GroundingSource[];
  cached: boolean;
}

interface OCRScanPayload {
  title: string;
  startDate: string;
  letterDate: string;
  letterCategory: 'appointment' | 'clinical' | 'result' | 'referral' | 'discharge' | 'other';
  startTime: string;
  endTime: string;
  hospital: string;
  department: string;
  location: string;
  clinician: string;
  patientName: string;
  referenceNumber: string;
  contactPhone: string;
  checklist: string[];
  notes: string;
  extractedSummary: string;
  searchableText?: string;
  confidenceNote: string;
}

// Verified GOV.UK fallback dataset (used only if live gov.uk fetch fails offline)
const FALLBACK_BANK_HOLIDAYS: Record<BankHolidayDivision, BankHolidayItem[]> = {
  'england-and-wales': [
    { title: "New Year's Day", date: '2026-01-01', notes: '', bunting: true },
    { title: 'Good Friday', date: '2026-04-03', notes: '', bunting: false },
    { title: 'Easter Monday', date: '2026-04-06', notes: '', bunting: true },
    { title: 'Early May bank holiday', date: '2026-05-04', notes: '', bunting: true },
    { title: 'Spring bank holiday', date: '2026-05-25', notes: '', bunting: true },
    { title: 'Summer bank holiday', date: '2026-08-31', notes: '', bunting: true },
    { title: 'Christmas Day', date: '2026-12-25', notes: '', bunting: true },
    { title: 'Boxing Day', date: '2026-12-28', notes: 'Substitute day', bunting: true },
    { title: "New Year's Day", date: '2027-01-01', notes: '', bunting: true },
    { title: 'Good Friday', date: '2027-03-26', notes: '', bunting: false },
    { title: 'Easter Monday', date: '2027-03-29', notes: '', bunting: true },
    { title: 'Early May bank holiday', date: '2027-05-03', notes: '', bunting: true },
    { title: 'Spring bank holiday', date: '2027-05-31', notes: '', bunting: true },
    { title: 'Summer bank holiday', date: '2027-08-30', notes: '', bunting: true },
    { title: 'Christmas Day', date: '2027-12-27', notes: 'Substitute day', bunting: true },
    { title: 'Boxing Day', date: '2027-12-28', notes: 'Substitute day', bunting: true },
    { title: "New Year's Day", date: '2028-01-03', notes: 'Substitute day', bunting: true },
  ],
  scotland: [
    { title: "New Year's Day", date: '2026-01-01', notes: '', bunting: true },
    { title: '2nd January', date: '2026-01-02', notes: '', bunting: true },
    { title: 'Good Friday', date: '2026-04-03', notes: '', bunting: false },
    { title: 'Early May bank holiday', date: '2026-05-04', notes: '', bunting: true },
    { title: 'Spring bank holiday', date: '2026-05-25', notes: '', bunting: true },
    { title: 'Summer bank holiday', date: '2026-08-03', notes: '', bunting: true },
    { title: "St Andrew's Day", date: '2026-11-30', notes: '', bunting: true },
    { title: 'Christmas Day', date: '2026-12-25', notes: '', bunting: true },
    { title: 'Boxing Day', date: '2026-12-28', notes: 'Substitute day', bunting: true },
    { title: "New Year's Day", date: '2027-01-01', notes: '', bunting: true },
    { title: '2nd January', date: '2027-01-04', notes: 'Substitute day', bunting: true },
    { title: 'Good Friday', date: '2027-03-26', notes: '', bunting: false },
    { title: 'Early May bank holiday', date: '2027-05-03', notes: '', bunting: true },
    { title: 'Spring bank holiday', date: '2027-05-31', notes: '', bunting: true },
    { title: 'Summer bank holiday', date: '2027-08-02', notes: '', bunting: true },
    { title: "St Andrew's Day", date: '2027-11-30', notes: '', bunting: true },
    { title: 'Christmas Day', date: '2027-12-27', notes: 'Substitute day', bunting: true },
    { title: 'Boxing Day', date: '2027-12-28', notes: 'Substitute day', bunting: true },
  ],
  'northern-ireland': [
    { title: "New Year's Day", date: '2026-01-01', notes: '', bunting: true },
    { title: "St Patrick's Day", date: '2026-03-17', notes: '', bunting: true },
    { title: 'Good Friday', date: '2026-04-03', notes: '', bunting: false },
    { title: 'Easter Monday', date: '2026-04-06', notes: '', bunting: true },
    { title: 'Early May bank holiday', date: '2026-05-04', notes: '', bunting: true },
    { title: 'Spring bank holiday', date: '2026-05-25', notes: '', bunting: true },
    { title: 'Battle of the Boyne (Orangemen’s Day)', date: '2026-07-13', notes: 'Substitute day', bunting: false },
    { title: 'Summer bank holiday', date: '2026-08-31', notes: '', bunting: true },
    { title: 'Christmas Day', date: '2026-12-25', notes: '', bunting: true },
    { title: 'Boxing Day', date: '2026-12-28', notes: 'Substitute day', bunting: true },
    { title: "New Year's Day", date: '2027-01-01', notes: '', bunting: true },
    { title: "St Patrick's Day", date: '2027-03-17', notes: '', bunting: true },
    { title: 'Good Friday', date: '2027-03-26', notes: '', bunting: false },
    { title: 'Easter Monday', date: '2027-03-29', notes: '', bunting: true },
    { title: 'Early May bank holiday', date: '2027-05-03', notes: '', bunting: true },
    { title: 'Spring bank holiday', date: '2027-05-31', notes: '', bunting: true },
    { title: 'Battle of the Boyne (Orangemen’s Day)', date: '2027-07-12', notes: '', bunting: false },
    { title: 'Summer bank holiday', date: '2027-08-30', notes: '', bunting: true },
    { title: 'Christmas Day', date: '2027-12-27', notes: 'Substitute day', bunting: true },
    { title: 'Boxing Day', date: '2027-12-28', notes: 'Substitute day', bunting: true },
  ],
};

// Lightweight in-memory rate limiter
function createRateLimiter(maxRequests: number, windowMs: number, message: string) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      res.status(429).json({ error: message });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 500) {
      for (const [k, list] of hits.entries()) {
        if (list.every((ts) => now - ts >= windowMs)) hits.delete(k);
      }
    }
    next();
  };
}

// TTL caches
let bankHolidaysCache: {
  data: Record<BankHolidayDivision, BankHolidayItem[]>;
  fetchedAt: number;
  source: 'gov.uk' | 'fallback';
} | null = null;
const BANK_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

const councilCache = new Map<string, { result: CouncilLookupResult; fetchedAt: number }>();
const COUNCIL_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

type GeminiErrorKind =
  | 'quota'
  | 'auth'
  | 'not_found'
  | 'invalid_argument'
  | 'timeout'
  | 'transient'
  | 'unknown';

interface ClassifiedGeminiError {
  kind: GeminiErrorKind;
  reasonCode: string;
}

function extractRetryDelayMs(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const secMatch = /"retryDelay"\s*:\s*"([0-9]+(?:\.[0-9]+)?)s"/i.exec(msg) || /retry in\s+([0-9]+(?:\.[0-9]+)?)s/i.exec(msg);
  if (!secMatch) return 0;
  const secs = Number(secMatch[1]);
  if (!Number.isFinite(secs) || secs <= 0) return 0;
  return Math.min(8_000, Math.max(800, Math.round(secs * 1000)));
}

function classifyGeminiError(err: unknown): ClassifiedGeminiError {
  const errObj = err as { status?: unknown; code?: unknown; name?: unknown; cause?: unknown } | null;
  let numericStatus =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.code === 'number'
        ? errObj.code
        : undefined;
  const errName = typeof errObj?.name === 'string' ? errObj.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (numericStatus === undefined) {
    const jsonCode = /"code"\s*:\s*([0-9]{3})/.exec(msg);
    if (jsonCode) numericStatus = Number(jsonCode[1]);
  }
  const upper = msg.toUpperCase();
  const causeCode =
    errObj?.cause && typeof (errObj.cause as { code?: unknown }).code === 'string'
      ? String((errObj.cause as { code?: unknown }).code).toUpperCase()
      : '';

  if (
    numericStatus === 429 ||
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('QUOTA') ||
    upper.includes('RATE LIMIT') ||
    /\b429\b/.test(upper)
  ) {
    return { kind: 'quota', reasonCode: 'RESOURCE_EXHAUSTED_429' };
  }

  if (
    numericStatus === 401 ||
    numericStatus === 403 ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('UNAUTHENTICATED') ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID')
  ) {
    return { kind: 'auth', reasonCode: `AUTH_${numericStatus ?? 403}` };
  }

  if (numericStatus === 404 || upper.includes('NOT_FOUND')) {
    return { kind: 'not_found', reasonCode: 'NOT_FOUND_404' };
  }

  if (
    errName === 'TimeoutError' ||
    errName === 'AbortError' ||
    numericStatus === 504 ||
    upper.includes('DEADLINE_EXCEEDED') ||
    upper.includes('TIMEOUT') ||
    upper.includes('TIMED OUT') ||
    causeCode === 'ETIMEDOUT' ||
    causeCode === 'UND_ERR_HEADERS_TIMEOUT' ||
    causeCode === 'UND_ERR_BODY_TIMEOUT'
  ) {
    return { kind: 'timeout', reasonCode: 'TIMEOUT_504' };
  }

  if (
    numericStatus === 500 ||
    numericStatus === 502 ||
    numericStatus === 503 ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('INTERNAL') ||
    upper.includes('OVERLOADED') ||
    upper.includes('FETCH FAILED') ||
    upper.includes('ECONNRESET') ||
    upper.includes('ECONNREFUSED') ||
    upper.includes('BAD GATEWAY') ||
    causeCode === 'ECONNRESET' ||
    causeCode === 'ECONNREFUSED' ||
    causeCode === 'EPIPE' ||
    causeCode.startsWith('UND_ERR_')
  ) {
    return {
      kind: 'transient',
      reasonCode: numericStatus ? `UPSTREAM_${numericStatus}` : 'UPSTREAM_TRANSIENT',
    };
  }

  if (numericStatus === 400 || upper.includes('INVALID_ARGUMENT')) {
    return { kind: 'invalid_argument', reasonCode: 'INVALID_ARGUMENT_400' };
  }

  return {
    kind: 'unknown',
    reasonCode: numericStatus ? `UPSTREAM_${numericStatus}` : 'UPSTREAM_ERROR',
  };
}


function matchesDeclaredMime(mimeType: string, rawBase64: string): boolean {
  try {
    const sampleChars = mimeType === 'application/pdf' ? 64 : 24;
    const prefix = rawBase64.slice(0, sampleChars);
    // Pad slice to multiple of 4 so base64 decoding stays aligned
    const aligned = prefix.slice(0, Math.floor(prefix.length / 4) * 4);
    if (aligned.length < 12) return false;
    const buf = Buffer.from(aligned, 'base64');
    if (mimeType === 'image/jpeg') {
      return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    }
    if (mimeType === 'image/png') {
      return (
        buf.length >= 8 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a
      );
    }
    if (mimeType === 'image/webp') {
      return (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    }
    if (mimeType === 'application/pdf') {
      return buf.toString('latin1').includes('%PDF-');
    }
    return false;
  } catch {
    return false;
  }
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_RE.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function toISODate(y: number, m: number, d: number): string {
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  const iso = `${y}-${mm}-${dd}`;
  return isValidCalendarDate(iso) ? iso : '';
}

function addDaysUTC(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return toISODate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function diffDaysUTC(startIso: string, endIso: string): number {
  const [y1, m1, d1] = startIso.split('-').map(Number);
  const [y2, m2, d2] = endIso.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86_400_000);
}

function getDayOfWeekUTC(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sun .. 6 Sat
}

function nextWeekdayISO(iso: string): string {
  let cur = addDaysUTC(iso, 1);
  while (getDayOfWeekUTC(cur) === 0 || getDayOfWeekUTC(cur) === 6) {
    cur = addDaysUTC(cur, 1);
  }
  return cur;
}

function prevWeekdayISO(iso: string): string {
  let cur = addDaysUTC(iso, -1);
  while (getDayOfWeekUTC(cur) === 0 || getDayOfWeekUTC(cur) === 6) {
    cur = addDaysUTC(cur, -1);
  }
  return cur;
}

function mapCountryToDivision(country: string): BankHolidayDivision {
  const normalized = country.toLowerCase();
  if (normalized.includes('scotland')) return 'scotland';
  if (normalized.includes('northern ireland')) return 'northern-ireland';
  return 'england-and-wales';
}

function isAllowedOfficialGovUrl(rawUrl: string, allowNI = false): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    const host = parsed.hostname.toLowerCase();
    if (!OFFICIAL_GOV_HOST_RE.test(host)) return false;
    if (EXCLUDED_GOV_HOSTS.has(host)) return false;
    if (host.endsWith('.service.gov.uk')) return false;
    if (!allowNI && (host === 'www.education-ni.gov.uk' || host === 'education-ni.gov.uk' || host === 'www.nidirect.gov.uk')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function readResponseWithCap(resp: globalThis.Response, maxBytes: number): Promise<string> {
  const contentLength = Number(resp.headers.get('content-length') || '0');
  if (contentLength > maxBytes) {
    throw new Error('Response too large');
  }
  if (!resp.body) {
    const txt = await resp.text();
    return txt.slice(0, maxBytes);
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total = maxBytes;
        }
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(combined);
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&ndash;|&#8211;|&mdash;|&#8212;/gi, ' to ')
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return n >= 32 && n <= 126 ? String.fromCharCode(n) : ' ';
    });
}

function htmlToStructuredText(html: string): string {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|template|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/<\/(?:td|th)>/gi, ' | ')
    .replace(/<\/(?:tr|p|div|li|h[1-6]|dt|dd|section|article|caption|summary|blockquote)>/gi, '\n')
    .replace(/<(?:br|hr)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(cleaned);
  return decoded
    .split(/\n/)
    .map((line) => line.replace(/ +/g, ' ').replace(/\s*\|\s*/g, ' | ').replace(/^(\|\s*)+|(\s*\|)+$/g, '').trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        const sliced = JSON.parse(candidate.slice(start, end + 1));
        if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
          return sliced as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Deterministic UK School Term-Date & Holiday Parser (works with zero AI quota)
// ---------------------------------------------------------------------------
const MONTH_MAP: Record<string, number> = {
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
};

const DAY_PREFIX = '(?:(?:Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun)(?:day)?\\.?\\s+)?';
const MONTH_PATTERN = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const RANGE_SEP = '(?:\\s*(?:to|until|through|[-–—])\\s*)';

const SAME_MONTH_RANGE_RE = new RegExp(
  `${DAY_PREFIX}(\\d{1,2})(?:st|nd|rd|th)?${RANGE_SEP}${DAY_PREFIX}(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_PATTERN}(?:\\s*,?\\s*(20\\d{2}))?\\b`,
  'gi'
);

const FULL_NAMED_DATE_RE = new RegExp(
  `${DAY_PREFIX}(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_PATTERN}(?:\\s*,?\\s*(20\\d{2}))?\\b`,
  'gi'
);

const NUMERIC_UK_DATE_RE = /\b(\d{1,2})[\/\-](\d{1,2})[\/\-]((?:20)?\d{2})\b/g;
const ISO_DATE_RE = /\b(20\d{2})-(\d{2})-(\d{2})\b/g;
const ACADEMIC_YEAR_HEADING_RE = /\b(20\d{2})\s*(?:to|\/|-|–|—)\s*(?:(20\d{2})|(\d{2}))\b/gi;

interface ExtractedDateSpan {
  startDate: string;
  endDate: string;
  hasExplicitYear: boolean;
}

function inferYearForAcademic(month: number, y1: number, y2: number): number {
  return month >= 8 ? y1 : y2;
}

function extractDateSpansFromText(
  line: string,
  y1: number,
  y2: number,
  allowInferredYear: boolean
): ExtractedDateSpan[] {
  const spans: ExtractedDateSpan[] = [];
  const usedRanges: Array<[number, number]> = [];

  // 1. Same-month range: "Monday 26 to Friday 30 October 2026"
  SAME_MONTH_RANGE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SAME_MONTH_RANGE_RE.exec(line)) !== null) {
    const d1 = Number(m[1]);
    const d2 = Number(m[2]);
    const month = MONTH_MAP[m[3].toLowerCase()];
    const explicitY = m[4] ? Number(m[4]) : null;
    if (!month || d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31 || d2 < d1) continue;
    if (!explicitY && !allowInferredYear) continue;
    const year = explicitY ?? inferYearForAcademic(month, y1, y2);
    const s = toISODate(year, month, d1);
    const e = toISODate(year, month, d2);
    if (s && e && e >= s) {
      spans.push({ startDate: s, endDate: e, hasExplicitYear: Boolean(explicitY) });
      usedRanges.push([m.index, m.index + m[0].length]);
    }
  }

  // 2. Collect individual dates in reading order (ignoring overlaps with same-month matches)
  interface TokenDate {
    index: number;
    endIndex: number;
    day: number;
    month: number;
    year: number | null;
  }
  const tokens: TokenDate[] = [];
  const overlapsUsed = (idx: number, endIdx: number) =>
    usedRanges.some(([u1, u2]) => idx < u2 && endIdx > u1);

  FULL_NAMED_DATE_RE.lastIndex = 0;
  while ((m = FULL_NAMED_DATE_RE.exec(line)) !== null) {
    const startIdx = m.index;
    const endIdx = startIdx + m[0].length;
    if (overlapsUsed(startIdx, endIdx)) continue;
    const day = Number(m[1]);
    const month = MONTH_MAP[m[2].toLowerCase()];
    const year = m[3] ? Number(m[3]) : null;
    if (month && day >= 1 && day <= 31) {
      tokens.push({ index: startIdx, endIndex: endIdx, day, month, year });
    }
  }

  NUMERIC_UK_DATE_RE.lastIndex = 0;
  while ((m = NUMERIC_UK_DATE_RE.exec(line)) !== null) {
    const startIdx = m.index;
    const endIdx = startIdx + m[0].length;
    if (overlapsUsed(startIdx, endIdx)) continue;
    const day = Number(m[1]);
    const month = Number(m[2]);
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      tokens.push({ index: startIdx, endIndex: endIdx, day, month, year });
    }
  }

  ISO_DATE_RE.lastIndex = 0;
  while ((m = ISO_DATE_RE.exec(line)) !== null) {
    const startIdx = m.index;
    const endIdx = startIdx + m[0].length;
    if (overlapsUsed(startIdx, endIdx)) continue;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      tokens.push({ index: startIdx, endIndex: endIdx, day, month, year });
    }
  }

  tokens.sort((a, b) => a.index - b.index);

  // Pair tokens separated by "to", "-", "–", "—", "|", "until"
  let i = 0;
  while (i < tokens.length) {
    const cur = tokens[i];
    const next = tokens[i + 1];
    if (next) {
      const between = line.slice(cur.endIndex, next.index);
      if (/^\s*(?:to|until|through|[-–—|]|and\s+ends?(?:\s+on)?)\s*$/i.test(between) || between.trim() === '|') {
        const hasExp = cur.year !== null || next.year !== null;
        if (hasExp || allowInferredYear) {
          let sy = cur.year;
          let ey = next.year;
          if (sy === null && ey !== null) {
            sy = cur.month > next.month ? ey - 1 : ey;
          } else if (sy !== null && ey === null) {
            ey = next.month < cur.month ? sy + 1 : sy;
          } else if (sy === null && ey === null) {
            sy = inferYearForAcademic(cur.month, y1, y2);
            ey = next.month < cur.month ? sy + 1 : sy;
          }
          const s = toISODate(sy!, cur.month, cur.day);
          const e = toISODate(ey!, next.month, next.day);
          if (s && e && e >= s) {
            spans.push({ startDate: s, endDate: e, hasExplicitYear: hasExp });
            i += 2;
            continue;
          }
        }
      }
    }

    // Single date token (useful for inset days)
    if (cur.year !== null || allowInferredYear) {
      const yr = cur.year ?? inferYearForAcademic(cur.month, y1, y2);
      const iso = toISODate(yr, cur.month, cur.day);
      if (iso) {
        spans.push({ startDate: iso, endDate: iso, hasExplicitYear: cur.year !== null });
      }
    }
    i += 1;
  }

  return spans;
}

function classifyHolidayLine(
  labelText: string,
  startIso: string
): { title: string; category: 'school_holiday' | 'inset' } | null {
  const lower = labelText.toLowerCase();
  const month = Number(startIso.slice(5, 7));

  if (/\b(?:inset|teacher\s+training|staff\s+(?:training|development)|training\s+day|non[\s-]*pupil|occasional\s+day|pd\s+day|school\s+development\s+day|closure\s+day)\b/i.test(lower)) {
    return { title: 'Inset / Staff Training Day', category: 'inset' };
  }
  if (/\b(?:bank\s+holiday|public\s+holiday|good\s+friday|easter\s+monday|may\s+day)\b/i.test(lower)) {
    return null;
  }
  if (/\b(?:christmas|winter\s+(?:holidays?|breaks?)|new\s+year\s+breaks?)\b/i.test(lower)) {
    return { title: 'Christmas Holiday', category: 'school_holiday' };
  }
  if (/\b(?:easter\s+(?:holidays?|breaks?)|spring\s+(?:holidays?|breaks?))\b/i.test(lower) && !/half[\s-]*term/.test(lower)) {
    return { title: 'Easter Holiday', category: 'school_holiday' };
  }
  if (/\b(?:autumn|october)\s+half[\s-]*term\b/i.test(lower)) {
    return { title: 'Autumn Half Term', category: 'school_holiday' };
  }
  if (/\b(?:spring|february)\s+half[\s-]*term\b/i.test(lower)) {
    return { title: 'Spring Half Term', category: 'school_holiday' };
  }
  if (/\b(?:summer|may|whitsun)\s+half[\s-]*term\b/i.test(lower)) {
    return { title: 'May Half Term', category: 'school_holiday' };
  }
  if (/\bsummer\s+(?:holidays?|breaks?)\b/i.test(lower) && !/half[\s-]*term/.test(lower)) {
    return { title: 'Summer Holiday', category: 'school_holiday' };
  }
  if (/\bhalf[\s-]*term\b|\boctober\s+(?:week|holidays?|breaks?)\b|\bfebruary\s+(?:holidays?|breaks?)\b/i.test(lower)) {
    if (month === 10 || month === 11) return { title: 'Autumn Half Term', category: 'school_holiday' };
    if (month === 2) return { title: 'Spring Half Term', category: 'school_holiday' };
    if (month === 5 || month === 6) return { title: 'May Half Term', category: 'school_holiday' };
    return { title: 'Half Term Holiday', category: 'school_holiday' };
  }
  if (/\b(?:school\s+holidays?|holidays?|breaks?|closed)\b/i.test(lower) && !/\b(?:starts?|ends?|opens?|term\s+dates|bank)\b/i.test(lower)) {
    if (month === 10) return { title: 'Autumn Half Term', category: 'school_holiday' };
    if (month === 12) return { title: 'Christmas Holiday', category: 'school_holiday' };
    if (month === 2) return { title: 'Spring Half Term', category: 'school_holiday' };
    if (month === 3 || month === 4) return { title: 'Easter Holiday', category: 'school_holiday' };
    if (month === 5) return { title: 'May Half Term', category: 'school_holiday' };
    if (month === 7 || month === 8) return { title: 'Summer Holiday', category: 'school_holiday' };
  }
  return null;
}

function labelGapByMonth(startIso: string): string {
  const month = Number(startIso.slice(5, 7));
  if (month === 10 || month === 11) return 'Autumn Half Term';
  if (month === 12 || month === 1) return 'Christmas Holiday';
  if (month === 2) return 'Spring Half Term';
  if (month === 3 || month === 4) return 'Easter Holiday';
  if (month === 5 || month === 6) return 'May Half Term';
  return 'Summer Holiday';
}

function parseUkTermDatesDeterministic(
  text: string,
  academicYear: string,
  noteLabel: string
): CouncilHolidaySuggestion[] {
  const [y1, y2] = academicYear.split('-').map(Number);
  const windowStart = `${y1}-08-01`;
  const windowEnd = `${y2}-09-15`;

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && l.length <= 500);

  let activeYearHeading: string | null = null;
  let sawAnyYearHeading = false;
  let activeTableHeaders: string[] | null = null;

  const holidays: CouncilHolidaySuggestion[] = [];
  const termSpans: Array<{ startDate: string; endDate: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Update active academic year heading when line looks like a year heading (short or mentions term dates/academic year)
    ACADEMIC_YEAR_HEADING_RE.lastIndex = 0;
    const yearMatch = ACADEMIC_YEAR_HEADING_RE.exec(line);
    if (yearMatch && line.length < 110) {
      const hy1 = Number(yearMatch[1]);
      const hy2 = yearMatch[2] ? Number(yearMatch[2]) : Number(`20${yearMatch[3]}`);
      if (hy2 === hy1 + 1 && hy1 >= 2020 && hy1 <= 2035) {
        activeYearHeading = `${hy1}-${hy2}`;
        sawAnyYearHeading = true;
        activeTableHeaders = null;
      }
    }

    const headingMatches = activeYearHeading === academicYear || (!sawAnyYearHeading && activeYearHeading === null);
    const inWrongYearSection = activeYearHeading !== null && activeYearHeading !== academicYear;

    // Detect multi-column council term tables like "Start of term | Half term | End of term"
    if (line.includes('|')) {
      const cells = line.split('|').map((c) => c.trim()).filter(Boolean);
      const isColumnHeaderRow =
        cells.length >= 2 &&
        cells.length <= 6 &&
        !cells.some((c) => /\bterm\s+or\s+holiday\b/i.test(c)) &&
        cells.some((c) => /\b(?:half[\s-]*term|inset|training)\b/i.test(c)) &&
        cells.some((c) => /\b(?:start|begin|open|end|finish|close)\b/i.test(c)) &&
        cells.every((c) => c.length < 40) &&
        extractDateSpansFromText(line, y1, y2, false).length === 0;

      if (isColumnHeaderRow) {
        activeTableHeaders = cells.map((c) => c.toLowerCase());
        continue;
      }

      if (activeTableHeaders && cells.length === activeTableHeaders.length && !inWrongYearSection) {
        let termStartIso = '';
        let termEndIso = '';
        let matchedAnyCol = false;

        for (let ci = 0; ci < cells.length; ci++) {
          const hdr = activeTableHeaders[ci];
          const cellSpans = extractDateSpansFromText(cells[ci], y1, y2, headingMatches);
          if (cellSpans.length === 0) continue;

          if (/\b(?:start|begin|open)\b/i.test(hdr) && !/\b(?:holiday|half[\s-]*term|break)\b/i.test(hdr)) {
            const first = cellSpans[0].startDate;
            if (first >= windowStart && first <= windowEnd) {
              termStartIso = first;
              matchedAnyCol = true;
            }
          } else if (/\b(?:end|finish|close)\b/i.test(hdr) && !/\b(?:holiday|half[\s-]*term|break)\b/i.test(hdr)) {
            const last = cellSpans[cellSpans.length - 1].endDate;
            if (last >= windowStart && last <= windowEnd) {
              termEndIso = last;
              matchedAnyCol = true;
            }
          } else {
            for (const sp of cellSpans) {
              if (sp.startDate < windowStart || sp.startDate > windowEnd) continue;
              const classified = classifyHolidayLine(`${hdr} ${cells[ci]}`, sp.startDate);
              if (!classified) continue;
              const dur = diffDaysUTC(sp.startDate, sp.endDate) + 1;
              if (classified.category === 'inset' && dur >= 1 && dur <= 5) {
                holidays.push({ title: classified.title, startDate: sp.startDate, endDate: sp.endDate, category: 'inset', note: noteLabel });
                matchedAnyCol = true;
              } else if (classified.category === 'school_holiday' && dur >= 3 && dur <= 60) {
                holidays.push({ title: classified.title, startDate: sp.startDate, endDate: sp.endDate, category: 'school_holiday', note: noteLabel });
                matchedAnyCol = true;
              }
            }
          }
        }

        if (termStartIso && termEndIso && termEndIso > termStartIso) {
          const dur = diffDaysUTC(termStartIso, termEndIso) + 1;
          if (dur >= 20 && dur <= 140) {
            termSpans.push({ startDate: termStartIso, endDate: termEndIso });
          }
        }

        if (matchedAnyCol) continue;
      }
    } else if (line.length > 0 && !/^(?:autumn|spring|summer)\s+term/i.test(line)) {
      activeTableHeaders = null;
    }

    // Conversational "term ends / breaks up ... back / returns / starts ..." lines -> weekday-only holiday gap
    const hasEndWord = /\b(?:term\s+ends?|ends?\s+on|last\s+day(?:\s+of\s+term)?|breaks?\s+up|finish(?:es)?|school\s+closes?)\b/i.test(line);
    const hasBackWord = /\b(?:back(?:\s+to\s+school)?|returns?|re-?opens?|new\s+term\s+starts?|term\s+starts?|starts?\s+back|first\s+day\s+back)\b/i.test(line);
    if (hasEndWord && !inWrongYearSection) {
      const sameLineSpans = extractDateSpansFromText(line, y1, y2, headingMatches);
      let termEndIso = '';
      let backIso = '';

      if (hasBackWord && sameLineSpans.length >= 2) {
        termEndIso = sameLineSpans[0].endDate;
        backIso = sameLineSpans[1].startDate;
      } else if (hasBackWord && sameLineSpans.length === 1 && sameLineSpans[0].endDate > sameLineSpans[0].startDate) {
        termEndIso = sameLineSpans[0].startDate;
        backIso = sameLineSpans[0].endDate;
      } else if (sameLineSpans.length === 1 && i + 1 < lines.length) {
        const nextLine = lines[i + 1];
        if (/\b(?:back(?:\s+to\s+school)?|returns?|re-?opens?|term\s+starts?|starts?\s+back|first\s+day\s+back)\b/i.test(nextLine)) {
          const nextSpans = extractDateSpansFromText(nextLine, y1, y2, headingMatches);
          if (nextSpans.length >= 1) {
            termEndIso = sameLineSpans[0].endDate;
            backIso = nextSpans[0].startDate;
          }
        }
      }

      if (termEndIso && backIso && backIso > termEndIso && termEndIso >= windowStart && termEndIso <= windowEnd) {
        const holStart = nextWeekdayISO(termEndIso);
        const holEnd = prevWeekdayISO(backIso);
        if (holStart && holEnd && holEnd >= holStart) {
          const gapDays = diffDaysUTC(holStart, holEnd) + 1;
          if (gapDays >= 1 && gapDays <= 60) {
            holidays.push({
              title: labelGapByMonth(holStart),
              startDate: holStart,
              endDate: holEnd,
              category: 'school_holiday',
              note: `Term ends ${termEndIso} · Back ${backIso} (weekdays only)`,
            });
            continue;
          }
        }
      }
    }

    // Extract spans on this line; if it has a holiday keyword but no date, peek at line i+1
    let spans = extractDateSpansFromText(line, y1, y2, headingMatches);
    let labelSource = line;

    const looksLikeHolidayHeading =
      spans.length === 0 &&
      line.length < 90 &&
      /\b(?:half[\s-]*term|christmas|easter|summer\s+holidays?|spring\s+holidays?|winter\s+holidays?|inset|training\s+days?|non[\s-]*pupil|occasional\s+days?)\b/i.test(line);

    if (looksLikeHolidayHeading && i + 1 < lines.length) {
      const nextSpans = extractDateSpansFromText(lines[i + 1], y1, y2, headingMatches);
      if (nextSpans.length > 0) {
        spans = nextSpans;
        labelSource = `${line} ${lines[i + 1]}`;
      }
    }

    // Collect explicit holiday / inset matches
    for (const sp of spans) {
      if (inWrongYearSection && !sp.hasExplicitYear) continue;
      if (sp.startDate < windowStart || sp.startDate > windowEnd) continue;
      const duration = diffDaysUTC(sp.startDate, sp.endDate) + 1;

      const classified = classifyHolidayLine(labelSource, sp.startDate);
      if (classified) {
        if (classified.category === 'inset' && duration >= 1 && duration <= 5) {
          holidays.push({
            title: classified.title,
            startDate: sp.startDate,
            endDate: sp.endDate,
            category: 'inset',
            note: noteLabel,
          });
        } else if (classified.category === 'school_holiday' && duration >= 3 && duration <= 60) {
          holidays.push({
            title: classified.title,
            startDate: sp.startDate,
            endDate: sp.endDate,
            category: 'school_holiday',
            note: noteLabel,
          });
        }
        continue;
      }

      // Otherwise check if it's a school term span for gap inference (Term 1..6 or Autumn/Spring/Summer term)
      if (
        duration >= 20 &&
        duration <= 125 &&
        /\b(?:term\s*[1-6]|autumn\s+term|spring\s+term|summer\s+term|first\s+half|second\s+half|schools?\s+open)\b/i.test(line) &&
        !/half[\s-]*term|holiday|break/i.test(line)
      ) {
        termSpans.push({ startDate: sp.startDate, endDate: sp.endDate });
      }
    }
  }

  // Also check adjacent-line term spans like "Term 1" followed by "1 September 2026 to 23 October 2026"
  if (holidays.filter((h) => h.category === 'school_holiday').length < 4) {
    let localHeading: string | null = null;
    for (let i = 0; i < lines.length - 1; i++) {
      const l = lines[i];
      ACADEMIC_YEAR_HEADING_RE.lastIndex = 0;
      const ym = ACADEMIC_YEAR_HEADING_RE.exec(l);
      if (ym && l.length < 110) {
        const hy1 = Number(ym[1]);
        const hy2 = ym[2] ? Number(ym[2]) : Number(`20${ym[3]}`);
        if (hy2 === hy1 + 1) localHeading = `${hy1}-${hy2}`;
      }
      if (
        l.length < 60 &&
        /^(?:term\s*[1-6]|autumn\s+term(?:\s*\d)?|spring\s+term(?:\s*\d)?|summer\s+term(?:\s*\d)?)/i.test(l)
      ) {
        const allowInf = localHeading === academicYear || localHeading === null;
        const nextSpans = extractDateSpansFromText(lines[i + 1], y1, y2, allowInf);
        for (const sp of nextSpans) {
          if (sp.startDate < windowStart || sp.startDate > windowEnd) continue;
          const dur = diffDaysUTC(sp.startDate, sp.endDate) + 1;
          if (dur >= 20 && dur <= 125) {
            termSpans.push({ startDate: sp.startDate, endDate: sp.endDate });
          }
        }
      }
    }
  }

  // Dedupe explicit holidays
  const deduped = dedupeHolidaySuggestions(holidays);

  // If we have fewer than 6 school breaks, infer missing gaps between clean non-overlapping term spans
  if (deduped.filter((h) => h.category === 'school_holiday').length < 6 && termSpans.length >= 2) {
    const uniqueTerms = termSpans
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .filter((t, idx, arr) => idx === 0 || t.startDate !== arr[idx - 1].startDate || t.endDate !== arr[idx - 1].endDate);

    // Filter out full-term wrappers if half-terms are also present
    const leafTerms = uniqueTerms.filter(
      (outer) =>
        !uniqueTerms.some(
          (inner) =>
            inner !== outer &&
            inner.startDate >= outer.startDate &&
            inner.endDate <= outer.endDate &&
            diffDaysUTC(inner.startDate, inner.endDate) < diffDaysUTC(outer.startDate, outer.endDate) - 10
        )
    );

    for (let i = 0; i < leafTerms.length - 1; i++) {
      const curEnd = leafTerms[i].endDate;
      const nextStart = leafTerms[i + 1].startDate;
      if (nextStart <= curEnd) continue;
      const gapStart = nextWeekdayISO(curEnd);
      const gapEnd = prevWeekdayISO(nextStart);
      if (!gapStart || !gapEnd || gapEnd < gapStart) continue;
      const gapDays = diffDaysUTC(gapStart, gapEnd) + 1;
      if (gapDays >= 4 && gapDays <= 28) {
        const alreadyCovered = deduped.some(
          (h) =>
            h.category === 'school_holiday' &&
            Math.abs(diffDaysUTC(h.startDate, gapStart)) <= 4
        );
        if (!alreadyCovered) {
          deduped.push({
            title: labelGapByMonth(gapStart),
            startDate: gapStart,
            endDate: gapEnd,
            category: 'school_holiday',
            note: `${noteLabel} (derived from term dates)`,
          });
        }
      }
    }

    // Add Summer holiday after the final July term end if not already present
    const lastTerm = leafTerms[leafTerms.length - 1];
    if (lastTerm && lastTerm.endDate >= `${y2}-06-25` && lastTerm.endDate <= `${y2}-07-31`) {
      const hasSummer = deduped.some(
        (h) => h.category === 'school_holiday' && h.title.toLowerCase().includes('summer')
      );
      if (!hasSummer) {
        const sumStart = nextWeekdayISO(lastTerm.endDate);
        const sumEnd = `${y2}-08-31`;
        if (sumStart && sumStart <= sumEnd) {
          deduped.push({
            title: 'Summer Holiday',
            startDate: sumStart,
            endDate: sumEnd,
            category: 'school_holiday',
            note: `${noteLabel} (check autumn return date)`,
          });
        }
      }
    }
  }

  return dedupeHolidaySuggestions(deduped).slice(0, 30);
}

function dedupeHolidaySuggestions(items: CouncilHolidaySuggestion[]): CouncilHolidaySuggestion[] {
  const sorted = [...items].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const out: CouncilHolidaySuggestion[] = [];
  for (const item of sorted) {
    if (!item.title || !isValidCalendarDate(item.startDate) || !isValidCalendarDate(item.endDate)) continue;
    if (item.endDate < item.startDate) continue;
    const isDup = out.some(
      (prev) =>
        prev.category === item.category &&
        ((prev.startDate === item.startDate && prev.endDate === item.endDate) ||
          (item.category === 'school_holiday' &&
            Math.abs(diffDaysUTC(prev.startDate, item.startDate)) <= 3 &&
            Math.abs(diffDaysUTC(prev.endDate, item.endDate)) <= 3))
    );
    if (!isDup) {
      out.push({
        title: item.title.trim().slice(0, 120),
        startDate: item.startDate,
        endDate: item.endDate,
        category: item.category,
        note: item.note.trim().slice(0, 200),
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Postcode & Official GOV.UK Council Discovery
// ---------------------------------------------------------------------------
async function resolvePostcode(rawPostcode: string): Promise<{
  postcode: string;
  councilName: string;
  district: string;
  county: string;
  country: string;
  suggestedDivision: BankHolidayDivision;
} | null> {
  const clean = rawPostcode.replace(/\s+/g, '').toUpperCase();
  const url = `https://api.postcodes.io/postcodes/${encodeURIComponent(clean)}`;
  const resp = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(7000),
  });
  if (!resp.ok) return null;
  const json = (await resp.json()) as {
    result?: {
      postcode?: string;
      country?: string;
      admin_district?: string | null;
      admin_county?: string | null;
    };
  };
  const r = json.result;
  if (!r) return null;
  const district = (r.admin_district || '').trim();
  const county = (r.admin_county || '').trim();
  const country = (r.country || 'England').trim();
  const authority = county ? `${county} County Council` : district ? `${district} Council` : '';
  if (!authority) return null;
  return {
    postcode: r.postcode || rawPostcode.toUpperCase(),
    councilName: authority,
    district,
    county,
    country,
    suggestedDivision: mapCountryToDivision(country),
  };
}

function extractCouncilLinkFromGovUkHtml(html: string, allowNI: boolean): { url: string; matchedTitle: string } | null {
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const scope = mainMatch ? mainMatch[1] : html;

  const linkRe = /<a\b[^>]*href=["'](https?:\/\/[^"'#\s]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  const candidates: Array<{ url: string; priority: number; title: string }> = [];

  while ((match = linkRe.exec(scope)) !== null) {
    let href = decodeHtmlEntities(match[1].trim());
    if (href.startsWith('http://')) {
      href = 'https://' + href.slice(7);
    }
    if (!isAllowedOfficialGovUrl(href, allowNI)) continue;
    const text = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const tagFull = match[0];
    const isCtaButton = /govuk-button|gem-c-button|local-locator-link|transaction/i.test(tagFull);
    const mentionsTerm = /term|holiday|school|calendar/i.test(href + ' ' + text);
    let hostnameTitle = '';
    try {
      hostnameTitle = new URL(href).hostname;
    } catch {
      continue;
    }
    candidates.push({
      url: href,
      priority: (isCtaButton ? 10 : 0) + (mentionsTerm ? 5 : 0),
      title: text || hostnameTitle,
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.priority - a.priority);

  // Extract official council name shown on GOV.UK page if present
  const councilHeading = scope.match(/We(?:'|’|&#39;)ve matched the postcode to\s+([^.<]+)|<p[^>]*class="[^"]*govuk-body[^"]*"[^>]*>\s*We matched[^<]*<strong>([^<]+)<\/strong>/i);
  const matchedTitle = councilHeading
    ? decodeHtmlEntities((councilHeading[1] || councilHeading[2] || '').trim()).slice(0, 100)
    : '';

  return { url: candidates[0].url, matchedTitle };
}

function buildCouncilSlugs(rawNames: string[]): string[] {
  const slugs: string[] = [];
  const seen = new Set<string>();
  const push = (s: string) => {
    const clean = s
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (clean.length >= 2 && clean.length <= 60 && !seen.has(clean)) {
      seen.add(clean);
      slugs.push(clean);
    }
  };

  for (const name of rawNames) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const stripped = trimmed
      .replace(/\b(?:london\s+borough\s+of|royal\s+borough\s+of|city\s+of|metropolitan\s+borough\s+of|borough\s+of)\b/gi, '')
      .replace(/\b(?:county\s+council|city\s+council|metropolitan\s+borough\s+council|borough\s+council|district\s+council|unitary\s+authority|council)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    push(stripped);
    push(trimmed);
  }
  return slugs.slice(0, 5);
}

async function resolveOfficialCouncilTermUrl(opts: {
  postcode: string;
  query: string;
  district: string;
  county: string;
  country: string;
}): Promise<{ officialUrl: string; govUkPageUrl: string; matchedTitle: string } | null> {
  const allowNI = opts.country.toLowerCase().includes('northern ireland');

  // 1. If we have a UK postcode, use GOV.UK's official postcode lookup redirect
  if (opts.postcode) {
    try {
      const cleanPostcode = opts.postcode.replace(/\s+/g, '').toUpperCase();
      const postResp = await fetch('https://www.gov.uk/school-term-holiday-dates', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': BROWSER_UA,
          Accept: 'text/html',
        },
        body: `postcode=${encodeURIComponent(cleanPostcode)}`,
        redirect: 'manual',
        signal: AbortSignal.timeout(7000),
      });

      const location = postResp.headers.get('location') || '';
      if (location && postResp.status >= 300 && postResp.status < 400) {
        const target = new URL(location, 'https://www.gov.uk');
        if (target.protocol === 'https:' && target.hostname === 'www.gov.uk' && target.pathname.startsWith('/school-term-holiday-dates/')) {
          const pageResp = await fetch(target.toString(), {
            headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html' },
            signal: AbortSignal.timeout(7000),
          });
          if (pageResp.ok) {
            const html = await readResponseWithCap(pageResp, 600_000);
            const found = extractCouncilLinkFromGovUkHtml(html, allowNI);
            if (found) {
              return { officialUrl: found.url, govUkPageUrl: target.toString(), matchedTitle: found.matchedTitle };
            }
          }
        }
      }
    } catch (err) {
      console.warn('GOV.UK postcode resolution skipped:', err instanceof Error ? err.message : String(err));
    }
  }

  // 2. Try GOV.UK direct council slug URLs (e.g. /school-term-holiday-dates/leeds)
  const slugs = buildCouncilSlugs([opts.county, opts.district, opts.query]);
  for (const slug of slugs) {
    const govUrl = `https://www.gov.uk/school-term-holiday-dates/${encodeURIComponent(slug)}`;
    try {
      const resp = await fetch(govUrl, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html' },
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) continue;
      const html = await readResponseWithCap(resp, 600_000);
      const found = extractCouncilLinkFromGovUkHtml(html, allowNI);
      if (found) {
        return { officialUrl: found.url, govUkPageUrl: govUrl, matchedTitle: found.matchedTitle };
      }
    } catch {
      // try next slug
    }
  }

  return null;
}

async function safeFetchOfficialGovHtml(
  startUrl: string,
  allowNI: boolean
): Promise<{ html: string; finalUrl: string } | null> {
  let currentUrl = startUrl;
  for (let hop = 0; hop < 4; hop++) {
    if (!isAllowedOfficialGovUrl(currentUrl, allowNI)) return null;
    try {
      const resp = await fetch(currentUrl, {
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-GB,en;q=0.9',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      });

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        if (!loc) return null;
        const resolved = new URL(loc, currentUrl);
        if (resolved.protocol === 'http:') resolved.protocol = 'https:';
        currentUrl = resolved.toString();
        continue;
      }

      if (!resp.ok) return null;
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('html') && !contentType.includes('text/plain')) {
        return null;
      }
      const html = await readResponseWithCap(resp, MAX_COUNCIL_HTML_BYTES);
      return { html, finalUrl: currentUrl };
    } catch {
      return null;
    }
  }
  return null;
}

function findYearSubpageUrl(html: string, baseUrl: string, academicYear: string): string | null {
  const [y1, y2] = academicYear.split('-');
  const y2Short = y2.slice(2);
  let baseHost = '';
  try {
    baseHost = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  const yearRe = new RegExp(`${y1}[-_/](?:to[-_/])?(?:${y2}|${y2Short})`, 'i');
  const textYearRe = new RegExp(`${y1}\\s*(?:to|[-–—/])\\s*(?:${y2}|${y2Short})`, 'i');

  const linkRe = /<a\b[^>]*href=["']([^"'#\s]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(html)) !== null) {
    const rawHref = decodeHtmlEntities(m[1].trim());
    if (!rawHref || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:') || rawHref.startsWith('javascript:')) continue;
    if (/\.(pdf|docx?|xlsx?|ics|zip|png|jpe?g)$/i.test(rawHref)) continue;
    const linkText = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' ')).trim();
    if (!yearRe.test(rawHref) && !(textYearRe.test(linkText) && /term|holiday|school|date/i.test(linkText + ' ' + rawHref))) {
      continue;
    }
    try {
      const resolved = new URL(rawHref, baseUrl);
      if (resolved.protocol === 'http:') resolved.protocol = 'https:';
      if (resolved.hostname.toLowerCase() !== baseHost) continue;
      if (resolved.toString() === baseUrl) continue;
      return resolved.toString();
    } catch {
      continue;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Gemini Helpers (with timeout, backoff retry & gemini-3.5-flash-lite fallback)
// ---------------------------------------------------------------------------
async function generateWithFallback(
  ai: GoogleGenAI,
  buildParams: (model: string) => Parameters<GoogleGenAI['models']['generateContent']>[0],
  options?: { timeoutMs?: number }
) {
  const timeoutMs = options?.timeoutMs ?? 25_000;

  const invokeModel = (model: string) => {
    const rawParams = buildParams(model);
    const nextConfig: NonNullable<typeof rawParams.config> = {
      ...(rawParams.config ?? {}),
      abortSignal: AbortSignal.timeout(timeoutMs),
    };
    if (nextConfig.thinkingConfig === undefined) {
      delete nextConfig.thinkingConfig;
    }
    return ai.models.generateContent({
      ...rawParams,
      config: nextConfig,
    });
  };

  const isRetryableKind = (kind: GeminiErrorKind) =>
    kind === 'quota' || kind === 'transient' || kind === 'timeout';

  let primaryErr: unknown;
  try {
    return await invokeModel('gemini-4-hydrogen');
  } catch (err) {
    primaryErr = err;
    const classified = classifyGeminiError(err);
    if (classified.kind === 'auth' || classified.kind === 'invalid_argument') {
      throw err;
    }
    if (classified.kind === 'quota') {
      const hintMs = extractRetryDelayMs(err);
      await sleepMs(hintMs > 0 ? Math.min(hintMs, 3000) : 1100);
    } else if (isRetryableKind(classified.kind)) {
      await sleepMs(750);
    }
  }

  let fallbackErr: unknown;
  try {
    return await invokeModel('gemini-3.5-flash-lite');
  } catch (err) {
    fallbackErr = err;
    const classified = classifyGeminiError(err);
    if (classified.kind === 'auth' || classified.kind === 'invalid_argument') {
      throw err;
    }
    if (!isRetryableKind(classified.kind)) {
      if (classifyGeminiError(primaryErr).kind === 'quota') throw primaryErr;
      throw err;
    }
    const hintMs = extractRetryDelayMs(err);
    const waitMs = classified.kind === 'quota' ? (hintMs > 0 ? Math.min(hintMs, 3500) : 1800) : 1000;
    await sleepMs(waitMs);
  }

  try {
    return await invokeModel('gemini-3.5-flash-lite');
  } catch (retryErr) {
    const retryClassified = classifyGeminiError(retryErr);
    if (retryClassified.kind === 'auth' || retryClassified.kind === 'invalid_argument') {
      throw retryErr;
    }
    if (
      classifyGeminiError(primaryErr).kind === 'quota' ||
      classifyGeminiError(fallbackErr).kind === 'quota'
    ) {
      throw classifyGeminiError(primaryErr).kind === 'quota' ? primaryErr : fallbackErr;
    }
    throw retryErr;
  }
}

const HOLIDAY_EXTRACTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    councilResolved: { type: Type.STRING },
    summaryNote: { type: Type.STRING },
    holidays: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          startDate: { type: Type.STRING },
          endDate: { type: Type.STRING },
          category: { type: Type.STRING, enum: ['school_holiday', 'inset'] },
          note: { type: Type.STRING },
        },
        required: ['title', 'startDate', 'endDate', 'category'],
      },
    },
  },
  required: ['holidays'],
};

function sanitizeHolidayListFromAi(raw: unknown, academicYear: string): CouncilHolidaySuggestion[] {
  if (!Array.isArray(raw)) return [];
  const [y1, y2] = academicYear.split('-').map(Number);
  const windowStart = `${y1}-07-15`;
  const windowEnd = `${y2}-09-30`;
  const out: CouncilHolidaySuggestion[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const title = typeof rec.title === 'string' ? rec.title.trim().slice(0, 120) : '';
    const startDate = typeof rec.startDate === 'string' ? rec.startDate.trim() : '';
    const endDate = typeof rec.endDate === 'string' ? rec.endDate.trim() : startDate;
    const category = rec.category === 'inset' ? 'inset' : 'school_holiday';
    const note = typeof rec.note === 'string' ? rec.note.trim().slice(0, 200) : '';
    if (!title || !isValidCalendarDate(startDate) || !isValidCalendarDate(endDate)) continue;
    if (endDate < startDate) continue;
    if (startDate < windowStart || startDate > windowEnd) continue;
    out.push({ title, startDate, endDate, category, note });
  }
  return dedupeHolidaySuggestions(out).slice(0, 30);
}

async function extractHolidaysFromTextWithGemini(
  ai: GoogleGenAI,
  sourceText: string,
  councilName: string,
  academicYear: string
): Promise<{ councilResolved: string; summaryNote: string; holidays: CouncilHolidaySuggestion[] }> {
  const [yr1] = academicYear.split('-');
  let snippet = sourceText;
  if (sourceText.length > 26_000) {
    const idx = sourceText.indexOf(yr1);
    const start = idx > 1200 ? idx - 1200 : 0;
    snippet = sourceText.slice(start, start + 26_000);
  }
  const prompt = [
    `Extract the school holiday dates and any inset / staff training / non-pupil days for "${councilName}" in the ${academicYear} academic year ONLY from the text provided below.`,
    `Rules:`,
    `- Return ONLY dates grounded in the provided text (never invent or guess dates from outside the text).`,
    `- Use inclusive startDate and endDate in strict YYYY-MM-DD format where endDate >= startDate.`,
    `- Use WEEKDAYS ONLY (Monday–Friday) for school holiday ranges. When text gives a term end date and a return/start date (e.g. "term ends Friday 18 December 2026 and back Monday 4 January 2027"), derive the school holiday strictly between them on weekdays only: startDate = next weekday after term ends (2026-12-21), endDate = previous weekday before return (2027-01-01), and note "Term ends 18 Dec · Back 4 Jan".`,
    `- Include Autumn/October half-term, Christmas holiday, Spring/February half-term, Easter/Spring holiday, May/Summer half-term, and Summer holiday if present or clearly derivable from term start/end dates in the text.`,
    `- Include council-designated inset / training / non-pupil / occasional days with category "inset".`,
    `- Do NOT list normal standalone UK bank holidays unless they are part of a school break.`,
    `- Keep summaryNote to one concise sentence.`,
    `- Return ONLY raw JSON matching the schema—omit explanations, markdown fences, and raw source text echoing.`,
    ``,
    `--- SOURCE TEXT ---`,
    snippet,
  ].join('\n');

  const response = await generateWithFallback(ai, (model) => ({
    model,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: HOLIDAY_EXTRACTION_SCHEMA,
      maxOutputTokens: 2048,
      thinkingConfig:
        model === 'gemini-4-hydrogen'
          ? { thinkingLevel: ThinkingLevel.LOW }
          : { thinkingLevel: ThinkingLevel.MINIMAL },
    },
  }));

  const parsed = extractJsonObject(response.text ?? '');
  const holidays = sanitizeHolidayListFromAi(parsed?.holidays, academicYear);
  const councilResolved =
    typeof parsed?.councilResolved === 'string' && parsed.councilResolved.trim().length >= 2
      ? parsed.councilResolved.trim().slice(0, 100)
      : councilName;
  const summaryNote =
    typeof parsed?.summaryNote === 'string' && parsed.summaryNote.trim().length > 0
      ? parsed.summaryNote.trim().slice(0, 320)
      : '';

  return { councilResolved, summaryNote, holidays };
}

async function fetchGovUkBankHolidays(): Promise<{
  data: Record<BankHolidayDivision, BankHolidayItem[]>;
  source: 'gov.uk' | 'fallback';
}> {
  if (bankHolidaysCache && Date.now() - bankHolidaysCache.fetchedAt < BANK_CACHE_TTL_MS) {
    return { data: bankHolidaysCache.data, source: bankHolidaysCache.source };
  }
  try {
    const resp = await fetch('https://www.gov.uk/bank-holidays.json', {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) throw new Error(`GOV.UK responded with ${resp.status}`);
    const payload = (await resp.json()) as Record<
      string,
      { division?: string; events?: Array<{ title?: string; date?: string; notes?: string; bunting?: boolean }> }
    >;

    const parsed: Record<BankHolidayDivision, BankHolidayItem[]> = {
      'england-and-wales': [],
      scotland: [],
      'northern-ireland': [],
    };

    for (const div of ['england-and-wales', 'scotland', 'northern-ireland'] as BankHolidayDivision[]) {
      const events = payload[div]?.events;
      if (!Array.isArray(events)) continue;
      parsed[div] = events
        .filter((e) => typeof e.title === 'string' && typeof e.date === 'string' && isValidCalendarDate(e.date))
        .filter((e) => (e.date as string) >= '2026-01-01' && (e.date as string) <= '2029-12-31')
        .map((e) => ({
          title: (e.title as string).trim().slice(0, 120),
          date: e.date as string,
          notes: typeof e.notes === 'string' ? e.notes.trim().slice(0, 120) : '',
          bunting: Boolean(e.bunting),
        }));
    }

    if (parsed['england-and-wales'].length > 0) {
      bankHolidaysCache = { data: parsed, fetchedAt: Date.now(), source: 'gov.uk' };
      return { data: parsed, source: 'gov.uk' };
    }
    throw new Error('GOV.UK response did not include expected upcoming bank holidays');
  } catch (err) {
    console.warn('Bank holiday live lookup fallback:', err instanceof Error ? err.message : String(err));
    bankHolidaysCache = { data: FALLBACK_BANK_HOLIDAYS, fetchedAt: Date.now(), source: 'fallback' };
    return { data: FALLBACK_BANK_HOLIDAYS, source: 'fallback' };
  }
}

const LETTER_OCR_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    startDate: { type: Type.STRING },
    letterDate: {
      type: Type.STRING,
      description: 'Date written/printed on the letter itself in YYYY-MM-DD (never DOB), or "" if missing.',
    },
    letterCategory: {
      type: Type.STRING,
      description: 'One of: "appointment", "clinical", "result", "referral", "discharge", "other".',
    },
    startTime: { type: Type.STRING },
    endTime: { type: Type.STRING },
    hospital: { type: Type.STRING },
    department: { type: Type.STRING },
    location: { type: Type.STRING },
    clinician: { type: Type.STRING },
    patientName: { type: Type.STRING },
    referenceNumber: { type: Type.STRING },
    contactPhone: { type: Type.STRING },
    checklist: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    notes: { type: Type.STRING },
    extractedSummary: { type: Type.STRING },
    searchableText: {
      type: Type.STRING,
      description: 'Plain text transcribed from all pages (prefixed with [Page 1], [Page 2], etc.) for full-text word search, up to 12000 characters.',
    },
    confidenceNote: { type: Type.STRING },
  },
  required: ['title', 'extractedSummary'],
};

const ALLOWED_TIMETABLE_MIMES = new Set<string>(['image/jpeg', 'image/png', 'image/webp']);

const TIMETABLE_SCAN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    detectedRotation: {
      type: Type.STRING,
      description: 'Detected timetable cycle: "single", "two_week", or "unknown".',
    },
    detectedWeekStyle: {
      type: Type.STRING,
      description: 'Whether 2-week labels use letters ("AB") or numbers ("12"), or "unknown".',
    },
    detectedWeek: {
      type: Type.STRING,
      description: 'Which week appears in this screenshot: "A", "B", "both", or "unknown".',
    },
    studentNameHint: {
      type: Type.STRING,
      description: 'Child/student first name if clearly shown as the pupil, else "".',
    },
    labelHint: {
      type: Type.STRING,
      description: 'Year group, class, or form tutor code if visible (e.g. "Year 8 · 8B"), else "".',
    },
    schoolNameHint: {
      type: Type.STRING,
      description: 'School name if clearly shown in screenshot, else "".',
    },
    confidenceNote: {
      type: Type.STRING,
      description: 'Brief note flagging any blurry, cut-off, or uncertain cells, or "" if clearly legible.',
    },
    lessons: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          week: {
            type: Type.STRING,
            description: '"A" for single-week, Week A, or Week 1; "B" for Week B or Week 2.',
          },
          day: {
            type: Type.INTEGER,
            description: 'Day of week: 1=Monday, 2=Tuesday, 3=Wednesday, 4=Thursday, 5=Friday.',
          },
          sourceDate: {
            type: Type.STRING,
            description: 'Printed calendar date resolved to YYYY-MM-DD whenever individual days OR weekly/daily list headers print a date (with or without year, e.g. "Mon 14 Dec", "Thursday 17th December", "14/12", resolving missing years using Reference today\'s date). Leave "" ONLY on undated weekly grids or single shared "Week commencing" headers.',
          },
          period: {
            type: Type.STRING,
            description: 'Short period label if shown (e.g. "P1", "1", "Reg", "Break", "Lunch"), else "".',
          },
          startTime: {
            type: Type.STRING,
            description: '24-hour HH:MM start time (e.g. "08:50"), or "" if not shown.',
          },
          endTime: {
            type: Type.STRING,
            description: '24-hour HH:MM end time (e.g. "09:50"), or "" if not shown.',
          },
          subject: {
            type: Type.STRING,
            description: 'Clean readable UK subject name (e.g. "Maths", "English", "PE", "Science").',
          },
          room: {
            type: Type.STRING,
            description: 'Room code or space if shown (e.g. "B12", "46", "Lab 3", "Sports Hall"), else "".',
          },
          teacher: {
            type: Type.STRING,
            description: 'Teacher name or staff initials if shown (e.g. "Mr Kemp", "Miss G L Henderson", "JKE"), else "".',
          },
          kind: {
            type: Type.STRING,
            description: 'One of "lesson", "registration", "break", or "club".',
          },
        },
        required: ['week', 'day', 'subject', 'kind'],
      },
    },
  },
  required: ['lessons'],
};

const WORK_ROTA_SCAN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    lastUpdatedStamp: {
      type: Type.STRING,
      description: 'Printed "Last updated: DD/MM/YYYY at HH:MM" timestamp text without the "Last updated:" prefix (e.g. "03/12/2026 at 21:53"), or "" if not shown.',
    },
    monthLabel: {
      type: Type.STRING,
      description: 'Visible month and year header (e.g. "December 2026"), or "" if not shown.',
    },
    confidenceNote: {
      type: Type.STRING,
      description: 'Concise note flagging any blurry, cropped, or uncertain cells/times, or "" if crisp and clear.',
    },
    entries: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          date: {
            type: Type.STRING,
            description: 'Strict calendar date in YYYY-MM-DD format (including rollover days from adjacent months if visible).',
          },
          code: {
            type: Type.STRING,
            description: 'Normalized shift code: one of "LD", "TW", "N", "D", or "DO".',
          },
          rawLabel: {
            type: Type.STRING,
            description: 'Exact short badge text as printed (e.g. "LD 1", "DO", "D 09:00", "TW", "TW 07:00", "N").',
          },
          startTime: {
            type: Type.STRING,
            description: 'Printed 24-hour HH:MM start time if explicitly shown on the badge (e.g. "09:00", "07:00"), else "".',
          },
          starred: {
            type: Type.BOOLEAN,
            description: 'True if the date has a yellow star/sunburst icon or corner-fold update marker underneath/on the shift badge.',
          },
          supersededCode: {
            type: Type.STRING,
            description: 'If a cell shows both an older badge (such as "DO") and an updated/starred shift badge, put the older code here ("DO", "LD", "TW", "N", "D"), else "".',
          },
          supersededRawLabel: {
            type: Type.STRING,
            description: 'Exact text of the older superseded badge in the same cell (e.g. "DO"), else "".',
          },
        },
        required: ['date', 'code', 'rawLabel', 'starred'],
      },
    },
  },
  required: ['entries'],
};

type RotaCode = 'LD' | 'TW' | 'N' | 'D' | 'DO';

function normalizeRotaShiftCode(rawCode: unknown, rawLabel: unknown): RotaCode | '' {
  const c = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  const l = typeof rawLabel === 'string' ? rawLabel.trim().toUpperCase() : '';
  const combined = c || l;
  if (!combined) return '';
  if (combined === 'DO' || /^D\/?O\b|\bDAY\s*OFF\b/.test(combined)) return 'DO';
  if (combined === 'LD' || /^LD\b|^LD\s*[0-9]+/.test(combined)) return 'LD';
  if (combined === 'TW' || /^TW\b/.test(combined)) return 'TW';
  if (combined === 'N' || /^N(\s|$|[0-9])/.test(combined)) return 'N';
  if (combined === 'D' || /^D(\s+[0-9]|$)/.test(combined)) return 'D';
  return '';
}

function normalizeRotaTime(raw: unknown): string {
  const exact = normalizeHHMM(raw);
  if (exact) return exact;
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const clippedZero = /^([0-9]{1,2}):0[(cCoO\[]?$/.exec(trimmed);
  if (clippedZero) {
    return normalizeHHMM(`${clippedZero[1]}:00`);
  }
  const clippedThirty = /^([0-9]{1,2}):3[(cCoO\[]?$/.exec(trimmed);
  if (clippedThirty) {
    return normalizeHHMM(`${clippedThirty[1]}:30`);
  }
  return '';
}

function normalizeHHMM(val: unknown): string {
  if (typeof val !== 'string') return '';
  const cleaned = val.trim().replace('.', ':');
  const m = /^([0-9]{1,2}):([0-9]{1,2})$/.exec(cleaned);
  if (!m) return '';
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return '';
  }
  const formatted = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  return TIME_RE.test(formatted) ? formatted : '';
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function buildValidatedISO(year: number, month: number, day: number): string {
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

function resolveYearlessDayMonthISO(
  dayNum: number,
  monthNum: number,
  referenceDateISO?: string
): string {
  const refISO =
    referenceDateISO && DATE_RE.test(referenceDateISO)
      ? referenceDateISO
      : new Date().toISOString().slice(0, 10);
  const refParts = refISO.split('-').map(Number);
  const refYear = refParts[0];
  const refUtcMs = Date.UTC(refYear, refParts[1] - 1, refParts[2]);
  let bestISO = '';
  let bestDist = Number.POSITIVE_INFINITY;

  for (const yr of [refYear - 1, refYear, refYear + 1]) {
    const candidate = buildValidatedISO(yr, monthNum, dayNum);
    if (!candidate) continue;
    const candMs = Date.UTC(yr, monthNum - 1, dayNum);
    const dist = Math.abs(candMs - refUtcMs);
    if (dist < bestDist) {
      bestDist = dist;
      bestISO = candidate;
    }
  }
  return bestISO;
}

/**
 * Normalises a printed banner date ("2026-10-05", "05/10/2026", "5th October 2026", "14 Dec", "14/12")
 * to strict validated YYYY-MM-DD, resolving year-less dates against `referenceDateISO`.
 */
function normalizeSourceDate(val: unknown, referenceDateISO?: string): string {
  if (typeof val !== 'string') return '';
  const s = val.trim().replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!s) return '';

  const isoMatch = /^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})$/.exec(s);
  if (isoMatch) {
    return buildValidatedISO(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // UK DD/MM/YYYY or DD-MM-YYYY
  const ukSlash = /^([0-9]{1,2})[\/.-]([0-9]{1,2})[\/.-]([0-9]{4})$/.exec(s);
  if (ukSlash) {
    return buildValidatedISO(Number(ukSlash[3]), Number(ukSlash[2]), Number(ukSlash[1]));
  }

  // e.g. "5th October 2026" or "Monday 21st Sept 2026"
  const ukWords = /(?:^|\s)([0-9]{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+([0-9]{4})$/.exec(s);
  if (ukWords) {
    const month = MONTH_NAME_MAP[ukWords[2].toLowerCase()];
    if (month) {
      return buildValidatedISO(Number(ukWords[3]), month, Number(ukWords[1]));
    }
  }

  // e.g. "October 5 2026"
  const monthFirstWithYear = /(?:^|\s)([A-Za-z]+)\s+([0-9]{1,2})(?:st|nd|rd|th)?\s+([0-9]{4})$/.exec(s);
  if (monthFirstWithYear) {
    const month = MONTH_NAME_MAP[monthFirstWithYear[1].toLowerCase()];
    if (month) {
      return buildValidatedISO(Number(monthFirstWithYear[3]), month, Number(monthFirstWithYear[2]));
    }
  }

  // Year-less UK word date: "14 Dec", "Mon 14th December"
  const ukWordsNoYear = /(?:^|\s)([0-9]{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)$/.exec(s);
  if (ukWordsNoYear) {
    const month = MONTH_NAME_MAP[ukWordsNoYear[2].toLowerCase()];
    if (month) {
      return resolveYearlessDayMonthISO(Number(ukWordsNoYear[1]), month, referenceDateISO);
    }
  }

  // Year-less Month-first: "Dec 14"
  const monthFirstNoYear = /(?:^|\s)([A-Za-z]+)\s+([0-9]{1,2})(?:st|nd|rd|th)?$/.exec(s);
  if (monthFirstNoYear) {
    const month = MONTH_NAME_MAP[monthFirstNoYear[1].toLowerCase()];
    if (month) {
      return resolveYearlessDayMonthISO(Number(monthFirstNoYear[2]), month, referenceDateISO);
    }
  }

  // Year-less UK DD/MM
  const ukSlashNoYear = /^([0-9]{1,2})[\/.-]([0-9]{1,2})$/.exec(s);
  if (ukSlashNoYear) {
    return resolveYearlessDayMonthISO(
      Number(ukSlashNoYear[1]),
      Number(ukSlashNoYear[2]),
      referenceDateISO
    );
  }

  return '';
}

/**
 * Deterministically maps a validated YYYY-MM-DD date to 1=Mon..5=Fri, or null for Sat/Sun.
 */
function isoDateToWeekday(iso: string): 1 | 2 | 3 | 4 | 5 | null {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(iso);
  if (!m) return null;
  const utcDay = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  if (utcDay >= 1 && utcDay <= 5) return utcDay as 1 | 2 | 3 | 4 | 5;
  return null;
}

function sanitizeStr(val: unknown, max: number): string {
  return typeof val === 'string' ? val.trim().replace(/\s+/g, ' ').slice(0, max) : '';
}

function sanitizeMultilineStr(val: unknown, max: number): string {
  return typeof val === 'string' ? val.trim().slice(0, max) : '';
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  const extraCorsOrigins = (process.env.ALLOWED_CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const allowedCorsOrigins = new Set<string>([
    'https://localhost',
    'capacitor://localhost',
    'ionic://localhost',
    'http://localhost',
    'http://localhost:3000',
    'http://localhost:5173',
    ...(process.env.APP_URL ? [process.env.APP_URL.trim().replace(/\/+$/, '')] : []),
    ...extraCorsOrigins,
  ]);

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (origin && allowedCorsOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Authorization');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const smallJson = express.json({ limit: '64kb' });
  const pasteJson = express.json({ limit: '96kb' });
  const scanJson = express.json({ limit: '12mb' });

  const bankLimiter = createRateLimiter(
    60,
    10 * 60 * 1000,
    'Too many bank holiday requests. Please wait a minute and try again.'
  );
  const councilLimiter = createRateLimiter(
    30,
    10 * 60 * 1000,
    'Too many council lookup requests. Please wait a minute and try again.'
  );
  const scanLimiter = createRateLimiter(
    40,
    10 * 60 * 1000,
    'Too many scans in a short window. Please wait a minute and try again.'
  );

  const asyncHandler =
    (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(fn(req, res, next)).catch(next);
    };

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Official GOV.UK Bank Holidays (defaults to england-and-wales)
  app.get('/api/bank-holidays', bankLimiter, asyncHandler(async (req: Request, res: Response) => {
    const rawDivision = typeof req.query.division === 'string' ? req.query.division.trim() : 'england-and-wales';
    if (!ALLOWED_DIVISIONS.has(rawDivision)) {
      res.status(400).json({ error: 'Invalid bank holiday region. Choose England and Wales, Scotland, or Northern Ireland.' });
      return;
    }
    const division = rawDivision as BankHolidayDivision;
    const { data, source } = await fetchGovUkBankHolidays();
    res.json({
      division,
      source,
      sourceUrl: 'https://www.gov.uk/bank-holidays',
      events: data[division] || [],
    });
  }));

  // Bridgend County Borough Council Rubbish & Recycling Lookup (default propertyId 100100490265)
  const BRIDGEND_PORTAL_ORIGIN = 'https://bridgendportal.azurewebsites.net';
  const DEFAULT_BRIDGEND_PROPERTY_ID = '100100490265';
  const BRIDGEND_PROPERTY_ID_RE = /^[0-9]{6,16}$/;
  const BIN_CACHE_TTL_MS = 3 * 60 * 60 * 1000;

  interface BridgendServiceRecord {
    serviceId: string;
    name: string;
    stream: 'recycling' | 'refuse' | 'food' | 'garden' | 'other';
    schedule: string;
    lastServiceDate: string; // YYYY-MM-DD or ''
    nextServiceDate: string; // YYYY-MM-DD or ''
  }

  interface BridgendCandidateProperty {
    propertyId: string;
    address: string;
  }

  interface BridgendLookupPayload {
    ok: boolean;
    status: 'ok' | 'ambiguous' | 'not_found' | 'blocked' | 'changed' | 'error';
    diagnosticCode: string;
    message: string;
    httpStatus?: number;
    portalUrl: string;
    propertyId: string;
    address: string;
    postcode: string;
    house: string;
    fetchedAt: string;
    cached: boolean;
    services: BridgendServiceRecord[];
    candidates: BridgendCandidateProperty[];
  }

  const bridgendCache = new Map<string, { payload: BridgendLookupPayload; fetchedAtMs: number }>();
  const binLimiter = createRateLimiter(
    30,
    10 * 60 * 1000,
    'Too many bin collection lookups. Please wait a minute and try again.'
  );

  function classifyBridgendService(name: string): BridgendServiceRecord['stream'] {
    const lower = name.toLowerCase();
    if (/recycl/.test(lower)) return 'recycling';
    if (/refuse|rubbish|sack|black\s*bag|residual|general\s*waste/.test(lower)) return 'refuse';
    if (/food/.test(lower)) return 'food';
    if (/garden|green/.test(lower)) return 'garden';
    return 'other';
  }

  function parseBridgendDateCell(rawHtml: string): string {
    const text = decodeHtmlEntities(rawHtml.replace(/<[^>]+>/g, ' '))
      .replace(/\b(?:Last|Next)\s+Service\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) return '';
    return normalizeSourceDate(text);
  }

  function parseBridgendPropertyHtml(
    html: string,
    propertyId: string,
    portalUrl: string
  ): BridgendLookupPayload {
    const fetchedAt = new Date().toISOString();
    const lowerHtml = html.toLowerCase();

    if (
      lowerHtml.includes('cf-browser-verification') ||
      lowerHtml.includes('attention required! | cloudflare') ||
      lowerHtml.includes('access denied') ||
      lowerHtml.includes('captcha')
    ) {
      return {
        ok: false,
        status: 'blocked',
        diagnosticCode: 'PORTAL_BOT_CHALLENGE',
        message: 'Bridgend portal presented a security or bot challenge and blocked automated access.',
        portalUrl,
        propertyId,
        address: '',
        postcode: '',
        house: '',
        fetchedAt,
        cached: false,
        services: [],
        candidates: [],
      };
    }

    if (
      lowerHtml.includes('property not found') ||
      lowerHtml.includes('unable to locate') ||
      lowerHtml.includes('no services found')
    ) {
      return {
        ok: false,
        status: 'not_found',
        diagnosticCode: 'PROPERTY_NOT_FOUND',
        message: `Bridgend portal could not find collection services for property ID ${propertyId}.`,
        portalUrl,
        propertyId,
        address: '',
        postcode: '',
        house: '',
        fetchedAt,
        cached: false,
        services: [],
        candidates: [],
      };
    }

    const mainMatch = /<div\s+id=["']main["'][^>]*>([\s\S]*?)<footer\b/i.exec(html);
    const scope = mainMatch ? mainMatch[1] : html;

    const addressMatch = /<p>\s*<strong>([^<]{4,180})<\/strong>\s*<\/p>/i.exec(scope);
    const address = addressMatch
      ? decodeHtmlEntities(addressMatch[1]).replace(/\s+/g, ' ').trim().slice(0, 180)
      : '';
    const postcodeMatch = address.match(/\b([A-Z]{1,2}[0-9][A-Z0-9]?\s*[0-9][A-Z]{2})\b/i);
    const postcode = postcodeMatch ? postcodeMatch[1].toUpperCase().replace(/\s+/, ' ') : '';

    const tableMatch = /<table\b[^>]*class=["'][^"']*table[^"']*["'][^>]*>([\s\S]*?)<\/table>/i.exec(scope);
    if (!tableMatch) {
      const isHomePage = lowerHtml.includes('find property') && lowerHtml.includes('search_property');
      return {
        ok: false,
        status: isHomePage ? 'not_found' : 'changed',
        diagnosticCode: isHomePage ? 'REDIRECTED_TO_SEARCH' : 'PORTAL_LAYOUT_CHANGED',
        message: isHomePage
          ? `Property ID ${propertyId} redirected back to Bridgend's property search form.`
          : 'Bridgend portal response did not contain the expected collection table. The portal markup may have changed.',
        portalUrl,
        propertyId,
        address,
        postcode,
        house: '',
        fetchedAt,
        cached: false,
        services: [],
        candidates: [],
      };
    }

    const services: BridgendServiceRecord[] = [];
    const tbodyMatch = /<tbody[^>]*>([\s\S]*?)<\/tbody>/i.exec(tableMatch[1]);
    const rowsHtml = tbodyMatch ? tbodyMatch[1] : tableMatch[1];
    const rowRe = /<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi;
    let rowMatch: RegExpExecArray | null;

    while ((rowMatch = rowRe.exec(rowsHtml)) !== null) {
      const attrs = rowMatch[1] || '';
      const rowInner = rowMatch[2] || '';
      if (/<th\b/i.test(rowInner)) continue;

      const serviceIdMatch = /service-id-([0-9]+)/i.exec(attrs);
      const serviceId = serviceIdMatch ? serviceIdMatch[1] : '';

      const tdServiceMatch = /<td\b[^>]*class=["'][^"']*service-name[^"']*["'][^>]*>([\s\S]*?)<\/td>/i.exec(rowInner);
      const tdScheduleMatch = /<td\b[^>]*class=["'][^"']*schedule[^"']*["'][^>]*>([\s\S]*?)<\/td>/i.exec(rowInner);
      const tdLastMatch = /<td\b[^>]*class=["'][^"']*last-service[^"']*["'][^>]*>([\s\S]*?)<\/td>/i.exec(rowInner);
      const tdNextMatch = /<td\b[^>]*class=["'][^"']*next-service[^"']*["'][^>]*>([\s\S]*?)<\/td>/i.exec(rowInner);

      let name = '';
      if (tdServiceMatch) {
        const anchorMatch = /<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(tdServiceMatch[1]);
        name = decodeHtmlEntities((anchorMatch ? anchorMatch[1] : tdServiceMatch[1]).replace(/<[^>]+>/g, ' '))
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120);
      }

      if (!name) continue;

      const schedule = tdScheduleMatch
        ? decodeHtmlEntities(tdScheduleMatch[1].replace(/<[^>]+>/g, ' '))
            .replace(/\bSchedule\b/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 120)
        : '';
      const lastServiceDate = tdLastMatch ? parseBridgendDateCell(tdLastMatch[1]) : '';
      const nextServiceDate = tdNextMatch ? parseBridgendDateCell(tdNextMatch[1]) : '';

      services.push({
        serviceId,
        name,
        stream: classifyBridgendService(name),
        schedule,
        lastServiceDate,
        nextServiceDate,
      });
    }

    if (services.length === 0) {
      return {
        ok: false,
        status: 'changed',
        diagnosticCode: 'NO_SERVICES_PARSED',
        message: 'Bridgend portal loaded a results table, but no collection rows could be parsed.',
        portalUrl,
        propertyId,
        address,
        postcode,
        house: '',
        fetchedAt,
        cached: false,
        services: [],
        candidates: [],
      };
    }

    return {
      ok: true,
      status: 'ok',
      diagnosticCode: 'OK',
      message: address
        ? `Loaded ${services.length} collection services for ${address}.`
        : `Loaded ${services.length} collection services from Bridgend portal.`,
      portalUrl,
      propertyId,
      address,
      postcode,
      house: '',
      fetchedAt,
      cached: false,
      services,
      candidates: [],
    };
  }

  function parseBridgendCandidateList(htmlFragment: string): BridgendCandidateProperty[] {
    const out: BridgendCandidateProperty[] = [];
    const seen = new Set<string>();
    const linkRe = /<a\b[^>]*href=["']\/property\/([0-9]{6,16})["'][^>]*>([\s\S]*?)(?:<\/a>|<\/li>|$)/gi;
    let m: RegExpExecArray | null;
    while ((m = linkRe.exec(htmlFragment)) !== null && out.length < 150) {
      const pid = m[1];
      if (seen.has(pid)) continue;
      seen.add(pid);
      const addr = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 180);
      if (addr) {
        out.push({ propertyId: pid, address: addr });
      }
    }
    return out;
  }

  function matchHouseCandidate(
    candidates: BridgendCandidateProperty[],
    rawHouse: string
  ): BridgendCandidateProperty | null {
    const q = rawHouse.trim().toLowerCase();
    if (!q || candidates.length === 0) return null;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const exactPrefixRe = new RegExp(`^${escaped}(?:\\b|\\s|,)`, 'i');
    const prefixMatches = candidates.filter((c) => exactPrefixRe.test(c.address));
    if (prefixMatches.length === 1) return prefixMatches[0];
    if (prefixMatches.length > 1) return prefixMatches[0];

    const tokenMatches = candidates.filter((c) => c.address.toLowerCase().includes(q));
    if (tokenMatches.length === 1) return tokenMatches[0];
    return null;
  }

  async function fetchBridgendPropertyById(propertyId: string): Promise<BridgendLookupPayload> {
    const portalUrl = `${BRIDGEND_PORTAL_ORIGIN}/property/${encodeURIComponent(propertyId)}`;
    const cached = bridgendCache.get(propertyId);
    if (cached && Date.now() - cached.fetchedAtMs < BIN_CACHE_TTL_MS && cached.payload.ok) {
      return { ...cached.payload, cached: true };
    }

    try {
      const resp = await fetch(portalUrl, {
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-GB,en;q=0.9',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(12_000),
      });

      const finalUrl = resp.url || portalUrl;
      if (!finalUrl.startsWith(BRIDGEND_PORTAL_ORIGIN)) {
        return {
          ok: false,
          status: 'blocked',
          diagnosticCode: 'UNEXPECTED_REDIRECT_ORIGIN',
          message: 'Bridgend portal redirected to an unexpected host.',
          httpStatus: resp.status,
          portalUrl,
          propertyId,
          address: '',
          postcode: '',
          house: '',
          fetchedAt: new Date().toISOString(),
          cached: false,
          services: [],
          candidates: [],
        };
      }

      if (resp.status === 403 || resp.status === 429) {
        return {
          ok: false,
          status: 'blocked',
          diagnosticCode: `HTTP_${resp.status}`,
          message: `Bridgend portal denied or rate-limited the request (HTTP ${resp.status}).`,
          httpStatus: resp.status,
          portalUrl,
          propertyId,
          address: '',
          postcode: '',
          house: '',
          fetchedAt: new Date().toISOString(),
          cached: false,
          services: [],
          candidates: [],
        };
      }

      if (resp.status === 404) {
        return {
          ok: false,
          status: 'not_found',
          diagnosticCode: 'HTTP_404',
          message: `Property ID ${propertyId} was not found on the Bridgend portal (HTTP 404).`,
          httpStatus: 404,
          portalUrl,
          propertyId,
          address: '',
          postcode: '',
          house: '',
          fetchedAt: new Date().toISOString(),
          cached: false,
          services: [],
          candidates: [],
        };
      }

      if (!resp.ok) {
        return {
          ok: false,
          status: 'error',
          diagnosticCode: `HTTP_${resp.status}`,
          message: `Bridgend portal returned HTTP ${resp.status}.`,
          httpStatus: resp.status,
          portalUrl,
          propertyId,
          address: '',
          postcode: '',
          house: '',
          fetchedAt: new Date().toISOString(),
          cached: false,
          services: [],
          candidates: [],
        };
      }

      const html = await readResponseWithCap(resp, MAX_COUNCIL_HTML_BYTES);
      const parsed = parseBridgendPropertyHtml(html, propertyId, finalUrl);
      parsed.httpStatus = resp.status;
      if (parsed.ok) {
        bridgendCache.set(propertyId, { payload: parsed, fetchedAtMs: Date.now() });
        if (bridgendCache.size > 60) {
          const oldest = bridgendCache.keys().next().value;
          if (oldest) bridgendCache.delete(oldest);
        }
      }
      return parsed;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = /timeout|abort/i.test(msg);
      return {
        ok: false,
        status: 'error',
        diagnosticCode: isTimeout ? 'PORTAL_TIMEOUT' : 'PORTAL_NETWORK_ERROR',
        message: isTimeout
          ? 'Bridgend portal took too long to respond. Showing any cached dates if available.'
          : `Could not reach Bridgend portal (${msg.slice(0, 120)}).`,
        portalUrl,
        propertyId,
        address: '',
        postcode: '',
        house: '',
        fetchedAt: new Date().toISOString(),
        cached: false,
        services: [],
        candidates: [],
      };
    }
  }

  async function searchBridgendByPostcodeOrHouse(
    postcode: string,
    house: string
  ): Promise<BridgendLookupPayload> {
    const searchQuery = postcode || house;
    const searchUrl = `${BRIDGEND_PORTAL_ORIGIN}/property/`;
    try {
      const formBody = new URLSearchParams({
        aj: 'true',
        gac: 'FALSE',
        search_property: searchQuery,
      });
      const resp = await fetch(searchUrl, {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_UA,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json, text/javascript, */*; q=0.01',
          'X-Requested-With': 'XMLHttpRequest',
          Referer: `${BRIDGEND_PORTAL_ORIGIN}/`,
          Origin: BRIDGEND_PORTAL_ORIGIN,
        },
        body: formBody.toString(),
        signal: AbortSignal.timeout(12_000),
      });

      if (resp.status === 403 || resp.status === 429) {
        return {
          ok: false,
          status: 'blocked',
          diagnosticCode: `SEARCH_HTTP_${resp.status}`,
          message: `Bridgend postcode search was blocked or rate-limited (HTTP ${resp.status}).`,
          httpStatus: resp.status,
          portalUrl: searchUrl,
          propertyId: '',
          address: '',
          postcode,
          house,
          fetchedAt: new Date().toISOString(),
          cached: false,
          services: [],
          candidates: [],
        };
      }

      if (!resp.ok) {
        return {
          ok: false,
          status: 'error',
          diagnosticCode: `SEARCH_HTTP_${resp.status}`,
          message: `Bridgend postcode search returned HTTP ${resp.status}.`,
          httpStatus: resp.status,
          portalUrl: searchUrl,
          propertyId: '',
          address: '',
          postcode,
          house,
          fetchedAt: new Date().toISOString(),
          cached: false,
          services: [],
          candidates: [],
        };
      }

      const rawText = await readResponseWithCap(resp, MAX_COUNCIL_HTML_BYTES);
      let jsonResp: { status?: string; result?: string; message?: string; errors?: unknown } | null = null;
      try {
        jsonResp = JSON.parse(rawText) as { status?: string; result?: string; message?: string; errors?: unknown };
      } catch {
        return {
          ok: false,
          status: 'changed',
          diagnosticCode: 'SEARCH_NON_JSON_RESPONSE',
          message: 'Bridgend postcode lookup returned an unexpected non-JSON response.',
          httpStatus: resp.status,
          portalUrl: searchUrl,
          propertyId: '',
          address: '',
          postcode,
          house,
          fetchedAt: new Date().toISOString(),
          cached: false,
          services: [],
          candidates: [],
        };
      }

      if (jsonResp?.status === 'REDIRECT' && typeof jsonResp.result === 'string') {
        const redirMatch = /\/property\/([0-9]{6,16})/.exec(jsonResp.result);
        if (redirMatch) {
          const direct = await fetchBridgendPropertyById(redirMatch[1]);
          return { ...direct, postcode: direct.postcode || postcode, house };
        }
      }

      const candidates = typeof jsonResp?.result === 'string' ? parseBridgendCandidateList(jsonResp.result) : [];
      if (candidates.length === 0) {
        return {
          ok: false,
          status: 'not_found',
          diagnosticCode: 'NO_MATCHING_ADDRESSES',
          message: `No Bridgend properties matched "${searchQuery}". Check the postcode or enter your property ID directly.`,
          httpStatus: resp.status,
          portalUrl: searchUrl,
          propertyId: '',
          address: '',
          postcode,
          house,
          fetchedAt: new Date().toISOString(),
          cached: false,
          services: [],
          candidates: [],
        };
      }

      if (candidates.length === 1) {
        const resolved = await fetchBridgendPropertyById(candidates[0].propertyId);
        return { ...resolved, postcode: resolved.postcode || postcode, house };
      }

      if (house) {
        const matched = matchHouseCandidate(candidates, house);
        if (matched) {
          const resolved = await fetchBridgendPropertyById(matched.propertyId);
          return { ...resolved, postcode: resolved.postcode || postcode, house };
        }
      }

      return {
        ok: false,
        status: 'ambiguous',
        diagnosticCode: 'MULTIPLE_ADDRESSES',
        message: `Found ${candidates.length} addresses for "${searchQuery}". Select your address or enter your house number.`,
        httpStatus: resp.status,
        portalUrl: searchUrl,
        propertyId: '',
        address: '',
        postcode,
        house,
        fetchedAt: new Date().toISOString(),
        cached: false,
        services: [],
        candidates,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = /timeout|abort/i.test(msg);
      return {
        ok: false,
        status: 'error',
        diagnosticCode: isTimeout ? 'SEARCH_TIMEOUT' : 'SEARCH_NETWORK_ERROR',
        message: isTimeout
          ? 'Bridgend postcode search timed out. Please try again or use your property ID.'
          : `Could not reach Bridgend postcode search (${msg.slice(0, 120)}).`,
        portalUrl: searchUrl,
        propertyId: '',
        address: '',
        postcode,
        house,
        fetchedAt: new Date().toISOString(),
        cached: false,
        services: [],
        candidates: [],
      };
    }
  }

  async function handleBridgendLookupRequest(req: Request, res: Response): Promise<void> {
    const src = req.method === 'POST' ? ((req.body || {}) as Record<string, unknown>) : (req.query as Record<string, unknown>);
    const rawPropId = typeof src.propertyId === 'string' ? src.propertyId.trim() : '';
    const rawPostcode = typeof src.postcode === 'string' ? src.postcode.trim().replace(/\s+/g, ' ').toUpperCase() : '';
    const rawHouse = typeof src.house === 'string' ? src.house.trim().replace(/\s+/g, ' ') : '';

    if (rawPropId && !BRIDGEND_PROPERTY_ID_RE.test(rawPropId)) {
      res.status(400).json({
        ok: false,
        status: 'error',
        diagnosticCode: 'INVALID_PROPERTY_ID',
        message: 'Property ID must be 6–16 digits.',
      });
      return;
    }
    if (rawPostcode && (!SAFE_QUERY_RE.test(rawPostcode) || rawPostcode.length < 3 || rawPostcode.length > 20)) {
      res.status(400).json({
        ok: false,
        status: 'error',
        diagnosticCode: 'INVALID_POSTCODE',
        message: 'Enter a valid Bridgend postcode or street name (3–20 characters).',
      });
      return;
    }
    if (rawHouse && (!SAFE_QUERY_RE.test(rawHouse) || rawHouse.length > 60)) {
      res.status(400).json({
        ok: false,
        status: 'error',
        diagnosticCode: 'INVALID_HOUSE',
        message: 'House number/name must be 1–60 alphanumeric characters.',
      });
      return;
    }

    // If postcode/house lookup is explicitly requested without an override propertyId, search first
    if (!rawPropId && (rawPostcode || rawHouse)) {
      const searchResult = await searchBridgendByPostcodeOrHouse(rawPostcode, rawHouse);
      res.status(searchResult.ok || searchResult.status === 'ambiguous' ? 200 : 502).json(searchResult);
      return;
    }

    const effectivePropertyId = rawPropId || DEFAULT_BRIDGEND_PROPERTY_ID;
    const result = await fetchBridgendPropertyById(effectivePropertyId);
    if (rawHouse && !result.house) result.house = rawHouse;
    if (rawPostcode && !result.postcode) result.postcode = rawPostcode;
    res.status(result.ok ? 200 : 502).json(result);
  }

  app.get('/api/bin-collection', binLimiter, asyncHandler(handleBridgendLookupRequest));
  app.post('/api/bin-collection', binLimiter, smallJson, asyncHandler(handleBridgendLookupRequest));

  // 3-Stage Local Council School Holiday Lookup (GOV.UK direct first -> Gemini Search -> Manual assist)
  app.post('/api/council-holidays', councilLimiter, smallJson, asyncHandler(async (req: Request, res: Response) => {
    const body = req.body as { query?: unknown; academicYear?: unknown } | undefined;
    const rawQuery = typeof body?.query === 'string' ? body.query.trim().replace(/\s+/g, ' ') : '';
    const rawYear = typeof body?.academicYear === 'string' ? body.academicYear.trim() : '2026-2027';

    if (!rawQuery || !SAFE_QUERY_RE.test(rawQuery)) {
      res.status(400).json({ error: 'Enter a valid UK postcode or local council name (2–80 characters).' });
      return;
    }
    if (!ALLOWED_YEARS.has(rawYear)) {
      res.status(400).json({ error: 'Select a supported academic year (2025-2026, 2026-2027, or 2027-2028).' });
      return;
    }

    let councilName = rawQuery;
    let resolvedViaPostcode = false;
    let postcode = '';
    let district = '';
    let county = '';
    let country = 'England';
    let suggestedDivision: BankHolidayDivision = 'england-and-wales';

    if (UK_POSTCODE_RE.test(rawQuery)) {
      try {
        const resolved = await resolvePostcode(rawQuery);
        if (resolved) {
          councilName = resolved.councilName;
          resolvedViaPostcode = true;
          postcode = resolved.postcode;
          district = resolved.district;
          county = resolved.county;
          country = resolved.country;
          suggestedDivision = resolved.suggestedDivision;
        }
      } catch (err) {
        console.warn('Postcodes.io lookup failed:', err instanceof Error ? err.message : String(err));
      }
    }

    const cacheKey = `${councilName.toLowerCase()}::${rawYear}`;
    const cachedEntry = councilCache.get(cacheKey);
    if (cachedEntry && Date.now() - cachedEntry.fetchedAt < COUNCIL_CACHE_TTL_MS && cachedEntry.result.status === 'ok') {
      res.json({ ...cachedEntry.result, postcode: postcode || cachedEntry.result.postcode, cached: true });
      return;
    }

    const allowNI = country.toLowerCase().includes('northern ireland');
    const sources: GroundingSource[] = [];
    const pushSource = (title: string, url: string) => {
      if (!url || !HTTP_URL_RE.test(url)) return;
      if (sources.some((s) => s.url === url)) return;
      sources.push({ title: title.slice(0, 100), url: url.slice(0, 400) });
    };

    // STAGE 1: Resolve official .gov.uk council term-dates URL via GOV.UK
    let officialUrl = '';
    const govMatch = await resolveOfficialCouncilTermUrl({
      postcode: postcode || (UK_POSTCODE_RE.test(rawQuery) ? rawQuery : ''),
      query: rawQuery,
      district,
      county,
      country,
    });

    if (govMatch) {
      officialUrl = govMatch.officialUrl;
      if (govMatch.matchedTitle && !resolvedViaPostcode && councilName.toLowerCase() === rawQuery.toLowerCase()) {
        councilName = govMatch.matchedTitle;
      }
      pushSource(`${councilName} — official term dates`, govMatch.officialUrl);
      pushSource('GOV.UK — School term and holiday dates', govMatch.govUkPageUrl);
    }

    const ai = getAiClient();
    let directFetchBlocked = false;

    // STAGE 2: Directly fetch and extract from the official .gov.uk council page
    if (officialUrl) {
      const fetched = await safeFetchOfficialGovHtml(officialUrl, allowNI);
      if (fetched) {
        officialUrl = fetched.finalUrl;
        let combinedText = htmlToStructuredText(fetched.html);

        // If a year-specific sub-page exists on the same council host and main text lacks dates, follow 1 hop
        const quickCheck = parseUkTermDatesDeterministic(combinedText, rawYear, `${councilName} (${rawYear})`);
        if (quickCheck.length < 3) {
          const subUrl = findYearSubpageUrl(fetched.html, fetched.finalUrl, rawYear);
          if (subUrl) {
            const subFetched = await safeFetchOfficialGovHtml(subUrl, allowNI);
            if (subFetched) {
              pushSource(`${councilName} (${rawYear})`, subFetched.finalUrl);
              combinedText = `${htmlToStructuredText(subFetched.html)}\n\n${combinedText}`;
            }
          }
        }

        const deterministicHolidays = parseUkTermDatesDeterministic(
          combinedText,
          rawYear,
          `${councilName} (${rawYear})`
        );

        // If the official .gov.uk table gave us a complete set (>= 5 school breaks), return immediately (fast, verbatim, zero AI quota)
        if (deterministicHolidays.filter((h) => h.category === 'school_holiday').length >= 5) {
          const result: CouncilLookupResult = {
            status: 'ok',
            sourceMode: 'official-page',
            councilName,
            officialUrl,
            resolvedViaPostcode,
            postcode,
            district,
            county,
            country,
            suggestedDivision,
            academicYear: rawYear,
            summaryNote:
              'Read directly from your council’s official .gov.uk term-dates page. Review each range and add any school-specific inset days before importing.',
            holidays: deterministicHolidays,
            sources: sources.slice(0, 6),
            cached: false,
          };
          councilCache.set(cacheKey, { result, fetchedAt: Date.now() });
          if (councilCache.size > 120) {
            const oldestKey = councilCache.keys().next().value;
            if (oldestKey) councilCache.delete(oldestKey);
          }
          res.json(result);
          return;
        }

        // Otherwise try Gemini structured extraction on the real fetched .gov.uk text (handles unusual layouts & prose inset notes)
        if (ai) {
          try {
            const aiParsed = await extractHolidaysFromTextWithGemini(ai, combinedText, councilName, rawYear);
            if (aiParsed.holidays.length >= deterministicHolidays.length && aiParsed.holidays.length > 0) {
              const result: CouncilLookupResult = {
                status: 'ok',
                sourceMode: 'official-page',
                councilName: aiParsed.councilResolved || councilName,
                officialUrl,
                resolvedViaPostcode,
                postcode,
                district,
                county,
                country,
                suggestedDivision,
                academicYear: rawYear,
                summaryNote:
                  aiParsed.summaryNote ||
                  'Extracted from your council’s official .gov.uk term-dates page. Review dates and add any school-specific inset days.',
                holidays: aiParsed.holidays,
                sources: sources.slice(0, 6),
                cached: false,
              };
              councilCache.set(cacheKey, { result, fetchedAt: Date.now() });
              if (councilCache.size > 120) {
                const oldestKey = councilCache.keys().next().value;
                if (oldestKey) councilCache.delete(oldestKey);
              }
              res.json(result);
              return;
            }
          } catch (err) {
            console.warn('Gemini parse of official page fell back to deterministic parser:', err instanceof Error ? err.message : String(err));
          }
        }

        // Partial deterministic results fallback (zero AI quota needed)
        if (deterministicHolidays.length > 0) {
          const result: CouncilLookupResult = {
            status: 'ok',
            sourceMode: 'official-page-parsed',
            councilName,
            officialUrl,
            resolvedViaPostcode,
            postcode,
            district,
            county,
            country,
            suggestedDivision,
            academicYear: rawYear,
            summaryNote:
              'Read directly from your council’s official .gov.uk term-dates page. Please review each range before importing—academies may set their own inset days.',
            holidays: deterministicHolidays,
            sources: sources.slice(0, 6),
            cached: false,
          };
          councilCache.set(cacheKey, { result, fetchedAt: Date.now() });
          if (councilCache.size > 120) {
            const oldestKey = councilCache.keys().next().value;
            if (oldestKey) councilCache.delete(oldestKey);
          }
          res.json(result);
          return;
        }
      } else {
        directFetchBlocked = true;
      }
    }

    // STAGE 3: Fallback to Gemini Google Search Grounding (if configured & within quota)
    if (ai) {
      const prompt = [
        `Find the official published UK local council school holiday dates and any council-recommended inset / staff training / non-pupil days for "${councilName}" for the ${rawYear} academic year.`,
        postcode ? `(Postcode ${postcode}, district: ${district || 'unknown'}, county: ${county || 'none'}, country: ${country}.)` : '',
        officialUrl ? `Prefer the official page: ${officialUrl}` : `Use official .gov.uk council term date pages wherever published.`,
        `Return ONLY valid JSON matching this exact shape (no extra prose outside JSON):`,
        `{"councilResolved":"Exact official council name","summaryNote":"One concise sentence","holidays":[{"title":"Autumn Half Term","startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","category":"school_holiday","note":"Brief context"}]}`,
        `Rules: Include Autumn half-term, Christmas holiday, Spring/February half-term, Easter holiday, May half-term, Summer holiday, and any council-designated inset days. Strict YYYY-MM-DD where endDate >= startDate.`,
      ]
        .filter(Boolean)
        .join('\n');

      try {
        const response = await generateWithFallback(ai, (model) => ({
          model,
          contents: prompt,
          config: {
            tools: [{ googleSearch: {} }],
            thinkingConfig: model === 'gemini-4-hydrogen' ? { thinkingLevel: ThinkingLevel.LOW } : undefined,
          },
        }));

        const parsed = extractJsonObject(response.text ?? '');
        const holidays = sanitizeHolidayListFromAi(parsed?.holidays, rawYear);

        const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        for (const chunk of rawChunks) {
          const uri = chunk?.web?.uri?.trim() || '';
          const title = chunk?.web?.title?.trim() || uri;
          if (uri && HTTP_URL_RE.test(uri)) {
            pushSource(title, uri);
          }
          if (sources.length >= 6) break;
        }

        if (holidays.length > 0) {
          const resolvedName =
            typeof parsed?.councilResolved === 'string' && parsed.councilResolved.trim().length >= 2
              ? parsed.councilResolved.trim().slice(0, 100)
              : councilName;
          const summaryNote =
            typeof parsed?.summaryNote === 'string' && parsed.summaryNote.trim().length > 0
              ? parsed.summaryNote.trim().slice(0, 320)
              : 'Review dates against your school newsletter—academies and individual schools often set their own inset days.';

          const result: CouncilLookupResult = {
            status: 'ok',
            sourceMode: 'web-search',
            councilName: resolvedName,
            officialUrl: officialUrl || sources[0]?.url || '',
            resolvedViaPostcode,
            postcode,
            district,
            county,
            country,
            suggestedDivision,
            academicYear: rawYear,
            summaryNote,
            holidays,
            sources: sources.slice(0, 6),
            cached: false,
          };
          councilCache.set(cacheKey, { result, fetchedAt: Date.now() });
          res.json(result);
          return;
        }
      } catch (err) {
        console.warn('Gemini search grounding unavailable:', err instanceof Error ? err.message : String(err));
      }
    }

    // GRACEFUL MANUAL ASSIST (returns exact official .gov.uk link + invites paste-text extraction)
    const assistMessage = officialUrl
      ? directFetchBlocked
        ? `${councilName}’s website blocks automated downloads, so we couldn’t read the table automatically. Open the official council link below, copy the ${rawYear.replace('-', '–')} term dates text, and paste it straight into the extractor.`
        : `We opened ${councilName}’s official page, but ${rawYear.replace('-', '–')} dates weren’t listed in a standard table (they may be inside a PDF or separate tab). Open the official link below and paste the term dates text to stage them instantly.`
      : `We couldn’t match "${rawQuery}" to an official GOV.UK council page automatically. Try a UK postcode (e.g. ME14 1XQ) or paste your school’s term dates text below.`;

    const assistResult: CouncilLookupResult = {
      status: 'manual_assist',
      sourceMode: 'manual-assist',
      councilName,
      officialUrl,
      resolvedViaPostcode,
      postcode,
      district,
      county,
      country,
      suggestedDivision,
      academicYear: rawYear,
      summaryNote: assistMessage,
      message: assistMessage,
      holidays: [],
      sources: sources.slice(0, 6),
      cached: false,
    };
    res.json(assistResult);
  }));

  // Paste Term Dates Text -> Structured Review Rows (zero-quota deterministic parser first, manual AI fallback optional)
  app.post('/api/parse-holiday-text', councilLimiter, pasteJson, asyncHandler(async (req: Request, res: Response) => {
    const body = req.body as
      | { text?: unknown; councilName?: unknown; academicYear?: unknown; allowAi?: unknown }
      | undefined;
    const rawText = typeof body?.text === 'string' ? body.text.trim() : '';
    const rawYear = typeof body?.academicYear === 'string' ? body.academicYear.trim() : '2026-2027';
    const allowAi = body?.allowAi === true;
    const councilName =
      typeof body?.councilName === 'string' && body.councilName.trim().length > 0
        ? body.councilName.trim().slice(0, 100)
        : 'School term dates';

    if (rawText.length < 12) {
      res.status(400).json({ error: 'Paste at least a line or two containing your school or council term dates.' });
      return;
    }
    if (rawText.length > MAX_PASTE_TEXT_CHARS) {
      res.status(400).json({ error: 'Pasted text is too long (maximum 40,000 characters).' });
      return;
    }
    if (!ALLOWED_YEARS.has(rawYear)) {
      res.status(400).json({ error: 'Select a supported academic year (2025-2026, 2026-2027, or 2027-2028).' });
      return;
    }

    const parsed = parseUkTermDatesDeterministic(rawText, rawYear, `${councilName} (pasted)`);
    if (parsed.length > 0) {
      res.json({
        status: 'ok',
        sourceMode: 'pasted-text-local',
        councilName,
        academicYear: rawYear,
        summaryNote:
          'Parsed locally from your pasted term dates (0 AI quota). Review each start and end date before importing.',
        holidays: parsed,
      });
      return;
    }

    const ai = getAiClient();
    if (allowAi && ai) {
      try {
        const aiParsed = await extractHolidaysFromTextWithGemini(ai, rawText, councilName, rawYear);
        if (aiParsed.holidays.length > 0) {
          res.json({
            status: 'ok',
            sourceMode: 'pasted-text',
            councilName: aiParsed.councilResolved || councilName,
            academicYear: rawYear,
            summaryNote:
              aiParsed.summaryNote ||
              'Extracted via AI text fallback. Check each row before importing.',
            holidays: aiParsed.holidays,
          });
          return;
        }
      } catch (err) {
        console.warn('Paste-text AI fallback error:', err instanceof Error ? err.message : String(err));
      }
    }

    res.status(422).json({
      error: `No ${rawYear.replace('-', '–')} holiday dates could be recognised in that text. Check that the academic year matches your pasted dates (e.g. "October half term: 26 October to 30 October 2026").`,
      canTryAi: !allowAi && Boolean(ai),
    });
  }));

  // Hospital / Clinic Letter OCR (appointments & archived clinical/result/referral letters; in-memory only, zero PII logged)
  app.post('/api/scan-letter', scanLimiter, scanJson, asyncHandler(async (req: Request, res: Response) => {
    const body = req.body as {
      mimeType?: unknown;
      dataBase64?: unknown;
      pages?: Array<{ mimeType?: unknown; dataBase64?: unknown }>;
      mode?: unknown;
    } | undefined;
    const scanMode = body?.mode === 'archive' ? 'archive' : 'appointment';

    const rawPages = Array.isArray(body?.pages) && body.pages.length > 0
      ? body.pages
      : [{ mimeType: body?.mimeType, dataBase64: body?.dataBase64 }];

    if (rawPages.length > 15) {
      res.status(400).json({ error: 'A maximum of 15 pages can be scanned in one letter.' });
      return;
    }

    const validatedPages: Array<{ mimeType: string; dataBase64: string }> = [];
    let totalRawBytes = 0;

    for (const p of rawPages) {
      const mt = typeof p?.mimeType === 'string' ? p.mimeType.trim().toLowerCase() : '';
      const b64 = typeof p?.dataBase64 === 'string' ? p.dataBase64.replace(/\s+/g, '') : '';
      if (!ALLOWED_SCAN_MIMES.has(mt)) {
        res.status(400).json({
          error: 'Unsupported file type. Upload a JPG, PNG, WebP photo or a PDF hospital letter.',
        });
        return;
      }
      if (b64.length < 100 || b64.length > MAX_SCAN_BASE64_CHARS) {
        res.status(400).json({
          error: 'Each page must be a valid image or PDF up to 8 MB.',
        });
        return;
      }
      if (!/^[A-Za-z0-9+/]+=*$/.test(b64)) {
        res.status(400).json({ error: 'Invalid file encoding.' });
        return;
      }
      totalRawBytes += Math.floor((b64.length * 3) / 4);
      if (totalRawBytes > MAX_SCAN_RAW_BYTES) {
        res.status(413).json({ error: 'Combined pages exceed the 8 MB upload limit.' });
        return;
      }
      if (!matchesDeclaredMime(mt, b64)) {
        res.status(400).json({
          error: 'One of the files does not look like a valid JPG, PNG, WebP photo or PDF. Please check and try again.',
        });
        return;
      }
      validatedPages.push({ mimeType: mt, dataBase64: b64 });
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Automatic letter reading is currently unavailable. You can still save the scanned copy and enter the letter date below.',
      });
      return;
    }

    const prompt = [
      scanMode === 'archive'
        ? `Read all ${validatedPages.length > 1 ? `${validatedPages.length} pages of ` : ''}this hospital, GP, specialist, or clinic letter (which may be a clinic outcome letter, test/scan result, referral, discharge summary, or general correspondence) and extract its key record details for archiving in letter-date order.`
        : `Read all ${validatedPages.length > 1 ? `${validatedPages.length} pages of ` : ''}this hospital, GP, dental, or clinic letter carefully and extract both the letter metadata and any scheduled calendar appointment details.`,
      `Rules:`,
      `- Leave any unclear or missing field as an empty string "" — NEVER guess or fabricate dates, times, names, or reference numbers.`,
      `- letterDate MUST be strict YYYY-MM-DD and represent the printed/written date of the letter itself (usually near the top letterhead/address; note UK letters use DD/MM/YYYY, e.g. 14/05/2026 -> 2026-05-14). NEVER put the patient's Date of Birth (DOB) in letterDate or startDate.`,
      `- startDate MUST be strict YYYY-MM-DD ONLY for a future/scheduled appointment or clinic visit date (leave "" if the letter is a summary, result, referral, or discharge note with no scheduled appointment).`,
      `- letterCategory must be one of: "appointment", "clinical" (clinic outcome / consultation letter), "result" (lab, blood, x-ray, or scan result), "referral", "discharge", or "other".`,
      `- startTime and endTime must be 24-hour HH:MM (e.g. 14:30), or "" if not an appointment or not listed.`,
      `- title should be concise and friendly for a family record (e.g. "Paediatric ENT Clinic", "MRI Scan Results", "Dermatology Follow-Up Letter").`,
      `- checklist should list up to 8 short preparation instructions if applicable (or [] for non-appointment archive letters).`,
      `- extractedSummary should be a crisp plain-language summary (2–5 sentences) covering all pages: findings, next steps, or clinic instructions.`,
      `- searchableText should contain clean plain text across all pages tagged with "[Page 1]", "[Page 2]", etc. for word lookup.`,
      `- confidenceNote should briefly flag anything blurry, cut off, or worth double-checking (or "" if clearly legible).`,
      `- Return ONLY raw JSON matching the schema—omit explanations and markdown fences.`,
    ].join('\n');

    const contentParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    validatedPages.forEach((p, idx) => {
      if (validatedPages.length > 1) {
        contentParts.push({ text: `Page ${idx + 1}:` });
      }
      contentParts.push({ inlineData: { mimeType: p.mimeType, data: p.dataBase64 } });
    });
    contentParts.push({ text: prompt });

    try {
      const response = await generateWithFallback(ai, (model) => ({
        model,
        contents: [
          {
            role: 'user',
            parts: contentParts,
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: LETTER_OCR_SCHEMA,
          maxOutputTokens: 4096,
          thinkingConfig:
            model === 'gemini-4-hydrogen'
              ? { thinkingLevel: ThinkingLevel.LOW }
              : { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      }));

      const parsed = extractJsonObject(response.text ?? '');
      if (!parsed) {
        res.status(422).json({
          error: 'Could not read clear details from that file. You can still save the scanned letter and fill in the fields manually.',
        });
        return;
      }

      const rawStartDate = sanitizeStr(parsed.startDate, 10);
      const rawLetterDate = sanitizeStr(parsed.letterDate, 10);
      const rawCategory = sanitizeStr(parsed.letterCategory, 20).toLowerCase();
      const allowedCategories = new Set(['appointment', 'clinical', 'result', 'referral', 'discharge', 'other']);
      const letterCategory = (
        allowedCategories.has(rawCategory)
          ? rawCategory
          : scanMode === 'archive'
            ? 'other'
            : 'appointment'
      ) as OCRScanPayload['letterCategory'];
      const rawStartTime = sanitizeStr(parsed.startTime, 5);
      const rawEndTime = sanitizeStr(parsed.endTime, 5);
      const rawChecklist = Array.isArray(parsed.checklist)
        ? parsed.checklist
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .map((item) => item.trim().replace(/\s+/g, ' ').slice(0, 140))
            .slice(0, 8)
        : [];

      const validStartDate = isValidCalendarDate(rawStartDate) ? rawStartDate : '';
      const validLetterDate = isValidCalendarDate(rawLetterDate) ? rawLetterDate : '';

      const extracted: OCRScanPayload = {
        title:
          sanitizeStr(parsed.title, 140) ||
          (scanMode === 'archive' ? 'Hospital Letter' : 'Hospital Appointment'),
        startDate: validStartDate,
        letterDate: validLetterDate || (scanMode === 'archive' ? validStartDate : ''),
        letterCategory,
        startTime: TIME_RE.test(rawStartTime) ? rawStartTime : '',
        endTime: TIME_RE.test(rawEndTime) ? rawEndTime : '',
        hospital: sanitizeStr(parsed.hospital, 140),
        department: sanitizeStr(parsed.department, 120),
        location: sanitizeStr(parsed.location, 160),
        clinician: sanitizeStr(parsed.clinician, 120),
        patientName: sanitizeStr(parsed.patientName, 80),
        referenceNumber: sanitizeStr(parsed.referenceNumber, 60),
        contactPhone: sanitizeStr(parsed.contactPhone, 40),
        checklist: rawChecklist,
        notes: sanitizeMultilineStr(parsed.notes, 1800),
        extractedSummary: sanitizeMultilineStr(parsed.extractedSummary, 2800),
        searchableText: sanitizeMultilineStr(parsed.searchableText, 12000),
        confidenceNote: sanitizeStr(parsed.confidenceNote, 240),
      };

      res.json({ ok: true, extracted });
    } catch (err) {
      // Never log letter contents, keys, or raw error bodies that could carry request fragments
      const classified = classifyGeminiError(err);
      if (classified.kind === 'quota') {
        console.info(`Letter scan deferred (HTTP 429, ${classified.reasonCode})`);
        res.status(429).json({
          error: 'Automatic reading quota is temporarily busy. Wait a moment and tap Retry reading, or fill in the appointment details manually below.',
        });
        return;
      }
      if (classified.kind === 'auth') {
        console.warn(`Letter scan failed (HTTP 503, ${classified.reasonCode})`);
        res.status(503).json({
          error: 'Automatic letter reading could not authorise with the configured API key. Please check your key in Settings > Secrets, or enter the appointment details manually below.',
        });
        return;
      }
      if (classified.kind === 'invalid_argument') {
        console.info(`Letter scan rejected image (HTTP 422, ${classified.reasonCode})`);
        res.status(422).json({
          error: 'That image couldn’t be processed cleanly. Try tapping Adjust scan to crop closer to the page, switch to Original look, or enter the details manually below.',
        });
        return;
      }
      if (classified.kind === 'timeout') {
        console.info(`Letter scan timed out (HTTP 504, ${classified.reasonCode})`);
        res.status(504).json({
          error: 'Letter reading took too long to respond. Tap Retry reading to try again, or enter the appointment details manually below.',
        });
        return;
      }
      console.info(`Letter scan upstream busy (HTTP 503, ${classified.reasonCode})`);
      res.status(503).json({
        error: 'The letter reading service is temporarily busy due to high demand. Tap Retry reading in a moment, or enter the appointment details manually below.',
      });
    }
  }));

  // UK School Lesson Timetable Screenshot OCR (SIMS ID / SIMS Parent; in-memory only, zero disk writes)
  app.post('/api/scan-timetable', scanLimiter, scanJson, asyncHandler(async (req: Request, res: Response) => {
    const body = req.body as {
      mimeType?: unknown;
      dataBase64?: unknown;
      hintRotation?: unknown;
      hintWeek?: unknown;
      hintWeekStyle?: unknown;
      hintDay?: unknown;
      referenceDate?: unknown;
    } | undefined;

    const mimeType = typeof body?.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const rawBase64 = typeof body?.dataBase64 === 'string' ? body.dataBase64.replace(/\s+/g, '') : '';
    const rawRefDate = sanitizeStr(body?.referenceDate, 10);
    const referenceDate = isValidCalendarDate(rawRefDate)
      ? rawRefDate
      : new Date().toISOString().slice(0, 10);
    const hintRotation =
      body?.hintRotation === 'single' || body?.hintRotation === 'two_week'
        ? body.hintRotation
        : 'auto';
    const hintWeek =
      body?.hintWeek === 'A' || body?.hintWeek === 'B' || body?.hintWeek === 'both'
        ? body.hintWeek
        : 'auto';
    const hintWeekStyle =
      body?.hintWeekStyle === 'AB' || body?.hintWeekStyle === '12' ? body.hintWeekStyle : 'auto';
    const hintDayNum = Number(body?.hintDay);
    const hintDay =
      hintDayNum === 1 || hintDayNum === 2 || hintDayNum === 3 || hintDayNum === 4 || hintDayNum === 5
        ? hintDayNum
        : 0;

    if (!ALLOWED_TIMETABLE_MIMES.has(mimeType)) {
      res.status(400).json({
        error: 'Unsupported file type. Please upload a PNG, JPG, or WebP screenshot of the timetable.',
      });
      return;
    }

    if (rawBase64.length < 100 || rawBase64.length > MAX_SCAN_BASE64_CHARS) {
      res.status(400).json({
        error: 'Screenshot must be a valid image up to 8 MB.',
      });
      return;
    }

    if (!/^[A-Za-z0-9+/]+=*$/.test(rawBase64)) {
      res.status(400).json({ error: 'Invalid image encoding.' });
      return;
    }

    const estimatedBytes = Math.floor((rawBase64.length * 3) / 4);
    if (estimatedBytes > MAX_SCAN_RAW_BYTES) {
      res.status(413).json({ error: 'Screenshot exceeds the 8 MB upload limit.' });
      return;
    }

    if (!matchesDeclaredMime(mimeType, rawBase64)) {
      res.status(400).json({
        error: 'That file does not look like a valid PNG, JPG, or WebP screenshot.',
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Automatic timetable reading is currently unavailable. You can still add lessons manually.',
      });
      return;
    }

    const dayNames = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
    const hints: string[] = [];
    if (hintRotation === 'single') {
      hints.push('User hint: This is a single 1-week Monday–Friday timetable (use week "A" for all slots).');
    } else if (hintRotation === 'two_week') {
      hints.push('User hint: This child has a 2-week rotating timetable.');
    }
    if (hintWeek === 'A') {
      hints.push('User hint: This screenshot shows Week A / Week 1 (set week to "A" unless both weeks are clearly visible).');
    } else if (hintWeek === 'B') {
      hints.push('User hint: This screenshot shows Week B / Week 2 (set week to "B" unless both weeks are clearly visible).');
    } else if (hintWeek === 'both') {
      hints.push('User hint: This screenshot contains BOTH Week A/1 and Week B/2.');
    }
    if (hintWeekStyle === '12') {
      hints.push('User hint: School labels weeks as Week 1 / Week 2 (map Week 1 -> "A", Week 2 -> "B").');
    }
    if (hintDay >= 1 && hintDay <= 5) {
      hints.push(`User hint: If this is a single-day screenshot without a clear weekday header, assign day=${hintDay} (${dayNames[hintDay]}).`);
    }

    const prompt = [
      'Read this UK school lesson timetable screenshot carefully (SIMS ID, SIMS Parent, ClassCharts, Arbor, Bromcom, or school timetable sheet) and extract every visible period/lesson accurately.',
      `Reference today's date: ${referenceDate} (use this to resolve the year whenever dates are printed without a year, e.g. "Mon 14 Dec", "Thursday 17 Dec", or "14/12").`,
      ...hints,
      'Rules:',
      '- Map weekdays strictly: 1=Monday, 2=Tuesday, 3=Wednesday, 4=Thursday, 5=Friday. Skip Saturday/Sunday if empty.',
      '- If a single image shows BOTH weeks (e.g. Week A/1 and Week B/2 side by side or stacked), extract every lesson for both weeks with week="A" and week="B" across Monday–Friday.',
      '- Recognise SIMS column/row prefixes like "Mon:1"/"1Mon"/"Mon A" (week="A") and "Mon:2"/"2Mon"/"Mon B" (week="B"). Map Week 1 -> "A" and Week 2 -> "B". If only one week is shown without a hint, use week="A".',
      '- Whenever individual day banners, daily/weekly lists, or column headers print calendar dates (with or without a year, e.g. "Today · 10th Dec", "Mon 14 Dec", "Thursday 17 Dec", "14/12"), match each lesson to the header directly above it and put that resolved YYYY-MM-DD date into `sourceDate`. Leave `sourceDate` as "" ONLY on undated weekly grids or when a single "Week commencing" date spans multiple weekdays.',
      '- Extract startTime and endTime in 24-hour HH:MM (e.g. "08:50", "13:55"). Convert 12-hour afternoon school times sensibly (e.g. 1:30–2:30 -> 13:30–14:30). Leave "" if times are not shown.',
      '- Expand unambiguous short UK school subject abbreviations (e.g. Ma/Mat -> Maths, En/Eng -> English, Sc/Sci -> Science, Bi -> Biology, Ch -> Chemistry, Ph -> Physics, Hi -> History, Gg/Ge -> Geography, Fr -> French, Sp -> Spanish, Re/Rs -> RE, Pe -> PE, Dt -> Design & Technology, Ft -> Food Tech, Cs/Comp -> Computing, Mu -> Music, Ar -> Art, Dr -> Drama, Pshe -> PSHE). Strip messy class set codes like "8x/Ma1" if the subject is clear.',
      '- Extract room and teacher naturally if shown (e.g. "46 | Miss G L Henderson" -> room="46", teacher="Miss G L Henderson"). Leave room or teacher as "" if not shown—never guess or invent.',
      '- Set kind to "registration" for AM/PM Reg, Tutor, Form, or Assembly; "break" for Break, Recess, or Lunch; "club" for before/after-school clubs; and "lesson" for all taught classes.',
      '- Ignore phone status bars, left navigation icons, and parent greeting headers like "Hello ...". Use confidenceNote briefly only if any cells are blurry or cut off.',
      '- Return ONLY raw JSON matching the schema—omit explanations, markdown fences, and raw OCR text echoing.',
    ].join('\n');

    try {
      const response = await generateWithFallback(
        ai,
        (model) => ({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType, data: rawBase64 } },
                { text: prompt },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
            responseSchema: TIMETABLE_SCAN_SCHEMA,
            maxOutputTokens: 4096,
            thinkingConfig:
              model === 'gemini-4-hydrogen' ? { thinkingLevel: ThinkingLevel.LOW } : undefined,
          },
        }),
        { timeoutMs: 50_000 }
      );

      const parsed = extractJsonObject(response.text ?? '');
      if (!parsed || !Array.isArray(parsed.lessons)) {
        res.status(422).json({
          error: 'Could not read timetable rows from that screenshot. Try a clearer crop of the lesson grid, or add lessons manually.',
        });
        return;
      }

      const defaultWeek: 'A' | 'B' = hintWeek === 'B' ? 'B' : 'A';
      const rawLessonWeeks = parsed.lessons.map((item) => {
        const w =
          item && typeof item === 'object' && typeof (item as Record<string, unknown>).week === 'string'
            ? String((item as Record<string, unknown>).week).trim().toUpperCase()
            : '';
        return w === 'B' || w === '2' || w === 'WEEK B' || w === 'WEEK 2' ? 'B' : w ? 'A' : '';
      });
      const modelFoundBothWeeks =
        rawLessonWeeks.includes('A') && rawLessonWeeks.includes('B');
      const lessons: Array<{
        id: string;
        week: 'A' | 'B';
        day: 1 | 2 | 3 | 4 | 5;
        sourceDate?: string;
        period: string;
        startTime: string;
        endTime: string;
        subject: string;
        room: string;
        teacher: string;
        kind: 'lesson' | 'registration' | 'break' | 'club';
      }> = [];
      const matchedDatesMap = new Map<string, 1 | 2 | 3 | 4 | 5>();
      const dedupeKeys = new Set<string>();

      const parseWeekdayValue = (val: unknown): 1 | 2 | 3 | 4 | 5 | null => {
        if (typeof val === 'number' && Number.isFinite(val)) {
          const n = Math.trunc(val);
          return n >= 1 && n <= 5 ? (n as 1 | 2 | 3 | 4 | 5) : null;
        }
        if (typeof val === 'string') {
          const trimmed = val.trim().toLowerCase();
          const asNum = Number(trimmed);
          if (Number.isInteger(asNum) && asNum >= 1 && asNum <= 5) {
            return asNum as 1 | 2 | 3 | 4 | 5;
          }
          if (/^mon/.test(trimmed)) return 1;
          if (/^tue/.test(trimmed)) return 2;
          if (/^wed/.test(trimmed)) return 3;
          if (/^thu/.test(trimmed)) return 4;
          if (/^fri/.test(trimmed)) return 5;
        }
        return null;
      };

      // Guard against a single week-commencing header date collapsing multiple days into Monday
      const rawWeekdaysSeen = new Set<number>();
      const rawSourceDatesSeen = new Set<string>();
      for (const rawItem of parsed.lessons) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const rec = rawItem as Record<string, unknown>;
        const wd = parseWeekdayValue(rec.day);
        if (wd) rawWeekdaysSeen.add(wd);
        const sd = normalizeSourceDate(rec.sourceDate, referenceDate);
        if (sd) rawSourceDatesSeen.add(sd);
      }
      const singleSharedHeaderDate =
        rawWeekdaysSeen.size > 1 && rawSourceDatesSeen.size === 1;

      for (let idx = 0; idx < parsed.lessons.length && lessons.length < 120; idx++) {
        const raw = parsed.lessons[idx] as Record<string, unknown> | null;
        if (!raw || typeof raw !== 'object') continue;
        const subject = sanitizeStr(raw.subject, 60);
        if (!subject) continue;

        const rawWeek = typeof raw.week === 'string' ? raw.week.trim().toUpperCase() : '';
        let week: 'A' | 'B' =
          rawWeek === 'B' || rawWeek === '2' || rawWeek === 'WEEK B' || rawWeek === 'WEEK 2'
            ? 'B'
            : rawWeek === 'A' || rawWeek === '1' || rawWeek === 'WEEK A' || rawWeek === 'WEEK 1'
              ? 'A'
              : defaultWeek;
        if (hintRotation === 'single' && !modelFoundBothWeeks) week = 'A';
        if (hintWeek === 'A' && !modelFoundBothWeeks) week = 'A';
        if (hintWeek === 'B' && !modelFoundBothWeeks) week = 'B';

        const parsedDay = parseWeekdayValue(raw.day);
        const sourceDate = singleSharedHeaderDate ? '' : normalizeSourceDate(raw.sourceDate, referenceDate);
        let day: 1 | 2 | 3 | 4 | 5 | null = null;
        if (sourceDate) {
          day = isoDateToWeekday(sourceDate);
          if (!day) continue; // Ignore weekend dates if printed
          matchedDatesMap.set(sourceDate, day);
        } else {
          day =
            parsedDay ??
            (hintDay >= 1 && hintDay <= 5 ? (hintDay as 1 | 2 | 3 | 4 | 5) : null);
        }
        if (!day) continue;

        const period = sanitizeStr(raw.period, 20);
        const startTime = normalizeHHMM(raw.startTime);
        const endTime = normalizeHHMM(raw.endTime);

        let rawRoomStr =
          typeof raw.room === 'string'
            ? raw.room
            : typeof raw.room === 'number' && Number.isFinite(raw.room)
              ? String(raw.room)
              : '';
        let rawTeacherStr = typeof raw.teacher === 'string' ? raw.teacher : '';

        if (rawTeacherStr.includes('|')) {
          const pipeIdx = rawTeacherStr.indexOf('|');
          const leftPart = rawTeacherStr.slice(0, pipeIdx).trim();
          const rightPart = rawTeacherStr.slice(pipeIdx + 1).trim();
          if (!rawRoomStr.trim() && leftPart) rawRoomStr = leftPart;
          rawTeacherStr = rightPart;
        }
        if (rawRoomStr.includes('|')) {
          const pipeIdx = rawRoomStr.indexOf('|');
          const leftPart = rawRoomStr.slice(0, pipeIdx).trim();
          const rightPart = rawRoomStr.slice(pipeIdx + 1).trim();
          rawRoomStr = leftPart;
          if (!rawTeacherStr.trim() && rightPart) rawTeacherStr = rightPart;
        }

        const room = sanitizeStr(rawRoomStr.replace(/^[|¦\s]+|[|¦\s]+$/g, ''), 32);
        const teacher = sanitizeStr(rawTeacherStr.replace(/^[|¦\s]+|[|¦\s]+$/g, ''), 50);
        const rawKind = typeof raw.kind === 'string' ? raw.kind.trim().toLowerCase() : '';
        const kind: 'lesson' | 'registration' | 'break' | 'club' =
          rawKind === 'registration' || rawKind === 'break' || rawKind === 'club'
            ? rawKind
            : /^(break|lunch|recess)$/i.test(subject)
              ? 'break'
              : /^(am\s*reg|pm\s*reg|reg|registration|tutor|form\s*time|assembly)$/i.test(subject)
                ? 'registration'
                : 'lesson';

        const dKey = `${week}|${day}|${startTime || period.toLowerCase()}|${subject.toLowerCase()}`;
        if (dedupeKeys.has(dKey)) continue;
        dedupeKeys.add(dKey);

        lessons.push({
          id: `lsn_${Date.now().toString(36)}_${idx}`,
          week,
          day,
          ...(sourceDate ? { sourceDate } : {}),
          period,
          startTime,
          endTime,
          subject,
          room,
          teacher,
          kind,
        });
      }

      if (lessons.length === 0) {
        res.status(422).json({
          error: 'No lessons could be read from that image. Check that the screenshot shows the timetable clearly and try again.',
        });
        return;
      }

      const rawRot = typeof parsed.detectedRotation === 'string' ? parsed.detectedRotation.trim() : '';
      const hasBothWeeks = lessons.some((l) => l.week === 'A') && lessons.some((l) => l.week === 'B');
      const detectedRotation =
        rawRot === 'two_week' || hasBothWeeks
          ? 'two_week'
          : rawRot === 'single'
            ? 'single'
            : 'unknown';

      const rawStyle = typeof parsed.detectedWeekStyle === 'string' ? parsed.detectedWeekStyle.trim() : '';
      const detectedWeekStyle = rawStyle === 'AB' || rawStyle === '12' ? rawStyle : 'unknown';

      const rawDetWeek = typeof parsed.detectedWeek === 'string' ? parsed.detectedWeek.trim() : '';
      const detectedWeek =
        hasBothWeeks
          ? 'both'
          : rawDetWeek === 'A' || rawDetWeek === 'B' || rawDetWeek === 'both'
            ? rawDetWeek
            : 'unknown';

      const matchedDates = Array.from(matchedDatesMap.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, day]) => ({ date, day }));

      res.json({
        ok: true,
        extracted: {
          detectedRotation,
          detectedWeekStyle,
          detectedWeek,
          studentNameHint: sanitizeStr(parsed.studentNameHint, 40),
          labelHint: sanitizeStr(parsed.labelHint, 60),
          schoolNameHint: sanitizeStr(parsed.schoolNameHint, 80),
          confidenceNote: sanitizeStr(parsed.confidenceNote, 240),
          matchedDates,
          lessons,
        },
      });
    } catch (err) {
      const classified = classifyGeminiError(err);
      if (classified.kind === 'quota') {
        console.info(`Timetable scan deferred (HTTP 429, ${classified.reasonCode})`);
        res.status(429).json({
          error: 'Automatic reading quota is temporarily busy. Wait a moment and retry, or paste your timetable text / enter lessons manually.',
        });
        return;
      }
      if (classified.kind === 'auth') {
        console.warn(`Timetable scan failed (HTTP 503, ${classified.reasonCode})`);
        res.status(503).json({
          error: 'Automatic timetable reading could not authorise with the configured API key. Please check Settings > Secrets, or add lessons manually.',
        });
        return;
      }
      if (classified.kind === 'timeout') {
        console.info(`Timetable scan timed out (HTTP 504, ${classified.reasonCode})`);
        res.status(504).json({
          error: 'Reading that screenshot took too long. Try cropping to one week per screenshot or retry in a moment.',
        });
        return;
      }
      if (classified.kind === 'invalid_argument') {
        console.info(`Timetable scan rejected image (HTTP 422, ${classified.reasonCode})`);
        res.status(422).json({
          error: 'That screenshot could not be processed cleanly. Please try saving a fresh PNG or JPG screenshot.',
        });
        return;
      }
      console.info(`Timetable scan upstream busy (HTTP 503, ${classified.reasonCode})`);
      res.status(503).json({
        error: 'The timetable reading service is temporarily busy due to high demand. Retry shortly, paste timetable text, or enter lessons manually.',
      });
    }
  }));

  // Work Rota Screenshot OCR (LD / TW / N / D / DO + Starred Update Markers; in-memory only)
  app.post('/api/scan-work-rota', scanLimiter, scanJson, asyncHandler(async (req: Request, res: Response) => {
    const body = req.body as {
      mimeType?: unknown;
      dataBase64?: unknown;
      referenceDate?: unknown;
    } | undefined;
    const mimeType = typeof body?.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const rawBase64 = typeof body?.dataBase64 === 'string' ? body.dataBase64.replace(/\s+/g, '') : '';
    const rawRefDate = sanitizeStr(body?.referenceDate, 10);
    const referenceDate = isValidCalendarDate(rawRefDate)
      ? rawRefDate
      : new Date().toISOString().slice(0, 10);

    if (!ALLOWED_TIMETABLE_MIMES.has(mimeType)) {
      res.status(400).json({
        error: 'Unsupported file type. Please upload a PNG, JPG, or WebP screenshot of the work rota.',
      });
      return;
    }

    if (rawBase64.length < 100 || rawBase64.length > MAX_SCAN_BASE64_CHARS) {
      res.status(400).json({
        error: 'Screenshot must be a valid image up to 8 MB.',
      });
      return;
    }

    if (!/^[A-Za-z0-9+/]+=*$/.test(rawBase64)) {
      res.status(400).json({ error: 'Invalid image encoding.' });
      return;
    }

    const estimatedBytes = Math.floor((rawBase64.length * 3) / 4);
    if (estimatedBytes > MAX_SCAN_RAW_BYTES) {
      res.status(413).json({ error: 'Screenshot exceeds the 8 MB upload limit.' });
      return;
    }

    if (!matchesDeclaredMime(mimeType, rawBase64)) {
      res.status(400).json({
        error: 'That file does not look like a valid PNG, JPG, or WebP screenshot.',
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Automatic rota reading is currently unavailable. Please try again in a moment.',
      });
      return;
    }

    const prompt = [
      'Read this mobile/web healthcare or shift work rota calendar screenshot carefully and extract EVERY shift or day-off badge with its exact calendar date.',
      `Reference today's date: ${referenceDate} (use this if the month header omits the year).`,
      'Strict rules:',
      '- CALENDAR GRID & ROLLOVER DATES: Identify the header month and year (e.g. "December 2026") and the weekday column headers (e.g. "S M T W T F S" = Sunday..Saturday, or "M T W T F S S" = Monday..Sunday). Map EVERY date cell accurately to strict "YYYY-MM-DD". Include BOTH main-month dates AND faded/greyed rollover dates from adjacent months (e.g. Jan 1–9 shown under December 2026 -> "2027-01-03", "2027-01-07", "2027-01-09").',
      '- LAST UPDATED STAMP: Extract the "Last updated: DD/MM/YYYY at HH:MM" text into `lastUpdatedStamp` (e.g. "03/12/2026 at 21:53"), or "" if absent.',
      '- SHIFT CODES: Map badge text to normalized `code`:',
      '  * "LD" (e.g. "LD", "LD 1", "LD1") -> code="LD", rawLabel="LD 1" (or exact printed text).',
      '  * "TW" (e.g. "TW", "TW 07:00") -> code="TW".',
      '  * "N" (e.g. "N") -> code="N".',
      '  * "D" (e.g. "D 09:00") -> code="D".',
      '  * "DO" (grey "DO" badge) -> code="DO".',
      '- PRINTED TIMES & CLIPPED MINUTES: If a badge shows a start time (e.g. "D 09:00" or "TW 07:00"), extract 24-hour HH:MM into `startTime`. Narrow cells often clip the last zero with a parenthesis lookalike such as "09:0(" or "07:0(" — read those cleanly as "09:00" and "07:00". Leave `startTime` as "" when only a code like "LD 1", "TW", "N", or "DO" is shown.',
      '- STARRED UPDATES: If a cell has a yellow star/sunburst icon below the badge and/or a folded green-white top-right corner on the badge, set `starred=true`.',
      '- TWO BADGES IN ONE CELL (e.g. grey "DO" above green starred "D 09:00"): Return ONE entry for that date using the updated/starred shift (`code="D"`, `startTime="09:00"`, `starred=true`) and set `supersededCode="DO"`, `supersededRawLabel="DO"`.',
      '- IGNORE UI CHROME: Ignore week-number labels on the left (W50, W51, W52, W53, W1), small blue indicator dots beside day numbers, phone battery/clock status bars, and bottom navigation bars. Skip empty dates with no shift or DO badge.',
      '- Never invent shifts on blank days. Use `confidenceNote` concisely if any badge or clipped time should be double-checked (or "" if crisp).',
      '- Return ONLY raw JSON matching the schema—omit explanations, markdown fences, and raw OCR text echoing.',
    ].join('\n');

    try {
      const response = await generateWithFallback(
        ai,
        (model) => ({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType, data: rawBase64 } },
                { text: prompt },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
            responseSchema: WORK_ROTA_SCAN_SCHEMA,
            maxOutputTokens: 4096,
            thinkingConfig:
              model === 'gemini-4-hydrogen' ? { thinkingLevel: ThinkingLevel.LOW } : undefined,
          },
        }),
        { timeoutMs: 50_000 }
      );

      const parsed = extractJsonObject(response.text ?? '');
      if (!parsed || !Array.isArray(parsed.entries)) {
        res.status(422).json({
          error: 'Could not read shift dates from that rota screenshot. Please try a clearer screenshot.',
        });
        return;
      }

      type CleanedRotaEntry = {
        date: string;
        code: RotaCode;
        rawLabel: string;
        startTime: string;
        starred: boolean;
        supersededCode: RotaCode | '';
        supersededRawLabel: string;
      };

      const byDate = new Map<string, CleanedRotaEntry>();

      for (let i = 0; i < parsed.entries.length && i < 120; i++) {
        const raw = parsed.entries[i] as Record<string, unknown> | null;
        if (!raw || typeof raw !== 'object') continue;
        const date = normalizeSourceDate(raw.date, referenceDate);
        if (!date || !isValidCalendarDate(date)) continue;

        const rawLabel = sanitizeStr(raw.rawLabel, 24);
        const code = normalizeRotaShiftCode(raw.code, rawLabel);
        if (!code) continue;

        let startTime = normalizeRotaTime(raw.startTime);
        if (!startTime && rawLabel) {
          const embedded = /\b([0-9]{1,2}:[0-9]{1,2}[(cCoO\[]?)/.exec(rawLabel);
          if (embedded) startTime = normalizeRotaTime(embedded[1]);
        }
        if (code === 'DO') startTime = '';

        const cleanLabel =
          rawLabel || (startTime && code === 'D' ? `D ${startTime}` : code);
        const starred = Boolean(raw.starred);
        const supersededRawLabel = sanitizeStr(raw.supersededRawLabel, 24);
        const supersededCode = normalizeRotaShiftCode(raw.supersededCode, supersededRawLabel);

        const nextEntry: CleanedRotaEntry = {
          date,
          code,
          rawLabel: startTime && /\b[0-9]{1,2}:0[(cCoO\[]$/.test(cleanLabel)
            ? cleanLabel.replace(/([0-9]{1,2}:[03])[(cCoO\[]$/, '$10')
            : cleanLabel,
          startTime,
          starred,
          supersededCode,
          supersededRawLabel,
        };

        const existing = byDate.get(date);
        if (!existing) {
          byDate.set(date, nextEntry);
        } else {
          // If model emitted two entries for one cell (e.g. DO + D 09:00★), promote starred/non-DO
          const nextWins =
            (nextEntry.starred && !existing.starred) ||
            (existing.code === 'DO' && nextEntry.code !== 'DO');
          if (nextWins) {
            byDate.set(date, {
              ...nextEntry,
              supersededCode: nextEntry.supersededCode || existing.code,
              supersededRawLabel: nextEntry.supersededRawLabel || existing.rawLabel,
            });
          } else if (!existing.supersededCode) {
            byDate.set(date, {
              ...existing,
              supersededCode: nextEntry.code,
              supersededRawLabel: nextEntry.rawLabel,
            });
          }
        }
      }

      const entries = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
      if (entries.length === 0) {
        res.status(422).json({
          error: 'No shift codes (LD, TW, N, D, or DO) were detected on that screenshot.',
        });
        return;
      }

      const rawStamp = sanitizeStr(parsed.lastUpdatedStamp, 48).replace(/^Last updated:\s*/i, '');

      res.json({
        ok: true,
        extracted: {
          lastUpdatedStamp: rawStamp,
          monthLabel: sanitizeStr(parsed.monthLabel, 40),
          confidenceNote: sanitizeStr(parsed.confidenceNote, 240),
          entries,
        },
      });
    } catch (err) {
      const classified = classifyGeminiError(err);
      if (classified.kind === 'quota') {
        console.info(`Work rota scan deferred (HTTP 429, ${classified.reasonCode})`);
        res.status(429).json({
          error: 'Automatic reading quota is temporarily busy. Wait a moment and retry.',
        });
        return;
      }
      if (classified.kind === 'auth') {
        console.warn(`Work rota scan failed (HTTP 503, ${classified.reasonCode})`);
        res.status(503).json({
          error: 'Automatic rota reading could not authorise with the configured API key.',
        });
        return;
      }
      if (classified.kind === 'timeout') {
        console.info(`Work rota scan timed out (HTTP 504, ${classified.reasonCode})`);
        res.status(504).json({
          error: 'Reading that screenshot took too long. Please retry in a moment.',
        });
        return;
      }
      if (classified.kind === 'invalid_argument') {
        console.info(`Work rota scan rejected image (HTTP 422, ${classified.reasonCode})`);
        res.status(422).json({
          error: 'That screenshot could not be processed cleanly. Try saving a fresh PNG or JPG copy.',
        });
        return;
      }
      console.info(`Work rota scan upstream busy (HTTP 503, ${classified.reasonCode})`);
      res.status(503).json({
        error: 'The work rota reading service is temporarily busy due to high demand. Please try again shortly.',
      });
    }
  }));

  // Ensure JSON parser errors (e.g. PayloadTooLargeError on /api/scan-letter) return JSON rather than HTML
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api/')) {
      next(err);
      return;
    }
    const e = err as { type?: string; status?: number };
    if (e?.type === 'entity.too.large' || e?.status === 413) {
      res.status(413).json({
        error: 'File exceeds the upload size limit. Please choose a smaller photo or PDF.',
      });
      return;
    }
    if (err instanceof SyntaxError && e?.status === 400) {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }
    res.status(500).json({ error: 'Unexpected server error. Please try again.' });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
      plugins: [
        {
          name: 'disable-vite-client-ws',
          transform(code, id) {
            if (id.replace(/\\/g, '/').endsWith('/vite/dist/client/client.mjs')) {
              return code.replace(
                /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);/,
                'const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, send() {} });'
              );
            }
          },
        },
      ],
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath, { index: false }));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found' });
        return;
      }
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        next();
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RememberThings server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start RememberThings server:', err);
  process.exit(1);
});
