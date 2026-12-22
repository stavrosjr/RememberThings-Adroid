import type { EventDraftInput } from '../context/FamilyContext';
import { isBirthdayCategory } from '../data/categories';
import { LIMITS, type EventCategory, type FamilyEvent } from '../types';
import { addDaysISO, isSafeHttpUrl, toISODate } from '../utils/dateUtils';
import { describeNetworkError, fetchWithTimeout } from '../utils/fetchUtils';

const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';

export class GoogleAuthExpiredError extends Error {
  status: number;
  constructor(status: number, message = 'Your Google Calendar session expired. Please reconnect.') {
    super(message);
    this.name = 'GoogleAuthExpiredError';
    this.status = status;
  }
}

export interface GoogleCalendarListItem {
  id: string;
  summary: string;
  primary?: boolean;
  accessRole?: 'freeBusyReader' | 'reader' | 'writer' | 'owner';
  backgroundColor?: string;
}

export interface GoogleCalendarEventDateTime {
  date?: string; // YYYY-MM-DD (all-day; end.date is exclusive)
  dateTime?: string; // RFC3339
  timeZone?: string;
}

export interface GoogleCalendarEvent {
  id: string;
  status?: string;
  htmlLink?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GoogleCalendarEventDateTime;
  end?: GoogleCalendarEventDateTime;
  recurrence?: string[];
  updated?: string;
}

function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/London';
  } catch {
    return 'Europe/London';
  }
}

async function calendarFetch<T>(
  token: string,
  path: string,
  init?: RequestInit
): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const canRetry = method === 'GET';
  const maxAttempts = canRetry ? 2 : 1;

  let response: Response | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      response = await fetchWithTimeout(
        `${CALENDAR_API_BASE}${path}`,
        {
          ...init,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            ...(init?.headers || {}),
          },
        },
        15_000
      );
    } catch (err) {
      throw new Error(describeNetworkError(err, 'Could not reach Google Calendar.'));
    }

    if (
      canRetry &&
      attempt < maxAttempts &&
      (response.status === 429 || response.status === 503 || response.status === 504)
    ) {
      await new Promise((resolve) => window.setTimeout(resolve, 1400));
      continue;
    }
    break;
  }

  if (!response) {
    throw new Error('Could not reach Google Calendar.');
  }

  if (response.status === 401) {
    throw new GoogleAuthExpiredError(401, 'Your Google Calendar session expired. Please sign in again.');
  }

  if (response.status === 403) {
    let detail = 'Missing permission for Google Calendar. Please reconnect and grant calendar access.';
    try {
      const body = (await response.json()) as { error?: { message?: string; status?: string } };
      if (body?.error?.message) {
        const lower = body.error.message.toLowerCase();
        if (lower.includes('insufficient') || lower.includes('scope') || lower.includes('permission')) {
          throw new GoogleAuthExpiredError(403, body.error.message);
        }
        detail = body.error.message;
      }
    } catch (err) {
      if (err instanceof GoogleAuthExpiredError) throw err;
    }
    throw new Error(detail);
  }

  if (!response.ok) {
    let detail =
      response.status === 429
        ? 'Google Calendar is rate-limiting requests right now. Wait a moment and try again.'
        : `Google Calendar request failed (${response.status}).`;
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      if (body?.error?.message) detail = body.error.message;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(detail);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text.trim()) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error('Google Calendar returned an unexpected response.');
  }
}

export async function listGoogleCalendars(token: string): Promise<GoogleCalendarListItem[]> {
  const data = await calendarFetch<{ items?: GoogleCalendarListItem[] }>(
    token,
    '/users/me/calendarList?minAccessRole=reader&maxResults=100'
  );
  const items = Array.isArray(data.items) ? data.items : [];
  return items.sort((a, b) => {
    if (a.primary && !b.primary) return -1;
    if (!a.primary && b.primary) return 1;
    return (a.summary || '').localeCompare(b.summary || '');
  });
}

export async function listGoogleCalendarEvents(
  token: string,
  calendarId: string,
  timeMinISO: string,
  timeMaxISO: string
): Promise<GoogleCalendarEvent[]> {
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '100',
    timeMin: timeMinISO,
    timeMax: timeMaxISO,
  });
  const encodedId = encodeURIComponent(calendarId);
  const data = await calendarFetch<{ items?: GoogleCalendarEvent[] }>(
    token,
    `/calendars/${encodedId}/events?${params.toString()}`
  );
  return (Array.isArray(data.items) ? data.items : []).filter((e) => e.status !== 'cancelled');
}

function buildGoogleEventPayload(event: FamilyEvent) {
  const timeZone = getLocalTimeZone();
  const safeEndDate = event.endDate >= event.startDate ? event.endDate : event.startDate;

  const descParts: string[] = [];
  if (event.clinician) descParts.push(`Clinician / Dept: ${event.clinician}`);
  if (event.referenceNumber) descParts.push(`Reference: ${event.referenceNumber}`);
  if (event.childcareNeeded) descParts.push('Childcare needed: Yes');
  if (event.notes) descParts.push(event.notes);
  if (event.checklist.length > 0) {
    descParts.push(
      'Checklist:\n' + event.checklist.map((c) => `${c.done ? '[x]' : '[ ]'} ${c.text}`).join('\n')
    );
  }

  const start: GoogleCalendarEventDateTime =
    event.allDay || !event.startTime
      ? { date: event.startDate }
      : { dateTime: `${event.startDate}T${event.startTime}:00`, timeZone };

  let end: GoogleCalendarEventDateTime;
  if (event.allDay || !event.startTime) {
    // Google Calendar all-day end.date is exclusive
    end = { date: addDaysISO(safeEndDate, 1) };
  } else {
    let endTime = event.endTime || '';
    if (!endTime) {
      const [hh, mm] = event.startTime.split(':').map(Number);
      const plusOne = new Date(2000, 0, 1, (hh || 9) + 1, mm || 0);
      endTime = `${String(plusOne.getHours()).padStart(2, '0')}:${String(plusOne.getMinutes()).padStart(2, '0')}`;
      const wrappedDate =
        safeEndDate === event.startDate && plusOne.getDate() > 1
          ? addDaysISO(safeEndDate, 1)
          : safeEndDate;
      end = { dateTime: `${wrappedDate}T${endTime}:00`, timeZone };
    } else if (safeEndDate === event.startDate && endTime <= event.startTime) {
      // Overnight timed event (e.g. night shift 19:30–08:00): preserve end time on the following day
      end = { dateTime: `${addDaysISO(safeEndDate, 1)}T${endTime}:00`, timeZone };
    } else {
      end = { dateTime: `${safeEndDate}T${endTime}:00`, timeZone };
    }
  }

  const effectiveRule =
    isBirthdayCategory(event.category) && event.recurrence === 'none' ? 'yearly' : event.recurrence;
  const recurrence: string[] = [];
  if (effectiveRule === 'weekly') recurrence.push('RRULE:FREQ=WEEKLY');
  if (effectiveRule === 'fortnightly') recurrence.push('RRULE:FREQ=WEEKLY;INTERVAL=2');
  if (effectiveRule === 'monthly') recurrence.push('RRULE:FREQ=MONTHLY');
  if (effectiveRule === 'yearly') recurrence.push('RRULE:FREQ=YEARLY');

  const payload: Record<string, unknown> = {
    summary: event.title,
    start,
    end,
  };
  if (event.location) payload.location = event.location;
  if (descParts.length > 0) payload.description = descParts.join('\n\n');
  if (recurrence.length > 0) payload.recurrence = recurrence;

  return payload;
}

export async function createGoogleCalendarEvent(
  token: string,
  calendarId: string,
  event: FamilyEvent
): Promise<GoogleCalendarEvent> {
  const encodedId = encodeURIComponent(calendarId);
  return calendarFetch<GoogleCalendarEvent>(token, `/calendars/${encodedId}/events`, {
    method: 'POST',
    body: JSON.stringify(buildGoogleEventPayload(event)),
  });
}

export async function updateGoogleCalendarEvent(
  token: string,
  calendarId: string,
  googleEventId: string,
  event: FamilyEvent
): Promise<GoogleCalendarEvent> {
  const encodedCal = encodeURIComponent(calendarId);
  const encodedEvt = encodeURIComponent(googleEventId);
  return calendarFetch<GoogleCalendarEvent>(
    token,
    `/calendars/${encodedCal}/events/${encodedEvt}`,
    {
      method: 'PATCH',
      body: JSON.stringify(buildGoogleEventPayload(event)),
    }
  );
}

export async function deleteGoogleCalendarEvent(
  token: string,
  calendarId: string,
  googleEventId: string
): Promise<void> {
  const encodedCal = encodeURIComponent(calendarId);
  const encodedEvt = encodeURIComponent(googleEventId);
  await calendarFetch<void>(token, `/calendars/${encodedCal}/events/${encodedEvt}`, {
    method: 'DELETE',
  });
}

function guessCategoryFromGoogleEvent(title: string, description: string): EventCategory {
  const text = `${title} ${description}`.toLowerCase();
  if (text.includes('birthday') || text.includes('bday')) return 'occasion';
  if (text.includes('inset') || text.includes('training day') || text.includes('non-pupil')) return 'inset';
  if (text.includes('bank holiday')) return 'bank_holiday';
  if (text.includes('half term') || text.includes('half-term') || text.includes('school holiday')) {
    return 'school_holiday';
  }
  if (
    text.includes('hospital') ||
    text.includes('clinic') ||
    text.includes('doctor') ||
    text.includes('dentist') ||
    text.includes('gp ') ||
    text.includes('nhs') ||
    text.includes('optician') ||
    text.includes('physio') ||
    text.includes('appointment')
  ) {
    return 'health';
  }
  if (
    text.includes('school') ||
    text.includes('parents evening') ||
    text.includes('assembly') ||
    text.includes('nursery')
  ) {
    return 'school';
  }
  if (
    text.includes('football') ||
    text.includes('swimming') ||
    text.includes('rugby') ||
    text.includes('gymnastics') ||
    text.includes('tennis') ||
    text.includes('club') ||
    text.includes('match')
  ) {
    return 'sports';
  }
  return 'other';
}

function formatHHMM(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function extractGoogleEventDates(gEvt: GoogleCalendarEvent): {
  startDate: string;
  endDate: string;
  allDay: boolean;
  startTime: string;
  endTime: string;
} {
  if (gEvt.start?.date) {
    const startDate = gEvt.start.date.slice(0, 10);
    let endDate = startDate;
    if (gEvt.end?.date && gEvt.end.date.slice(0, 10) > startDate) {
      // Google Calendar all-day end.date is exclusive
      endDate = addDaysISO(gEvt.end.date.slice(0, 10), -1);
    }
    if (endDate < startDate) endDate = startDate;
    return { startDate, endDate, allDay: true, startTime: '', endTime: '' };
  }

  if (gEvt.start?.dateTime) {
    const s = new Date(gEvt.start.dateTime);
    if (!Number.isNaN(s.getTime())) {
      const startDate = toISODate(s);
      const startTime = formatHHMM(s);
      if (gEvt.end?.dateTime) {
        const e = new Date(gEvt.end.dateTime);
        if (!Number.isNaN(e.getTime())) {
          const endIso = toISODate(e);
          const endDate = endIso >= startDate ? endIso : startDate;
          const endTime = formatHHMM(e);
          return { startDate, endDate, allDay: false, startTime, endTime };
        }
      }
      return { startDate, endDate: startDate, allDay: false, startTime, endTime: '' };
    }
  }

  const fallback = toISODate(new Date());
  return { startDate: fallback, endDate: fallback, allDay: true, startTime: '', endTime: '' };
}

export function mapGoogleEventToDraft(gEvt: GoogleCalendarEvent): EventDraftInput {
  const title = (gEvt.summary || 'Untitled Google event').trim().slice(0, LIMITS.EVENT_TITLE_MAX);
  const rawDescription = (gEvt.description || '').trim();
  const { startDate, endDate, allDay, startTime, endTime } = extractGoogleEventDates(gEvt);
  const category = guessCategoryFromGoogleEvent(title, rawDescription);

  const safeUrl =
    gEvt.htmlLink && isSafeHttpUrl(gEvt.htmlLink)
      ? gEvt.htmlLink.slice(0, LIMITS.EVENT_SOURCE_URL_MAX)
      : '';

  return {
    title,
    category,
    startDate,
    endDate,
    allDay,
    startTime,
    endTime,
    memberIds: [],
    location: (gEvt.location || '').trim().slice(0, LIMITS.EVENT_LOCATION_MAX),
    clinician: '',
    recurrence: isBirthdayCategory(category) ? 'yearly' : 'none',
    birthYear: null,
    childcareNeeded: category === 'inset',
    checklist: [],
    sourceTag: `gcal:${gEvt.id}`.slice(0, LIMITS.EVENT_SOURCE_TAG_MAX),
    sourceUrl: safeUrl,
    notes: rawDescription.slice(0, LIMITS.EVENT_NOTES_MAX),
  };
}
