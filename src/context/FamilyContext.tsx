import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  getDocsFromCache,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  auth,
  clearGoogleAccessToken,
  db,
  getGoogleAccessToken,
  googleCalendarProvider,
  googleProvider,
  handleFirestoreError,
  isClientCurrentlyOffline,
  OperationType,
  setGoogleAccessToken,
} from '../lib/firebase';
import {
  hideNativeSplashScreen,
  isNativePlatform,
  signInWithNativeGoogle,
  signOutNativeGoogle,
  subscribeNativeNetwork,
  syncNativeStatusBar,
} from '../lib/nativePlatform';
import { getNotificationPrefs, reconcileLocalNotifications } from '../lib/notifications';
import {
  clearLastHouseholdPointer,
  commitFirestoreWrite,
  OFFLINE_SAVED_TOAST,
  readLastHouseholdPointer,
  readOfflineLetterStats,
  reconcileOnReconnect,
  saveLastHouseholdPointer,
  saveOfflineLetterStats,
  setOfflineWriteErrorHandler,
  shouldShowOfflineSaveToast,
  type OfflineLetterStats,
} from '../lib/offlineSyncQueue';
import {
  LIMITS,
  PATTERNS,
  type AppointmentLetter,
  type AppointmentLetterPage,
  type BankHolidayRegion,
  type BinCollectionOccurrence,
  type BinScheduleCacheDoc,
  type BridgendLookupResult,
  type ChecklistItem,
  type EventCategory,
  type FamilyEvent,
  type FamilyProfile,
  type Household,
  type HouseholdAccessMember,
  type HouseholdBinSettings,
  type LetterCategory,
  type MemberColor,
  type MemberRole,
  type RecurrenceConfig,
  type RecurrenceRule,
  type ReminderNote,
  type ReminderTopic,
  type SchoolTimetable,
  type StagedHolidayItem,
  type TimetableLesson,
  type TimetableRotation,
  type TimetableWeekCode,
  type TimetableWeekStyle,
  type WorkRotaConfig,
  type WorkRotaImportUndoSnapshot,
  type WorkShiftDefaults,
} from '../types';
import {
  BIN_CACHE_TTL_MS,
  BIN_EVENT_ID_PREFIX,
  BIN_REMINDER_ID,
  BIN_SCHEDULE_DOC_ID,
  BRIDGEND_PORTAL_ORIGIN,
  DEFAULT_BRIDGEND_PROPERTY_ID,
  buildBinEventId,
  encodeBinEventSourceTag,
  fetchBridgendBinCollection,
  formatBinCollectionTitle,
  isBinCollectionEvent,
  normalizeBinSettings,
  projectBridgendCollections,
  readBinScheduleCache,
  sanitizeServicesList,
  writeBinScheduleCache,
} from '../utils/binCollectionUtils';
import { resolveMemberColorHex, sanitizeMemberColor } from '../data/categories';
import { deriveInitials, generateInviteCode, getTodayISO, makeSafeId } from '../utils/dateUtils';
import {
  isSafeJpegDataUrl,
  normalizeLetterCategory,
  sortLettersByDate,
} from '../utils/letterUtils';
import {
  coerceRecurrenceRule,
  parseRecurrenceConfigFromFirestore,
  sanitizeRecurrenceForFirestore,
} from '../utils/recurrenceUtils';
import {
  computeNextReminderStepSchoolAware,
  fetchRegionalBankHolidays,
  type PublicBankHoliday,
} from '../utils/schoolCalendarUtils';
import {
  extractFullHolidayMondays,
  generateShareToken,
  getMondayOfWeekISO,
  sanitizeTimetableLessonsList,
  truncateUtf8Bytes,
} from '../utils/timetableUtils';
import {
  buildWorkRotaEventId,
  collectWorkImportBatches,
  encodeWorkRotaSourceTag,
  isWorkRotaEvent,
  makeWorkBatchId,
  sanitizeWorkShiftDefaults,
  type DroppedWorkRotaEvent,
  type StagedWorkRotaDiffItem,
} from '../utils/workRotaUtils';

export interface ToastItem {
  id: string;
  message: string;
  tone: 'default' | 'success' | 'error';
}

export interface EventDraftInput {
  title: string;
  category: EventCategory;
  startDate: string;
  endDate: string;
  allDay: boolean;
  startTime: string;
  endTime: string;
  memberIds: string[];
  location: string;
  clinician: string;
  recurrence: RecurrenceRule;
  recurrenceConfig?: RecurrenceConfig | null;
  birthYear: number | null;
  childcareNeeded: boolean;
  checklist: ChecklistItem[];
  sourceTag?: string;
  sourceUrl?: string;
  letterId?: string;
  referenceNumber?: string;
  notes: string;
}

export interface LetterDraftInput {
  title: string;
  fileName: string;
  pageCount: number;
  imageDataUrl: string;
  extraPages?: string[];
  patientName: string;
  hospital: string;
  department: string;
  appointmentDate: string;
  letterDate?: string;
  letterCategory?: LetterCategory;
  referenceNumber: string;
  contactPhone: string;
  extractedSummary: string;
  searchableText?: string;
}

export interface LetterMetadataPatch {
  title: string;
  patientName: string;
  hospital: string;
  department: string;
  appointmentDate: string;
  letterDate: string;
  letterCategory: LetterCategory;
  referenceNumber: string;
  contactPhone: string;
  extractedSummary: string;
}

export interface ProfileDraftInput {
  name: string;
  role: MemberRole;
  color: MemberColor;
  initials?: string;
  birthYear: number | null;
  birthDate?: string; // YYYY-MM-DD or ''
  email?: string;
}

export interface ReminderDraftInput {
  title: string;
  topic: ReminderTopic;
  dueDate: string;
  pinned: boolean;
  completed?: boolean;
  memberIds: string[];
  notes: string;
  recurrence?: RecurrenceRule;
  recurrenceConfig?: RecurrenceConfig | null;
  recurrenceCompleted?: number;
  toastMessage?: string;
}

export interface TimetableDraftInput {
  childId: string;
  label: string;
  schoolName: string;
  rotation: TimetableRotation;
  weekStyle: TimetableWeekStyle;
  anchorMonday: string;
  anchorWeek: TimetableWeekCode;
  skipHolidayWeeks: boolean;
  showOnMyDay: boolean;
  lessons: Array<Partial<TimetableLesson>>;
  sourceNote?: string;
  toastMessage?: string;
}

export interface SendIngredientsToListInput {
  childId: string;
  childName: string;
  memberColour: string;
  lessonSubject?: string;
  lessonTitle: string;
  dateISO: string;
  items: string[];
}

interface InitialMemberDraft {
  name: string;
  role: MemberRole;
  color: MemberColor;
}

interface FamilyContextValue {
  user: User | null;
  authReady: boolean;
  householdLoading: boolean;
  dataLoading: boolean;
  household: Household | null;
  accessMembers: HouseholdAccessMember[];
  profiles: FamilyProfile[];
  events: FamilyEvent[];
  reminders: ReminderNote[];
  timetables: SchoolTimetable[];
  workRotas: WorkRotaConfig[];
  lastWorkRotaUndoSnapshot: WorkRotaImportUndoSnapshot | null;
  publicBankHolidays: PublicBankHoliday[];
  binSettings: HouseholdBinSettings;
  binSchedule: BinScheduleCacheDoc | null;
  binSyncing: boolean;
  binLookupResult: BridgendLookupResult | null;
  letters: AppointmentLetter[];
  lettersLoading: boolean;
  lettersLoadingMore: boolean;
  lettersLoaded: boolean;
  lettersHasMore: boolean;
  eventsHasMore: boolean;
  isOwner: boolean;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  showToast: (message: string, tone?: ToastItem['tone']) => void;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  googleCalendarConnected: boolean;
  getGoogleAccessToken: () => string | null;
  connectGoogleCalendar: () => Promise<string | null>;
  clearGoogleCalendarSession: () => void;
  createHousehold: (input: {
    name: string;
    bankHolidayRegion: BankHolidayRegion;
    councilName: string;
    councilPostcode: string;
    initialMembers: InitialMemberDraft[];
  }) => Promise<void>;
  lookupInvite: (rawCode: string) => Promise<{ code: string; householdId: string; householdName: string } | null>;
  joinHousehold: (rawCode: string) => Promise<void>;
  leaveHousehold: () => Promise<void>;
  removeAccessMember: (memberUid: string) => Promise<void>;
  linkAccessMemberProfile: (memberUid: string, profileId: string) => Promise<void>;
  rotateInviteCode: () => Promise<string>;
  updateHouseholdSettings: (patch: {
    name?: string;
    bankHolidayRegion?: BankHolidayRegion;
    councilName?: string;
    councilPostcode?: string;
  }) => Promise<void>;
  updateBinSettings: (patch: Partial<HouseholdBinSettings>) => Promise<void>;
  syncBinCollections: (opts?: {
    propertyId?: string;
    postcode?: string;
    house?: string;
    saveAsDefault?: boolean;
    silent?: boolean;
  }) => Promise<BridgendLookupResult>;
  addProfile: (input: ProfileDraftInput) => Promise<string | undefined>;
  updateProfile: (profileId: string, input: ProfileDraftInput) => Promise<void>;
  deleteProfile: (profileId: string) => Promise<void>;
  addEvent: (input: EventDraftInput) => Promise<void>;
  updateEvent: (eventId: string, input: EventDraftInput) => Promise<void>;
  toggleEventChecklistItem: (event: FamilyEvent, itemId: string) => Promise<void>;
  deleteEvent: (eventId: string) => Promise<void>;
  batchImportHolidays: (items: StagedHolidayItem[]) => Promise<number>;
  saveWorkRotaDefaults: (profileId: string, defaults: WorkShiftDefaults) => Promise<void>;
  batchApplyWorkRota: (params: {
    profileId: string;
    defaults: WorkShiftDefaults;
    lastUpdatedStamp: string;
    items: StagedWorkRotaDiffItem[];
    droppedToRemove?: DroppedWorkRotaEvent[];
  }) => Promise<{ applied: number; removed: number }>;
  undoLastWorkRotaImport: () => Promise<{ deleted: number; restored: number }>;
  deleteLastWorkRotaImportBatch: () => Promise<number>;
  bulkDeleteWorkEvents: (eventIds: string[]) => Promise<number>;
  bulkReassignWorkEvents: (
    eventIds: string[],
    targetProfileId: string,
    overwriteConflicts?: boolean
  ) => Promise<{ moved: number; skipped: number }>;
  clearWorkRotaForProfile: (profileId: string, memberName?: string) => Promise<number>;
  addReminder: (input: ReminderDraftInput) => Promise<void>;
  updateReminder: (reminderId: string, input: ReminderDraftInput) => Promise<void>;
  toggleReminderComplete: (reminder: ReminderNote) => Promise<void>;
  toggleReminderPin: (reminder: ReminderNote) => Promise<void>;
  deleteReminder: (reminderId: string) => Promise<void>;
  loadLetters: (force?: boolean) => Promise<void>;
  loadMoreLetters: () => Promise<void>;
  loadMoreEvents: () => void;
  offlineLetterStats: OfflineLetterStats | null;
  downloadAllLettersForOffline: (opts?: {
    onProgress?: (progress: { completed: number; total: number; pagesCached: number }) => void;
    signal?: AbortSignal;
  }) => Promise<{ total: number; completed: number; pagesCached: number; cancelled: boolean; failed: number }>;
  getLetterById: (letterId: string) => Promise<AppointmentLetter | null>;
  getLetterPages: (letterId: string, force?: boolean) => Promise<AppointmentLetterPage[]>;
  appendLetterPages: (
    letterId: string,
    newPageDataUrls: string[],
    additionalSearchableText?: string
  ) => Promise<{ pages: AppointmentLetterPage[]; letter: AppointmentLetter } | null>;
  removeLetterPage: (
    letterId: string,
    pageId: string
  ) => Promise<{ pages: AppointmentLetterPage[]; letter: AppointmentLetter } | null>;
  saveEventWithLetter: (
    eventInput: EventDraftInput,
    letterInput: LetterDraftInput
  ) => Promise<{ eventId: string; letterId: string }>;
  attachLetterToEvent: (
    eventId: string,
    letterInput: LetterDraftInput
  ) => Promise<string>;
  saveLetterOnly: (letterInput: LetterDraftInput) => Promise<string>;
  updateLetter: (letterId: string, patch: LetterMetadataPatch) => Promise<AppointmentLetter | null>;
  deleteLetter: (letterId: string, linkedEventId?: string) => Promise<void>;
  addTimetable: (input: TimetableDraftInput) => Promise<string>;
  updateTimetable: (timetableId: string, input: TimetableDraftInput) => Promise<void>;
  calibrateTimetable: (
    timetableId: string,
    patch: {
      anchorMonday: string;
      anchorWeek: TimetableWeekCode;
      skipHolidayWeeks: boolean;
      showOnMyDay: boolean;
    },
    toastMessage?: string
  ) => Promise<void>;
  deleteTimetable: (timetableId: string, childName?: string) => Promise<void>;
  enableTimetableShare: (
    timetableId: string,
    opts?: { hideTeachers?: boolean; hideSchool?: boolean }
  ) => Promise<string>;
  rotateTimetableShare: (timetableId: string) => Promise<string>;
  updateTimetableShareOptions: (
    timetableId: string,
    opts: { hideTeachers: boolean; hideSchool: boolean }
  ) => Promise<void>;
  revokeTimetableShare: (timetableId: string, childName?: string) => Promise<void>;
  sendIngredientsToFamilyList: (input: SendIngredientsToListInput) => Promise<number>;
}

const FamilyContext = createContext<FamilyContextValue | null>(null);

interface ToastContextValue {
  toasts: ToastItem[];
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

function sanitizeBirthYear(value: number | null | undefined): number | null {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  const intVal = Math.trunc(value);
  if (intVal < LIMITS.BIRTH_YEAR_MIN || intVal > LIMITS.BIRTH_YEAR_MAX) return null;
  return intVal;
}

function sanitizeOptionalDate(value: string | null | undefined): string {
  const trimmed = (value || '').trim();
  return PATTERNS.DATE.test(trimmed) ? trimmed : '';
}

function linkedBirthdayEventId(profileId: string): string {
  return `bday_${profileId}`.slice(0, 128);
}

function sanitizeMemberIds(ids: string[]): string[] {
  const unique = Array.from(new Set(ids.filter((id) => PATTERNS.ID.test(id))));
  return unique.slice(0, LIMITS.MEMBER_IDS_MAX);
}

function sanitizeChecklist(items: ChecklistItem[]): ChecklistItem[] {
  const out: ChecklistItem[] = [];
  for (const item of items) {
    const text = item.text.trim().slice(0, LIMITS.CHECKLIST_TEXT_MAX);
    if (!text) continue;
    const id = PATTERNS.ID.test(item.id) ? item.id.slice(0, 128) : makeSafeId('chk');
    out.push({ id, text, done: Boolean(item.done) });
    if (out.length >= LIMITS.CHECKLIST_MAX) break;
  }
  return out;
}

function sanitizeUrl(raw: string | undefined): string {
  const val = (raw || '').trim().slice(0, LIMITS.EVENT_SOURCE_URL_MAX);
  if (!val) return '';
  return PATTERNS.HTTP_URL.test(val) ? val : '';
}

function sanitizeTime(raw: string, allDay: boolean): string {
  if (allDay) return '';
  const val = raw.trim();
  return PATTERNS.TIME.test(val) ? val : '';
}

type HouseholdCollectionRoot = 'families' | 'households';

export function FamilyProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [householdId, setHouseholdId] = useState<string>('');
  const [householdRoot, setHouseholdRoot] = useState<HouseholdCollectionRoot>('families');
  const [householdLoading, setHouseholdLoading] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  const [household, setHousehold] = useState<Household | null>(null);
  const [accessMembers, setAccessMembers] = useState<HouseholdAccessMember[]>([]);
  const [profiles, setProfiles] = useState<FamilyProfile[]>([]);
  const [events, setEvents] = useState<FamilyEvent[]>([]);
  const [reminders, setReminders] = useState<ReminderNote[]>([]);
  const [timetables, setTimetables] = useState<SchoolTimetable[]>([]);
  const [workRotas, setWorkRotas] = useState<WorkRotaConfig[]>([]);
  const [lastWorkRotaUndoSnapshot, setLastWorkRotaUndoSnapshot] =
    useState<WorkRotaImportUndoSnapshot | null>(null);
  const [publicBankHolidays, setPublicBankHolidays] = useState<PublicBankHoliday[]>([]);
  const [binSchedule, setBinSchedule] = useState<BinScheduleCacheDoc | null>(null);
  const [binSyncing, setBinSyncing] = useState(false);
  const [binLookupResult, setBinLookupResult] = useState<BridgendLookupResult | null>(null);
  const binAutoSyncAttemptedRef = useRef<string>('');
  const eventsRef = useRef<FamilyEvent[]>([]);
  const remindersRef = useRef<ReminderNote[]>([]);
  const [letters, setLetters] = useState<AppointmentLetter[]>([]);
  const [lettersLoading, setLettersLoading] = useState(false);
  const [lettersLoadingMore, setLettersLoadingMore] = useState(false);
  const [lettersLoaded, setLettersLoaded] = useState(false);
  const [lettersHasMore, setLettersHasMore] = useState(false);
  const [eventsLimit, setEventsLimit] = useState(400);
  const [eventsHasMore, setEventsHasMore] = useState(false);
  const [offlineLetterStats, setOfflineLetterStats] = useState<OfflineLetterStats | null>(null);
  const lastLetterDocRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const letterCacheRef = useRef<Map<string, AppointmentLetter>>(new Map());
  const letterPagesCacheRef = useRef<Map<string, AppointmentLetterPage[]>>(new Map());
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const lastSyncErrorToastAtRef = useRef<number>(0);
  const [googleCalendarConnected, setGoogleCalendarConnected] = useState<boolean>(
    () => getGoogleAccessToken() !== null
  );

  useEffect(() => {
    eventsRef.current = events;
  }, [events]);

  useEffect(() => {
    remindersRef.current = reminders;
  }, [reminders]);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) {
      return 'dark';
    }
    return 'light';
  });

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    const existingTimer = toastTimersRef.current.get(id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, tone: ToastItem['tone'] = 'default') => {
      const id = makeSafeId('toast');
      setToasts((prev) => {
        if (prev.length >= 4) {
          const dropped = prev.slice(0, prev.length - 3);
          for (const d of dropped) {
            const t = toastTimersRef.current.get(d.id);
            if (t !== undefined) {
              window.clearTimeout(t);
              toastTimersRef.current.delete(d.id);
            }
          }
        }
        return [...prev.slice(-3), { id, message, tone }];
      });
      const timerId = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
      toastTimersRef.current.set(id, timerId);
    },
    []
  );

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.classList.toggle('dark', next === 'dark');
      try {
        localStorage.setItem('homeboard_theme', next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    void syncNativeStatusBar(theme);
  }, [theme]);

  useEffect(() => {
    if (!authReady) return;
    if (!user || !householdLoading) {
      void hideNativeSplashScreen();
    }
  }, [authReady, user, householdLoading]);

  // Auth listener (+ capture token when returning from top-level redirect sign-in on web)
  useEffect(() => {
    if (!isNativePlatform()) {
      void getRedirectResult(auth)
        .then((result) => {
          if (!result) return;
          const cred = GoogleAuthProvider.credentialFromResult(result);
          if (cred?.accessToken) {
            setGoogleAccessToken(cred.accessToken);
            setGoogleCalendarConnected(true);
          }
        })
        .catch(() => {
          // Ignore silent redirect lookup errors in embedded frames or normal popup visits
        });
    }

    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        clearGoogleAccessToken();
        setGoogleCalendarConnected(false);
        setHouseholdRoot('families');
        setHouseholdId('');
        setHousehold(null);
        setAccessMembers([]);
        setProfiles([]);
        setEvents([]);
        setReminders([]);
        setTimetables([]);
        setWorkRotas([]);
        setLastWorkRotaUndoSnapshot(null);
        setBinSchedule(null);
        setBinLookupResult(null);
        binAutoSyncAttemptedRef.current = '';
        setLetters([]);
        setLettersLoaded(false);
        letterCacheRef.current.clear();
        letterPagesCacheRef.current.clear();
        setHouseholdLoading(false);
        setDataLoading(false);
      }
    });
    return () => unsub();
  }, []);

  // Load & session-cache official UK regional public holidays for school reminder awareness
  const bankHolidayRegion = household?.bankHolidayRegion ?? 'england-and-wales';
  const hasHousehold = Boolean(household);
  useEffect(() => {
    if (!hasHousehold) {
      setPublicBankHolidays([]);
      return;
    }
    let cancelled = false;
    void fetchRegionalBankHolidays(bankHolidayRegion).then((list) => {
      if (!cancelled) setPublicBankHolidays(list);
    });
    return () => {
      cancelled = true;
    };
  }, [hasHousehold, bankHolidayRegion]);

  // Schedule rolling notifications whenever household data changes (native Android & Web/PWA)
  useEffect(() => {
    if (!hasHousehold || dataLoading) return;
    const prefs = getNotificationPrefs();
    if (!prefs.enabled) return;
    const timerId = window.setTimeout(() => {
      void reconcileLocalNotifications({
        events,
        reminders,
        letters,
        timetables,
        profiles,
        publicBankHolidays,
        prefs,
      });
    }, 450);
    return () => window.clearTimeout(timerId);
  }, [hasHousehold, dataLoading, events, reminders, letters, timetables, profiles, publicBankHolidays]);

  // Surface delayed sync errors for writes originally queued while offline
  useEffect(() => {
    setOfflineWriteErrorHandler((label, message) => {
      showToast(`${label}: ${message}`, 'error');
    });
    return () => setOfflineWriteErrorHandler(null);
  }, [showToast]);

  // Reconcile Firestore connection, queued offline writes, cached bank holidays, and local notifications when returning online (web + native)
  useEffect(() => {
    const runReconnectSync = () => {
      void reconcileOnReconnect();
      if (hasHousehold) {
        void fetchRegionalBankHolidays(bankHolidayRegion).then((list) => {
          if (list.length > 0) setPublicBankHolidays(list);
        });
        const prefs = getNotificationPrefs();
        if (prefs.enabled) {
          void reconcileLocalNotifications({
            events,
            reminders,
            letters,
            timetables,
            profiles,
            publicBankHolidays,
            prefs,
          });
        }
      }
    };

    if (isNativePlatform()) {
      let wasOffline = isClientCurrentlyOffline();
      return subscribeNativeNetwork((connected) => {
        if (!connected) {
          wasOffline = true;
          return;
        }
        if (!wasOffline) return;
        wasOffline = false;
        runReconnectSync();
      });
    }

    window.addEventListener('online', runReconnectSync);
    return () => window.removeEventListener('online', runReconnectSync);
  }, [hasHousehold, bankHolidayRegion, events, reminders, letters, timetables, profiles, publicBankHolidays]);

  // Watch private /users/{uid} pointer for active householdId, with automatic fallback querying of families collection by ownerUid, memberUids, ownerId, or members
  const userUid = user?.uid ?? '';
  const userEmail = (user?.email ?? '').trim().toLowerCase();
  useEffect(() => {
    if (!authReady || !userUid) return;
    setHouseholdLoading(true);
    let cancelled = false;

    function matchesMemberList(members: unknown, uid: string, email: string): boolean {
      if (!Array.isArray(members)) return false;
      for (const entry of members) {
        if (typeof entry === 'string') {
          const trimmed = entry.trim();
          if (trimmed === uid || (email && trimmed.toLowerCase() === email)) {
            return true;
          }
        } else if (entry && typeof entry === 'object') {
          const rec = entry as Record<string, unknown>;
          const entryUid =
            typeof rec.uid === 'string'
              ? rec.uid
              : typeof rec.userId === 'string'
                ? rec.userId
                : typeof rec.id === 'string'
                  ? rec.id
                  : '';
          if (entryUid === uid) return true;
          if (email && typeof rec.email === 'string' && rec.email.trim().toLowerCase() === email) {
            return true;
          }
        }
      }
      return false;
    }

    async function queryFirstWorkspace(rootCol: HouseholdCollectionRoot, constraints: QueryConstraint[]) {
      try {
        const snap = await getDocs(query(collection(db, rootCol), ...constraints, limit(1)));
        return snap.empty ? null : snap.docs[0];
      } catch {
        return null;
      }
    }

    let staleHouseholdId = '';
    let initialResolveComplete = false;
    let currentResolvedId = '';

    async function getDocPreferServer(ref: ReturnType<typeof doc>) {
      if (isClientCurrentlyOffline()) {
        try {
          return await getDocFromCache(ref);
        } catch {
          return await getDoc(ref);
        }
      }
      try {
        return await getDocFromServer(ref);
      } catch (err) {
        const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
        if (code.includes('permission')) throw err;
        try {
          return await getDocFromCache(ref);
        } catch {
          return await getDoc(ref);
        }
      }
    }

    async function resolveWorkspaceById(fid: string) {
      const [familySnap, familyAccessSnap] = await Promise.all([
        getDocPreferServer(doc(db, 'families', fid)).catch(() => null),
        getDocPreferServer(doc(db, 'families', fid, 'access', userUid)).catch(() => null),
      ]);
      if (familySnap?.exists()) {
        return {
          root: 'families' as const,
          docSnap: familySnap,
          accessSnap: familyAccessSnap,
        };
      }

      const [hhSnap, hhAccessSnap] = await Promise.all([
        getDocPreferServer(doc(db, 'households', fid)).catch(() => null),
        getDocPreferServer(doc(db, 'households', fid, 'access', userUid)).catch(() => null),
      ]);
      if (hhSnap?.exists()) {
        return {
          root: 'households' as const,
          docSnap: hhSnap,
          accessSnap: hhAccessSnap,
        };
      }

      return null;
    }

    function isFamilyMemberRecord(d: Record<string, unknown>, uid: string, email: string): boolean {
      const inMemberEmails =
        Boolean(email) &&
        Array.isArray(d.memberEmails) &&
        d.memberEmails.some((e) => typeof e === 'string' && e.trim().toLowerCase() === email);
      return (
        d.ownerUid === uid ||
        d.ownerId === uid ||
        (Array.isArray(d.memberUids) && d.memberUids.includes(uid)) ||
        matchesMemberList(d.members, uid, email) ||
        inMemberEmails
      );
    }

    async function ensureFamilyAccessAndMemberUid(
      rootCol: HouseholdCollectionRoot,
      fid: string,
      d: Record<string, unknown>,
      preloadedAccessSnap?: { exists: () => boolean } | null
    ): Promise<boolean> {
      const existingMemberUids = Array.isArray(d.memberUids) ? d.memberUids : [];
      const existingEmails = Array.isArray(d.memberEmails)
        ? d.memberEmails.map((e) => (typeof e === 'string' ? e.trim().toLowerCase() : ''))
        : [];
      let memberLinked =
        d.ownerUid === userUid ||
        d.ownerId === userUid ||
        existingMemberUids.includes(userUid);

      if (isClientCurrentlyOffline()) {
        return true;
      }

      const accessRef = doc(db, rootCol, fid, 'access', userUid);
      let hasAccessDoc = Boolean(preloadedAccessSnap?.exists());
      if (preloadedAccessSnap === undefined) {
        try {
          const accessSnap = await getDocPreferServer(accessRef);
          hasAccessDoc = accessSnap.exists();
        } catch {
          // Proceed with batch attempt if read fails transiently
        }
      }

      const needsMemberUid = !existingMemberUids.includes(userUid);
      const needsEmail = Boolean(userEmail) && !existingEmails.includes(userEmail);

      if (!hasAccessDoc || needsMemberUid || needsEmail) {
        const batch = writeBatch(db);
        const now = serverTimestamp();

        if (!hasAccessDoc) {
          const isFamilyOwnerUser = d.ownerUid === userUid || d.ownerId === userUid;
          const displayName =
            (user?.displayName || (isFamilyOwnerUser ? 'Family Owner' : 'Family Member'))
              .trim()
              .slice(0, LIMITS.DISPLAY_NAME_MAX) || 'Member';
          const rawCode = typeof d.inviteCode === 'string' ? d.inviteCode.trim().toUpperCase() : '';
          const joinedViaCode = PATTERNS.INVITE_CODE.test(rawCode) ? rawCode : 'SHARED01';
          batch.set(accessRef, {
            uid: userUid,
            householdId: fid,
            displayName,
            role: isFamilyOwnerUser ? 'owner' : 'member',
            joinedViaCode,
            createdAt: now,
          });
        }

        if (needsMemberUid || needsEmail) {
          const patch: Record<string, unknown> = { updatedAt: now };
          if (needsMemberUid) patch.memberUids = arrayUnion(userUid);
          if (needsEmail) patch.memberEmails = arrayUnion(userEmail);
          batch.update(doc(db, rootCol, fid), patch);
        }

        try {
          await commitFirestoreWrite(batch.commit(), {
            label: 'Confirm household access',
            timeoutMs: 4000,
          });
          hasAccessDoc = true;
          if (needsMemberUid) memberLinked = true;
        } catch {
          // Fall back silently if non-owner metadata sync is rejected or offline
        }
      }

      return memberLinked || hasAccessDoc;
    }

    async function resolveFamily() {
      const localPointer = readLastHouseholdPointer(userUid);
      try {
        // Instant cache-first bootstrap: if we have a saved household pointer and are offline,
        // open straight into that household without hanging or dropping to onboarding.
        if (localPointer) {
          const cachedOffline = isClientCurrentlyOffline();
          if (cachedOffline) {
            currentResolvedId = localPointer.householdId;
            setHouseholdRoot(localPointer.root);
            setHouseholdId(localPointer.householdId);
            setHouseholdLoading(false);
            initialResolveComplete = true;
            return;
          }
        }

        let userSnapExists = false;
        try {
          const userSnap = await getDocPreferServer(doc(db, 'users', userUid));
          if (cancelled) return;
          userSnapExists = userSnap.exists();
          if (userSnapExists) {
            const data = userSnap.data() as { householdId?: string };
            const fid = data.householdId || '';
            if (fid) {
              try {
                const found = await resolveWorkspaceById(fid);
                if (cancelled) return;
                if (found) {
                  const famData = found.docSnap.data() as Record<string, unknown>;
                  const belongs =
                    isFamilyMemberRecord(famData, userUid, userEmail) ||
                    Boolean(found.accessSnap?.exists());
                  if (belongs) {
                    const ready = await ensureFamilyAccessAndMemberUid(found.root, fid, famData, found.accessSnap);
                    if (cancelled) return;
                    if (ready) {
                      currentResolvedId = fid;
                      saveLastHouseholdPointer(userUid, fid, found.root);
                      setHouseholdRoot(found.root);
                      setHouseholdId(fid);
                      setHouseholdLoading(false);
                      return;
                    }
                  }
                }
                staleHouseholdId = fid;
              } catch {
                // If lookup fails transiently, continue to query families/households
              }
            }
          }
        } catch {
          // Continue to workspace queries if /users/{uid} read fails
        }

        // Query families collection by ownerUid, memberUids, ownerId, members, or memberEmails
        let matchedRoot: HouseholdCollectionRoot = 'families';
        let matchedDoc =
          (await queryFirstWorkspace('families', [where('ownerUid', '==', userUid)])) ||
          (await queryFirstWorkspace('families', [where('memberUids', 'array-contains', userUid)])) ||
          (await queryFirstWorkspace('families', [where('ownerId', '==', userUid)])) ||
          (await queryFirstWorkspace('families', [where('members', 'array-contains', userUid)]));

        if (cancelled) return;

        if (!matchedDoc && userEmail) {
          matchedDoc = await queryFirstWorkspace('families', [
            where('memberEmails', 'array-contains', userEmail),
          ]);
        }

        if (cancelled) return;

        // Also check legacy /households collection when no match was found in /families
        if (!matchedDoc) {
          const hhMatch =
            (await queryFirstWorkspace('households', [where('ownerUid', '==', userUid)])) ||
            (await queryFirstWorkspace('households', [where('memberUids', 'array-contains', userUid)])) ||
            (await queryFirstWorkspace('households', [where('ownerId', '==', userUid)])) ||
            (await queryFirstWorkspace('households', [where('members', 'array-contains', userUid)])) ||
            (userEmail
              ? await queryFirstWorkspace('households', [
                  where('memberEmails', 'array-contains', userEmail),
                ])
              : null);
          if (cancelled) return;
          if (hhMatch) {
            matchedRoot = 'households';
            matchedDoc = hhMatch;
          }
        }

        if (cancelled) return;

        if (matchedDoc) {
          const foundId = matchedDoc.id;
          const foundData = matchedDoc.data() as Record<string, unknown>;
          const ready = await ensureFamilyAccessAndMemberUid(matchedRoot, foundId, foundData);
          if (cancelled) return;

          if (ready) {
            currentResolvedId = foundId;
            saveLastHouseholdPointer(userUid, foundId, matchedRoot);
            setHouseholdRoot(matchedRoot);
            setHouseholdId(foundId);
            setHouseholdLoading(false);
            try {
              const pointerPayload: Record<string, unknown> = {
                userId: userUid,
                householdId: foundId,
                updatedAt: serverTimestamp(),
              };
              if (!userSnapExists) {
                pointerPayload.createdAt = serverTimestamp();
              }
              await commitFirestoreWrite(
                setDoc(doc(db, 'users', userUid), pointerPayload, { merge: true }),
                { label: 'Save household pointer', timeoutMs: 3500 }
              );
            } catch {
              // Ignore user pointer cache write failure
            }
            return;
          }
        }

        // If online verification failed transiently on a dead connection but we have a saved local pointer,
        // stay in the cached household instead of bouncing to onboarding.
        if (localPointer && !staleHouseholdId && isClientCurrentlyOffline()) {
          currentResolvedId = localPointer.householdId;
          setHouseholdRoot(localPointer.root);
          setHouseholdId(localPointer.householdId);
          return;
        }

        if (staleHouseholdId) {
          try {
            clearLastHouseholdPointer(userUid);
            await commitFirestoreWrite(
              setDoc(
                doc(db, 'users', userUid),
                { userId: userUid, householdId: '', updatedAt: serverTimestamp() },
                { merge: true }
              ),
              { label: 'Clear stale household pointer', timeoutMs: 3500 }
            );
          } catch {
            // Ignore clearing stale pointer
          }
        }
        currentResolvedId = '';
        setHouseholdRoot('families');
        setHouseholdId('');
      } catch (err) {
        console.error(err);
        if (localPointer) {
          currentResolvedId = localPointer.householdId;
          setHouseholdRoot(localPointer.root);
          setHouseholdId(localPointer.householdId);
        } else {
          currentResolvedId = '';
          setHouseholdRoot('families');
          setHouseholdId('');
        }
      } finally {
        initialResolveComplete = true;
        if (!cancelled) setHouseholdLoading(false);
      }
    }

    void resolveFamily();

    const unsubUser = onSnapshot(
      doc(db, 'users', userUid),
      (snap) => {
        if (!initialResolveComplete || cancelled || !snap.exists()) return;
        const data = snap.data() as { householdId?: string };
        const fid = data.householdId || '';
        if (!fid || fid === staleHouseholdId || fid === currentResolvedId) return;
        void (async () => {
          try {
            const found = await resolveWorkspaceById(fid);
            if (cancelled || !found) return;
            const famData = found.docSnap.data() as Record<string, unknown>;
            const belongs =
              isFamilyMemberRecord(famData, userUid, userEmail) ||
              Boolean(found.accessSnap?.exists());
            if (!belongs) return;
            const ready = await ensureFamilyAccessAndMemberUid(found.root, fid, famData, found.accessSnap);
            if (cancelled || !ready) return;
            currentResolvedId = fid;
            saveLastHouseholdPointer(userUid, fid, found.root);
            setHouseholdRoot(found.root);
            setHouseholdId(fid);
          } catch {
            // Ignore transient pointer verification error
          }
        })();
      },
      () => {}
    );

    return () => {
      cancelled = true;
      unsubUser();
    };
  }, [authReady, userUid, userEmail, user?.displayName]);

  // Watch active household & subcollections
  useEffect(() => {
    if (!authReady || !userUid || !householdId) {
      setHousehold(null);
      setAccessMembers([]);
      setProfiles([]);
      setEvents([]);
      setReminders([]);
      setTimetables([]);
      setWorkRotas([]);
      setBinSchedule(null);
      setBinLookupResult(null);
      setLetters([]);
      setLettersLoaded(false);
      setLettersHasMore(false);
      setEventsLimit(400);
      setEventsHasMore(false);
      setOfflineLetterStats(null);
      lastLetterDocRef.current = null;
      letterCacheRef.current.clear();
      letterPagesCacheRef.current.clear();
      setDataLoading(false);
      return;
    }

    const cachedBins = readBinScheduleCache(householdId);
    if (cachedBins) {
      setBinSchedule(cachedBins);
    }

    const cachedLetterStats = readOfflineLetterStats(householdId);
    setOfflineLetterStats(cachedLetterStats);

    setLetters([]);
    setLettersLoaded(false);
    setLettersHasMore(false);
    setEventsHasMore(false);
    lastLetterDocRef.current = null;
    letterCacheRef.current.clear();
    letterPagesCacheRef.current.clear();

    setDataLoading(true);
    let hhReady = false;
    let profilesReady = false;
    let eventsReady = false;
    let remindersReady = false;
    const markReady = () => {
      if (hhReady && profilesReady && eventsReady && remindersReady) {
        setDataLoading(false);
      }
    };

    const hhPath = `${householdRoot}/${householdId}`;
    const unsubHousehold = onSnapshot(
      doc(db, householdRoot, householdId),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setHousehold({
            id: snap.id,
            name: String(d.name || 'My Family'),
            ownerId: String(d.ownerId || d.ownerUid || ''),
            inviteCode: String(d.inviteCode || ''),
            bankHolidayRegion: (d.bankHolidayRegion as BankHolidayRegion) || 'england-and-wales',
            councilName: String(d.councilName || ''),
            councilPostcode: String(d.councilPostcode || ''),
            memberEmails: Array.isArray(d.memberEmails)
              ? d.memberEmails
                  .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
                  .map((e) => e.trim().toLowerCase().slice(0, LIMITS.PROFILE_EMAIL_MAX))
              : [],
            binSettings: normalizeBinSettings(d.binSettings),
          });
        } else {
          setHousehold(null);
        }
        hhReady = true;
        markReady();
      },
      (error) => {
        // If user was removed from the household by the owner, gracefully clear pointer
        const msg = error?.message || '';
        if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
          setHousehold(null);
          setHouseholdRoot('families');
          setHouseholdId('');
          setDataLoading(false);
          return;
        }
        try {
          handleFirestoreError(error, OperationType.GET, hhPath);
        } catch (err) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        }
      }
    );

    const notifyTransientSyncError = (error: { message?: string; code?: string }) => {
      const msg = (error?.message || '').toLowerCase();
      const code = (error?.code || '').toLowerCase();
      if (code.includes('permission') || msg.includes('permission') || msg.includes('insufficient')) {
        return;
      }
      const nowMs = Date.now();
      if (nowMs - lastSyncErrorToastAtRef.current > 15_000) {
        lastSyncErrorToastAtRef.current = nowMs;
        showToast('Some household data could not sync right now. Check your connection if items look stale.', 'error');
      }
    };

    const accessPath = `${householdRoot}/${householdId}/access`;
    const unsubAccess = onSnapshot(
      query(collection(db, accessPath), limit(50)),
      (snap) => {
        const list: HouseholdAccessMember[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            uid: d.id,
            householdId: String(data.householdId || householdId),
            displayName: String(data.displayName || 'Family member'),
            role: data.role === 'owner' ? 'owner' : 'member',
            joinedViaCode: String(data.joinedViaCode || ''),
            linkedProfileId:
              typeof data.linkedProfileId === 'string' && PATTERNS.ID.test(data.linkedProfileId)
                ? data.linkedProfileId
                : '',
          };
        });
        list.sort((a, b) => (a.role === b.role ? a.displayName.localeCompare(b.displayName) : a.role === 'owner' ? -1 : 1));
        setAccessMembers(list);
      },
      (error) => {
        notifyTransientSyncError(error);
        try {
          handleFirestoreError(error, OperationType.LIST, accessPath);
        } catch (err) {
          console.error(err);
        }
      }
    );

    const profilesPath = `${householdRoot}/${householdId}/profiles`;
    const unsubProfiles = onSnapshot(
      query(collection(db, profilesPath), limit(100)),
      (snap) => {
        const list: FamilyProfile[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            householdId: String(data.householdId || householdId),
            name: String(data.name || ''),
            role: (data.role as MemberRole) || 'other',
            initials: String(data.initials || '?'),
            color: sanitizeMemberColor(typeof data.color === 'string' ? data.color : '', 'blue'),
            birthYear: typeof data.birthYear === 'number' ? data.birthYear : null,
            birthDate:
              typeof data.birthDate === 'string' && PATTERNS.DATE.test(data.birthDate)
                ? data.birthDate
                : '',
            email:
              typeof data.email === 'string'
                ? data.email.trim().toLowerCase().slice(0, LIMITS.PROFILE_EMAIL_MAX)
                : '',
            createdBy: String(data.createdBy || ''),
          };
        });
        const roleOrder: Record<MemberRole, number> = { parent: 0, child: 1, relative: 2, pet: 3, other: 4 };
        list.sort((a, b) => (roleOrder[a.role] !== roleOrder[b.role] ? roleOrder[a.role] - roleOrder[b.role] : a.name.localeCompare(b.name)));
        setProfiles(list);
        profilesReady = true;
        markReady();
      },
      (error) => {
        profilesReady = true;
        markReady();
        notifyTransientSyncError(error);
        try {
          handleFirestoreError(error, OperationType.LIST, profilesPath);
        } catch (err) {
          console.error(err);
        }
      }
    );

    const eventsPath = `${householdRoot}/${householdId}/events`;
    const mapEventDoc = (d: QueryDocumentSnapshot<DocumentData>): FamilyEvent => {
      const data = d.data();
      return {
        id: d.id,
        householdId: String(data.householdId || householdId),
        title: String(data.title || ''),
        category: (data.category as EventCategory) || 'other',
        startDate: String(data.startDate || ''),
        endDate: String(data.endDate || data.startDate || ''),
        allDay: Boolean(data.allDay),
        startTime: String(data.startTime || ''),
        endTime: String(data.endTime || ''),
        memberIds: Array.isArray(data.memberIds) ? data.memberIds.map(String) : [],
        location: String(data.location || ''),
        clinician: String(data.clinician || ''),
        recurrence: coerceRecurrenceRule(data.recurrence),
        recurrenceConfig: parseRecurrenceConfigFromFirestore(data.recurrenceConfig),
        birthYear: typeof data.birthYear === 'number' ? data.birthYear : null,
        childcareNeeded: Boolean(data.childcareNeeded),
        checklist: Array.isArray(data.checklist)
          ? data.checklist.map((c: Record<string, unknown>) => ({
              id: String(c.id || ''),
              text: String(c.text || ''),
              done: Boolean(c.done),
            }))
          : [],
        sourceTag: String(data.sourceTag || ''),
        sourceUrl: String(data.sourceUrl || ''),
        notes: String(data.notes || ''),
        letterId: typeof data.letterId === 'string' ? data.letterId : '',
        referenceNumber: typeof data.referenceNumber === 'string' ? data.referenceNumber : '',
        createdBy: String(data.createdBy || ''),
      };
    };

    let recentEventDocs: FamilyEvent[] = [];
    let recurringEventDocs: FamilyEvent[] = [];
    const mergeAndPublishEvents = () => {
      const merged = new Map<string, FamilyEvent>();
      for (const ev of recurringEventDocs) merged.set(ev.id, ev);
      for (const ev of recentEventDocs) merged.set(ev.id, ev);
      setEvents(Array.from(merged.values()));
    };

    const unsubEvents = onSnapshot(
      query(collection(db, eventsPath), orderBy('startDate', 'desc'), limit(eventsLimit)),
      (snap) => {
        recentEventDocs = snap.docs.map(mapEventDoc);
        setEventsHasMore(snap.docs.length >= eventsLimit);
        mergeAndPublishEvents();
        eventsReady = true;
        markReady();
      },
      (error) => {
        eventsReady = true;
        markReady();
        notifyTransientSyncError(error);
        try {
          handleFirestoreError(error, OperationType.LIST, eventsPath);
        } catch (err) {
          console.error(err);
        }
      }
    );

    // Keep birthdays and recurring events loaded even if older than the bounded recent window
    const unsubRecurringEvents = onSnapshot(
      query(collection(db, eventsPath), where('recurrence', '!=', 'none'), limit(150)),
      (snap) => {
        recurringEventDocs = snap.docs.map(mapEventDoc);
        mergeAndPublishEvents();
      },
      (error) => {
        notifyTransientSyncError(error);
      }
    );

    const remindersPath = `${householdRoot}/${householdId}/reminders`;
    const unsubReminders = onSnapshot(
      query(collection(db, remindersPath), limit(300)),
      (snap) => {
        const list: ReminderNote[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            householdId: String(data.householdId || householdId),
            title: String(data.title || ''),
            topic: (data.topic as ReminderTopic) || 'other',
            dueDate: String(data.dueDate || ''),
            pinned: Boolean(data.pinned),
            completed: Boolean(data.completed),
            memberIds: Array.isArray(data.memberIds) ? data.memberIds.map(String) : [],
            notes: String(data.notes || ''),
            recurrence: coerceRecurrenceRule(data.recurrence),
            recurrenceConfig: parseRecurrenceConfigFromFirestore(data.recurrenceConfig),
            recurrenceCompleted:
              typeof data.recurrenceCompleted === 'number' && Number.isFinite(data.recurrenceCompleted)
                ? Math.max(0, Math.min(LIMITS.RECURRENCE_COMPLETED_MAX, Math.trunc(data.recurrenceCompleted)))
                : 0,
            createdBy: String(data.createdBy || ''),
          };
        });
        list.sort((a, b) => {
          if (a.completed !== b.completed) return a.completed ? 1 : -1;
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
          if (a.dueDate && !b.dueDate) return -1;
          if (!a.dueDate && b.dueDate) return 1;
          return a.title.localeCompare(b.title);
        });
        setReminders(list);
        remindersReady = true;
        markReady();
      },
      (error) => {
        remindersReady = true;
        markReady();
        notifyTransientSyncError(error);
        try {
          handleFirestoreError(error, OperationType.LIST, remindersPath);
        } catch (err) {
          console.error(err);
        }
      }
    );

    const timetablesPath = `${householdRoot}/${householdId}/timetables`;
    const unsubTimetables = onSnapshot(
      query(collection(db, timetablesPath), limit(20)),
      (snap) => {
        const list: SchoolTimetable[] = snap.docs.map((d) => {
          const data = d.data();
          const rotation: TimetableRotation =
            data.rotation === 'two_week' ? 'two_week' : 'single';
          const weekStyle: TimetableWeekStyle = data.weekStyle === '12' ? '12' : 'AB';
          const anchorMonday =
            typeof data.anchorMonday === 'string' && PATTERNS.DATE.test(data.anchorMonday)
              ? data.anchorMonday
              : getMondayOfWeekISO(getTodayISO());
          const anchorWeek: TimetableWeekCode = data.anchorWeek === 'B' ? 'B' : 'A';
          const rawLessons = Array.isArray(data.lessons)
            ? (data.lessons as Array<Partial<TimetableLesson>>)
            : [];
          return {
            id: d.id,
            householdId: String(data.householdId || householdId),
            childId: String(data.childId || ''),
            label: String(data.label || '').slice(0, LIMITS.TIMETABLE_LABEL_MAX),
            schoolName: String(data.schoolName || '').slice(0, LIMITS.TIMETABLE_SCHOOL_MAX),
            rotation,
            weekStyle,
            anchorMonday,
            anchorWeek,
            skipHolidayWeeks: Boolean(data.skipHolidayWeeks),
            showOnMyDay: data.showOnMyDay !== false,
            lessons: sanitizeTimetableLessonsList(rawLessons, rotation),
            sourceNote: String(data.sourceNote || '').slice(0, LIMITS.TIMETABLE_SOURCE_NOTE_MAX),
            shareToken:
              typeof data.shareToken === 'string' && PATTERNS.SHARE_TOKEN.test(data.shareToken)
                ? data.shareToken
                : '',
            shareHideTeachers: Boolean(data.shareHideTeachers),
            shareHideSchool: Boolean(data.shareHideSchool),
            createdBy: String(data.createdBy || ''),
          };
        });
        setTimetables(list);
      },
      (error) => {
        notifyTransientSyncError(error);
        try {
          handleFirestoreError(error, OperationType.LIST, timetablesPath);
        } catch (err) {
          console.error(err);
        }
      }
    );

    const workRotasPath = `${householdRoot}/${householdId}/workRotas`;
    const unsubWorkRotas = onSnapshot(
      query(collection(db, workRotasPath), limit(20)),
      (snap) => {
        const list: WorkRotaConfig[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            householdId: String(data.householdId || householdId),
            profileId: String(data.profileId || d.id),
            defaultShifts: sanitizeWorkShiftDefaults(data.defaultShifts),
            lastUpdatedStamp: String(data.lastUpdatedStamp || '').slice(0, LIMITS.WORK_ROTA_STAMP_MAX),
            lastImportedAt: String(data.lastImportedAt || '').slice(0, 40),
            updatedBy: String(data.updatedBy || ''),
          };
        });
        setWorkRotas(list);
      },
      (error) => {
        notifyTransientSyncError(error);
        try {
          handleFirestoreError(error, OperationType.LIST, workRotasPath);
        } catch (err) {
          console.error(err);
        }
      }
    );

    const binSchedulePath = `${householdRoot}/${householdId}/binSchedules/${BIN_SCHEDULE_DOC_ID}`;
    const unsubBinSchedule = onSnapshot(
      doc(db, householdRoot, householdId, 'binSchedules', BIN_SCHEDULE_DOC_ID),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        const services = sanitizeServicesList(data.services);
        const occurrences = projectBridgendCollections(services);
        const docData: BinScheduleCacheDoc = {
          id: snap.id,
          householdId: String(data.householdId || householdId),
          provider: 'bridgend',
          propertyId:
            typeof data.propertyId === 'string' && data.propertyId
              ? data.propertyId
              : DEFAULT_BRIDGEND_PROPERTY_ID,
          postcode: String(data.postcode || ''),
          house: String(data.house || ''),
          address: String(data.address || ''),
          portalUrl:
            typeof data.portalUrl === 'string' && PATTERNS.HTTP_URL.test(data.portalUrl)
              ? data.portalUrl
              : `${BRIDGEND_PORTAL_ORIGIN}/property/${DEFAULT_BRIDGEND_PROPERTY_ID}`,
          fetchedAt: String(data.fetchedAt || ''),
          lastStatus: String(data.lastStatus || ''),
          lastDiagnosticCode: String(data.lastDiagnosticCode || ''),
          lastError: String(data.lastError || ''),
          services,
          occurrences,
          updatedBy: String(data.updatedBy || ''),
        };
        setBinSchedule(docData);
        if (services.length > 0) {
          writeBinScheduleCache(householdId, docData);
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, binSchedulePath);
        } catch (err) {
          console.error(err);
        }
      }
    );

    return () => {
      unsubHousehold();
      unsubAccess();
      unsubProfiles();
      unsubEvents();
      unsubRecurringEvents();
      unsubReminders();
      unsubTimetables();
      unsubWorkRotas();
      unsubBinSchedule();
    };
  }, [authReady, userUid, householdRoot, householdId, eventsLimit, showToast]);

  const signInWithGoogle = useCallback(async () => {
    if (isNativePlatform()) {
      try {
        const { SocialLogin } = await import('@capgo/capacitor-social-login');
        const webClientId =
          (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined)?.trim() ||
          firebaseConfig.oAuthClientId;

        await SocialLogin.initialize({
          google: {
            webClientId,
            mode: 'online',
            skipAuthOnlyAuthorizationAfterSignIn: true,
          },
        });

        const response = await SocialLogin.login({
          provider: 'google',
          options: {},
        });

        const idToken =
          response.result.responseType === 'online' ? response.result.idToken : undefined;
        if (!idToken) {
          throw new Error('Google Sign-In did not return an ID token.');
        }

        const credential = GoogleAuthProvider.credential(idToken);
        await signInWithCredential(auth, credential);
        return;
      } catch (error) {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code || '')
            : '';
        const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
        if (code === 'USER_CANCELLED' || msg.includes('cancel') || msg.includes('dismiss')) {
          return;
        }
        throw error;
      }
    }

    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        msg.includes('popup-closed-by-user') ||
        msg.includes('cancelled-popup-request')
      ) {
        return;
      }

      if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }

      throw error;
    }
  }, []);

  const connectGoogleCalendar = useCallback(async (): Promise<string | null> => {
    if (isNativePlatform()) {
      try {
        const nativeRes = await signInWithNativeGoogle({ includeCalendarScopes: true });
        const token = nativeRes.accessToken || null;
        setGoogleAccessToken(token);
        setGoogleCalendarConnected(token !== null);
        if (!token) {
          showToast('Google did not return a calendar access token. Please try again.', 'error');
        } else {
          showToast('Google Calendar connected for this session', 'success');
        }
        return token;
      } catch (error) {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code || '')
            : '';
        const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
        if (code === 'USER_CANCELLED' || msg.includes('cancel') || msg.includes('dismiss')) {
          return null;
        }
        showToast('Could not connect Google Calendar on this device. Please try again.', 'error');
        throw error;
      }
    }

    try {
      const result = await signInWithPopup(auth, googleCalendarProvider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      const token = cred?.accessToken || null;
      setGoogleAccessToken(token);
      setGoogleCalendarConnected(token !== null);
      if (!token) {
        showToast('Google did not return a calendar access token. Please try again.', 'error');
      } else {
        showToast('Google Calendar connected for this session', 'success');
      }
      return token;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('popup-closed-by-user') || msg.includes('cancelled-popup-request')) {
        return null;
      }
      showToast('Could not connect Google Calendar. Please allow popups and try again.', 'error');
      throw error;
    }
  }, [showToast]);

  const clearGoogleCalendarSession = useCallback(() => {
    clearGoogleAccessToken();
    setGoogleCalendarConnected(false);
  }, []);

  const signOut = useCallback(async () => {
    try {
      const currentUid = auth.currentUser?.uid || '';
      clearGoogleAccessToken();
      setGoogleCalendarConnected(false);
      await signOutNativeGoogle();
      await firebaseSignOut(auth);
      if (currentUid) clearLastHouseholdPointer(currentUid);
      showToast('Signed out');
    } catch {
      showToast('Could not sign out right now. Please try again.', 'error');
    }
  }, [showToast]);

  const createHousehold: FamilyContextValue['createHousehold'] = useCallback(
    async ({ name, bankHolidayRegion, councilName, councilPostcode, initialMembers }) => {
      if (!user) throw new Error('Sign in required.');
      const cleanName = name.trim().slice(0, LIMITS.HOUSEHOLD_NAME_MAX);
      if (!cleanName) throw new Error('Enter a household or household name.');

      const newHouseholdId = makeSafeId('hh');
      const inviteCode = generateInviteCode(10);
      const displayName = (user.displayName || 'Family Owner').trim().slice(0, LIMITS.DISPLAY_NAME_MAX) || 'Owner';
      const now = serverTimestamp();

      const userRef = doc(db, 'users', user.uid);
      const existingUserSnap = await getDoc(userRef);

      const normalizedUserEmail = (user.email || '').trim().toLowerCase().slice(0, LIMITS.PROFILE_EMAIL_MAX);
      const batch = writeBatch(db);
      batch.set(doc(db, 'families', newHouseholdId), {
        name: cleanName,
        ownerId: user.uid,
        ownerUid: user.uid,
        memberUids: [user.uid],
        memberEmails: normalizedUserEmail ? [normalizedUserEmail] : [],
        inviteCode,
        bankHolidayRegion,
        councilName: councilName.trim().slice(0, LIMITS.COUNCIL_NAME_MAX),
        councilPostcode: councilPostcode.trim().toUpperCase().slice(0, LIMITS.COUNCIL_POSTCODE_MAX),
        createdAt: now,
        updatedAt: now,
      });

      batch.set(doc(db, 'families', newHouseholdId, 'access', user.uid), {
        uid: user.uid,
        householdId: newHouseholdId,
        displayName,
        role: 'owner',
        joinedViaCode: inviteCode,
        createdAt: now,
      });

      batch.set(doc(db, 'invites', inviteCode), {
        code: inviteCode,
        householdId: newHouseholdId,
        householdName: cleanName,
        createdBy: user.uid,
        createdAt: now,
      });

      if (existingUserSnap.exists()) {
        batch.update(userRef, {
          householdId: newHouseholdId,
          updatedAt: now,
        });
      } else {
        batch.set(userRef, {
          userId: user.uid,
          householdId: newHouseholdId,
          createdAt: now,
          updatedAt: now,
        });
      }

      const validMembers = initialMembers
        .map((m) => ({
          name: m.name.trim().slice(0, LIMITS.PROFILE_NAME_MAX),
          role: m.role,
          color: m.color,
        }))
        .filter((m) => m.name.length > 0)
        .slice(0, 12);

      for (const m of validMembers) {
        const pid = makeSafeId('mem');
        batch.set(doc(db, 'families', newHouseholdId, 'profiles', pid), {
          householdId: newHouseholdId,
          name: m.name,
          role: m.role,
          initials: deriveInitials(m.name).slice(0, LIMITS.PROFILE_INITIALS_MAX),
          color: m.color,
          birthYear: null,
          createdBy: user.uid,
          createdAt: now,
          updatedAt: now,
        });
      }

      try {
        await batch.commit();
        saveLastHouseholdPointer(user.uid, newHouseholdId, 'families');
        setHouseholdRoot('families');
        setHouseholdId(newHouseholdId);
        showToast(`Created ${cleanName}`, 'success');
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `families/${newHouseholdId}`);
      }
    },
    [user, showToast]
  );

  const lookupInvite: FamilyContextValue['lookupInvite'] = useCallback(async (rawCode: string) => {
    const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!PATTERNS.INVITE_CODE.test(code)) return null;
    try {
      const snap = await getDoc(doc(db, 'invites', code));
      if (snap.exists()) {
        const d = snap.data();
        return {
          code: String(d.code || code),
          householdId: String(d.householdId || ''),
          householdName: String(d.householdName || 'Family Household'),
        };
      }
      return null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `invites/${code}`);
    }
  }, []);

  const joinHousehold: FamilyContextValue['joinHousehold'] = useCallback(
    async (rawCode: string) => {
      if (!user) throw new Error('Sign in required.');
      const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!PATTERNS.INVITE_CODE.test(code)) {
        throw new Error('Enter a valid invite code (8–24 letters and numbers).');
      }

      const invite = await lookupInvite(code);
      if (!invite || !invite.householdId) {
        throw new Error('Invite code not found. Double-check with your household owner.');
      }

      const displayName = (user.displayName || 'Family Member').trim().slice(0, LIMITS.DISPLAY_NAME_MAX) || 'Member';
      const normalizedJoinEmail = (user.email || '').trim().toLowerCase().slice(0, LIMITS.PROFILE_EMAIL_MAX);
      const userRef = doc(db, 'users', user.uid);
      const existingUserSnap = await getDoc(userRef).catch(() => null);
      const userExists = Boolean(existingUserSnap?.exists());

      const attemptAtomicJoin = async (colRoot: HouseholdCollectionRoot): Promise<boolean> => {
        const familyRef = doc(db, colRoot, invite.householdId);
        const accessRef = doc(db, colRoot, invite.householdId, 'access', user.uid);
        const existingAccessSnap = await getDoc(accessRef).catch(() => null);
        const now = serverTimestamp();

        const batch = writeBatch(db);
        if (!existingAccessSnap?.exists()) {
          batch.set(accessRef, {
            uid: user.uid,
            householdId: invite.householdId,
            displayName,
            role: 'member',
            joinedViaCode: code,
            createdAt: now,
          });
        }

        const familyPatch: Record<string, unknown> = {
          memberUids: arrayUnion(user.uid),
          updatedAt: now,
        };
        if (normalizedJoinEmail) {
          familyPatch.memberEmails = arrayUnion(normalizedJoinEmail);
        }
        batch.update(familyRef, familyPatch);

        if (userExists) {
          batch.update(userRef, {
            householdId: invite.householdId,
            updatedAt: now,
          });
        } else {
          batch.set(userRef, {
            userId: user.uid,
            householdId: invite.householdId,
            createdAt: now,
            updatedAt: now,
          });
        }

        try {
          await batch.commit();
          return true;
        } catch (err) {
          const errCode =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code?: unknown }).code || '')
              : '';
          const errMsg = err instanceof Error ? err.message.toLowerCase() : '';
          if (colRoot === 'families' && (errCode.includes('not-found') || errMsg.includes('no document to update'))) {
            return false;
          }
          throw err;
        }
      };

      let resolvedRoot: HouseholdCollectionRoot = 'families';
      try {
        const joinedFamilies = await attemptAtomicJoin('families');
        if (!joinedFamilies) {
          resolvedRoot = 'households';
          const joinedHouseholds = await attemptAtomicJoin('households');
          if (!joinedHouseholds) {
            throw new Error(
              'That invite code points to a household that no longer exists. Ask the household owner for a fresh code.'
            );
          }
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `${resolvedRoot}/${invite.householdId}`);
      }

      saveLastHouseholdPointer(user.uid, invite.householdId, resolvedRoot);
      setHouseholdRoot(resolvedRoot);
      setHouseholdId(invite.householdId);
      showToast(`Joined ${invite.householdName}`, 'success');
    },
    [user, lookupInvite, showToast]
  );

  const leaveHousehold = useCallback(async () => {
    if (!user || !household) return;
    if (household.ownerId === user.uid) {
      showToast('Household owners cannot leave without transferring or keeping the household.', 'error');
      return;
    }
    const batch = writeBatch(db);
    batch.update(doc(db, householdRoot, household.id), {
      memberUids: arrayRemove(user.uid),
      updatedAt: serverTimestamp(),
    });
    batch.delete(doc(db, householdRoot, household.id, 'access', user.uid));
    batch.update(doc(db, 'users', user.uid), {
      householdId: '',
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
      clearLastHouseholdPointer(user.uid);
      setHouseholdRoot('families');
      setHouseholdId('');
      showToast('Left household');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${householdRoot}/${household.id}/access/${user.uid}`);
    }
  }, [user, household, householdRoot, showToast]);

  const removeAccessMember = useCallback(
    async (memberUid: string) => {
      if (!user || !household || household.ownerId !== user.uid || memberUid === user.uid) return;
      const path = `${householdRoot}/${household.id}/access/${memberUid}`;
      const batch = writeBatch(db);
      batch.delete(doc(db, path));
      batch.update(doc(db, householdRoot, household.id), {
        memberUids: arrayRemove(memberUid),
        updatedAt: serverTimestamp(),
      });
      try {
        await batch.commit();
        showToast('Member access removed');
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [user, household, householdRoot, showToast]
  );

  const linkAccessMemberProfile: FamilyContextValue['linkAccessMemberProfile'] = useCallback(
    async (memberUid: string, profileId: string) => {
      if (!user || !household) {
        throw new Error('Sign in required.');
      }
      const isHouseholdOwnerUser = household.ownerId === user.uid;
      if (!isHouseholdOwnerUser && memberUid !== user.uid) {
        throw new Error('Only the household owner or the account holder can change this link.');
      }
      const targetAccount = accessMembers.find((m) => m.uid === memberUid);
      if (!targetAccount) {
        throw new Error('Connected account not found.');
      }

      const cleanProfileId = profileId.trim();
      const targetProfile = cleanProfileId
        ? profiles.find((p) => p.id === cleanProfileId) || null
        : null;
      if (cleanProfileId && !targetProfile) {
        throw new Error('Selected household member was not found.');
      }

      if ((targetAccount.linkedProfileId || '') === cleanProfileId) {
        return;
      }

      const conflictingAccount = cleanProfileId
        ? accessMembers.find((m) => m.uid !== memberUid && m.linkedProfileId === cleanProfileId)
        : undefined;

      if (conflictingAccount && !isHouseholdOwnerUser) {
        throw new Error(
          `${targetProfile?.name || 'That member'} is already linked to ${conflictingAccount.displayName}. Ask the household owner to unlink it first.`
        );
      }

      const targetPath = `${householdRoot}/${household.id}/access/${memberUid}`;
      try {
        const batch = writeBatch(db);
        if (conflictingAccount && isHouseholdOwnerUser) {
          batch.update(doc(db, `${householdRoot}/${household.id}/access/${conflictingAccount.uid}`), {
            linkedProfileId: '',
          });
        }
        batch.update(doc(db, targetPath), {
          linkedProfileId: cleanProfileId,
        });
        await batch.commit();
        showToast(
          targetProfile
            ? `Linked ${targetAccount.displayName} to ${targetProfile.name}`
            : `Unlinked ${targetAccount.displayName}`,
          'success'
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, targetPath);
      }
    },
    [user, household, householdRoot, accessMembers, profiles, showToast]
  );

  const rotateInviteCode = useCallback(async (): Promise<string> => {
    if (!user || !household || household.ownerId !== user.uid) {
      throw new Error('Only the household owner can regenerate the invite code.');
    }
    const newCode = generateInviteCode(10);
    const now = serverTimestamp();
    const batch = writeBatch(db);
    batch.update(doc(db, householdRoot, household.id), {
      inviteCode: newCode,
      updatedAt: now,
    });
    batch.set(doc(db, 'invites', newCode), {
      code: newCode,
      householdId: household.id,
      householdName: household.name.slice(0, LIMITS.HOUSEHOLD_NAME_MAX),
      createdBy: user.uid,
      createdAt: now,
    });
    if (household.inviteCode && PATTERNS.INVITE_CODE.test(household.inviteCode)) {
      batch.delete(doc(db, 'invites', household.inviteCode));
    }
    try {
      await batch.commit();
      showToast('Invite code regenerated', 'success');
      return newCode;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `${householdRoot}/${household.id}`);
    }
  }, [user, household, householdRoot, showToast]);

  const updateHouseholdSettings: FamilyContextValue['updateHouseholdSettings'] = useCallback(
    async (patch) => {
      if (!household) return;
      const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (patch.name !== undefined) {
        const clean = patch.name.trim().slice(0, LIMITS.HOUSEHOLD_NAME_MAX);
        if (!clean) throw new Error('Household name cannot be empty.');
        updates.name = clean;
      }
      if (patch.bankHolidayRegion !== undefined) {
        updates.bankHolidayRegion = patch.bankHolidayRegion;
      }
      if (patch.councilName !== undefined) {
        updates.councilName = patch.councilName.trim().slice(0, LIMITS.COUNCIL_NAME_MAX);
      }
      if (patch.councilPostcode !== undefined) {
        updates.councilPostcode = patch.councilPostcode.trim().toUpperCase().slice(0, LIMITS.COUNCIL_POSTCODE_MAX);
      }
      const path = `${householdRoot}/${household.id}`;
      try {
        const res = await commitFirestoreWrite(updateDoc(doc(db, path), updates), {
          label: 'Household settings',
          onQueuedOffline: () => {
            if (shouldShowOfflineSaveToast()) showToast(OFFLINE_SAVED_TOAST, 'default');
          },
        });
        if (!res.queuedOffline) showToast('Household settings saved', 'success');
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [household, householdRoot, showToast]
  );

  const binSettings = useMemo(
    () => normalizeBinSettings(household?.binSettings),
    [household?.binSettings]
  );

  const updateBinSettings: FamilyContextValue['updateBinSettings'] = useCallback(
    async (patch) => {
      if (!household) return;
      const merged = normalizeBinSettings({
        ...normalizeBinSettings(household.binSettings),
        ...patch,
      });
      const path = `${householdRoot}/${household.id}`;
      try {
        await updateDoc(doc(db, path), {
          binSettings: merged,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [household, householdRoot]
  );

  const reconcileBinEventsAndReminder = useCallback(
    async (
      occurrences: BinCollectionOccurrence[],
      propertyId: string,
      address: string,
      portalUrl: string,
      extraOps: Array<
        | { kind: 'set'; refPath: string; data: Record<string, unknown> }
        | { kind: 'update'; refPath: string; data: Record<string, unknown> }
        | { kind: 'delete'; refPath: string }
      > = []
    ) => {
      if (!user || !household || occurrences.length === 0) return;
      const todayISO = getTodayISO();
      const upcoming = occurrences.filter((occ) => occ.date >= todayISO).slice(0, 14);
      if (upcoming.length === 0 && extraOps.length === 0) return;

      const existingEvents = eventsRef.current;
      const existingById = new Map(existingEvents.map((ev) => [ev.id, ev]));
      const desiredIds = new Set<string>();
      const now = serverTimestamp();
      const ops: Array<
        | { kind: 'set'; refPath: string; data: Record<string, unknown> }
        | { kind: 'update'; refPath: string; data: Record<string, unknown> }
        | { kind: 'delete'; refPath: string }
      > = [...extraOps];

      const cleanLocation = (address || '').trim().slice(0, LIMITS.EVENT_LOCATION_MAX);
      const cleanPortalUrl = PATTERNS.HTTP_URL.test(portalUrl)
        ? portalUrl.slice(0, LIMITS.EVENT_SOURCE_URL_MAX)
        : '';

      for (const occ of upcoming) {
        const eventId = buildBinEventId(propertyId, occ.date);
        desiredIds.add(eventId);
        const title = formatBinCollectionTitle(occ.kind).slice(0, LIMITS.EVENT_TITLE_MAX);
        const sourceTag = encodeBinEventSourceTag(occ.kind, propertyId);
        const notes = occ.note.slice(0, LIMITS.EVENT_NOTES_MAX);
        const existing = existingById.get(eventId);
        const refPath = `${householdRoot}/${household.id}/events/${eventId}`;

        if (existing) {
          const changed =
            existing.title !== title ||
            existing.startDate !== occ.date ||
            existing.endDate !== occ.date ||
            existing.sourceTag !== sourceTag ||
            existing.location !== cleanLocation ||
            existing.notes !== notes ||
            existing.sourceUrl !== cleanPortalUrl;
          if (changed) {
            ops.push({
              kind: 'update',
              refPath,
              data: {
                title,
                category: 'other',
                startDate: occ.date,
                endDate: occ.date,
                allDay: true,
                startTime: '',
                endTime: '',
                memberIds: [],
                location: cleanLocation,
                sourceTag,
                sourceUrl: cleanPortalUrl,
                notes,
                updatedAt: now,
              },
            });
          }
        } else {
          ops.push({
            kind: 'set',
            refPath,
            data: {
              householdId: household.id,
              title,
              category: 'other',
              startDate: occ.date,
              endDate: occ.date,
              allDay: true,
              startTime: '',
              endTime: '',
              memberIds: [],
              location: cleanLocation,
              clinician: '',
              recurrence: 'none',
              recurrenceConfig: null,
              birthYear: null,
              childcareNeeded: false,
              checklist: [],
              sourceTag,
              sourceUrl: cleanPortalUrl,
              notes,
              letterId: '',
              referenceNumber: '',
              createdBy: user.uid,
              createdAt: now,
              updatedAt: now,
            },
          });
        }
      }

      // Remove outdated future Bridgend bin events if dates shifted or property changed
      for (const ev of existingEvents) {
        if (isBinCollectionEvent(ev) && ev.startDate >= todayISO && !desiredIds.has(ev.id)) {
          ops.push({
            kind: 'delete',
            refPath: `${householdRoot}/${household.id}/events/${ev.id}`,
          });
        }
      }

      // Maintain a single rolling next-collection ReminderNote for Notes/Reminders & My Day
      const nextOcc = upcoming[0];
      if (nextOcc) {
        const remTitle = (
          nextOcc.kind === 'all_bins'
            ? 'Put out all bins (Recycling & Refuse)'
            : 'Put out recycling bins'
        ).slice(0, LIMITS.REMINDER_TITLE_MAX);
        const remNotes = [
          address ? `Address: ${address}` : '',
          nextOcc.note,
        ]
          .filter(Boolean)
          .join(' · ')
          .slice(0, LIMITS.REMINDER_NOTES_MAX);
        const remPath = `${householdRoot}/${household.id}/reminders/${BIN_REMINDER_ID}`;
        const existingRem = remindersRef.current.find((r) => r.id === BIN_REMINDER_ID);
        if (existingRem) {
          const remChanged =
            existingRem.dueDate !== nextOcc.date ||
            existingRem.title !== remTitle ||
            existingRem.notes !== remNotes ||
            (existingRem.dueDate < nextOcc.date && existingRem.completed);
          if (remChanged) {
            ops.push({
              kind: 'update',
              refPath: remPath,
              data: {
                title: remTitle,
                topic: 'home',
                dueDate: nextOcc.date,
                completed: existingRem.dueDate === nextOcc.date ? existingRem.completed : false,
                notes: remNotes,
                updatedAt: now,
              },
            });
          }
        } else {
          ops.push({
            kind: 'set',
            refPath: remPath,
            data: {
              householdId: household.id,
              title: remTitle,
              topic: 'home',
              dueDate: nextOcc.date,
              pinned: false,
              completed: false,
              memberIds: [],
              notes: remNotes,
              recurrence: 'none',
              recurrenceConfig: null,
              recurrenceCompleted: 0,
              createdBy: user.uid,
              createdAt: now,
              updatedAt: now,
            },
          });
        }
      }

      if (ops.length === 0) return;

      const CHUNK_SIZE = 300;
      for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        const chunk = ops.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const op of chunk) {
          const ref = doc(db, op.refPath);
          if (op.kind === 'set') batch.set(ref, op.data);
          else if (op.kind === 'update') batch.update(ref, op.data);
          else batch.delete(ref);
        }
        await batch.commit();
      }
    },
    [user, household, householdRoot]
  );

  const syncBinCollections: FamilyContextValue['syncBinCollections'] = useCallback(
    async (opts) => {
      const targetProp = (opts?.propertyId ?? '').trim();
      const targetPostcode = (opts?.postcode ?? '').trim().toUpperCase();
      const targetHouse = (opts?.house ?? '').trim();
      const effectiveProp =
        targetProp ||
        (!targetPostcode && !targetHouse ? binSettings.propertyId || DEFAULT_BRIDGEND_PROPERTY_ID : '');
      const saveAsDefault = opts?.saveAsDefault !== false;
      const silent = Boolean(opts?.silent);

      setBinSyncing(true);
      if (!silent) {
        setBinLookupResult(null);
      }
      try {
        const result = await fetchBridgendBinCollection({
          propertyId: effectiveProp,
          postcode: targetPostcode,
          house: targetHouse,
        });
        setBinLookupResult(result);

        if (result.ok && result.services.length > 0) {
          const resolvedPropId = result.propertyId || effectiveProp || DEFAULT_BRIDGEND_PROPERTY_ID;
          const occurrences = projectBridgendCollections(result.services);

          if (household && user) {
            const docData: BinScheduleCacheDoc = {
              id: BIN_SCHEDULE_DOC_ID,
              householdId: household.id,
              provider: 'bridgend',
              propertyId: resolvedPropId,
              postcode: result.postcode || targetPostcode || binSettings.postcode,
              house: result.house || targetHouse || binSettings.house,
              address: result.address || binSettings.address,
              portalUrl: result.portalUrl,
              fetchedAt: result.fetchedAt,
              lastStatus: result.status,
              lastDiagnosticCode: result.diagnosticCode,
              lastError: '',
              services: result.services,
              occurrences,
              updatedBy: user.uid,
            };

            setBinSchedule(docData);
            writeBinScheduleCache(household.id, docData);

            const extraBinOps: Array<
              | { kind: 'set'; refPath: string; data: Record<string, unknown> }
              | { kind: 'update'; refPath: string; data: Record<string, unknown> }
              | { kind: 'delete'; refPath: string }
            > = [
              {
                kind: 'set',
                refPath: `${householdRoot}/${household.id}/binSchedules/${BIN_SCHEDULE_DOC_ID}`,
                data: {
                  ...docData,
                  updatedAt: serverTimestamp(),
                },
              },
            ];

            if (saveAsDefault) {
              const nextSettings = normalizeBinSettings({
                ...binSettings,
                propertyId: resolvedPropId,
                postcode: docData.postcode,
                house: docData.house,
                address: docData.address,
                lastSyncedAt: result.fetchedAt,
                lastStatus: result.status,
                lastDiagnosticCode: result.diagnosticCode,
                lastError: '',
              });
              extraBinOps.push({
                kind: 'update',
                refPath: `${householdRoot}/${household.id}`,
                data: {
                  binSettings: nextSettings,
                  updatedAt: serverTimestamp(),
                },
              });
            }

            await reconcileBinEventsAndReminder(
              occurrences,
              resolvedPropId,
              docData.address,
              docData.portalUrl,
              extraBinOps
            ).catch(() => {
              // Offline cache already saved to localStorage; Firestore queues when online
            });
          }

          if (!silent) {
            showToast(
              `Bridgend bin dates synced (${occurrences.length} upcoming)`,
              'success'
            );
          }
          return result;
        }

        // Persist portal-level diagnostics (not transient client offline/network blips)
        const isTransientClientError =
          result.diagnosticCode === 'CLIENT_NETWORK_ERROR' ||
          result.diagnosticCode === 'CLIENT_OFFLINE' ||
          result.diagnosticCode === 'CLIENT_TIMEOUT';
        if (household && result.status !== 'ambiguous' && saveAsDefault && !isTransientClientError) {
          const nextSettings = normalizeBinSettings({
            ...binSettings,
            lastStatus: result.status,
            lastDiagnosticCode: result.diagnosticCode,
            lastError: result.message,
          });
          await updateDoc(doc(db, householdRoot, household.id), {
            binSettings: nextSettings,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }

        if (!silent && result.status !== 'ambiguous') {
          showToast(result.message || 'Could not refresh Bridgend bin dates.', 'error');
        }
        return result;
      } finally {
        setBinSyncing(false);
      }
    },
    [
      binSettings,
      household,
      householdRoot,
      reconcileBinEventsAndReminder,
      showToast,
      user,
    ]
  );

  // Auto-refresh Bridgend bin dates on startup when household loads and cache is missing or stale
  useEffect(() => {
    if (!hasHousehold || dataLoading || !household) return;
    if (binSettings.autoSync === false) return;
    const propId = binSettings.propertyId || DEFAULT_BRIDGEND_PROPERTY_ID;
    const attemptKey = `${household.id}|${propId}`;
    if (binAutoSyncAttemptedRef.current === attemptKey) return;

    const cached = binSchedule || readBinScheduleCache(household.id);
    const fetchedMs = cached?.fetchedAt ? Date.parse(cached.fetchedAt) : 0;
    const isFresh =
      Boolean(cached) &&
      cached?.propertyId === propId &&
      Number.isFinite(fetchedMs) &&
      Date.now() - fetchedMs < BIN_CACHE_TTL_MS &&
      (cached?.services.length ?? 0) > 0;

    if (isFresh && cached) {
      binAutoSyncAttemptedRef.current = attemptKey;
      // Ensure cached occurrences are still projected into calendar if needed
      const occs = projectBridgendCollections(cached.services);
      void reconcileBinEventsAndReminder(
        occs,
        cached.propertyId,
        cached.address,
        cached.portalUrl
      ).catch(() => {});
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }

    binAutoSyncAttemptedRef.current = attemptKey;
    void syncBinCollections({
      propertyId: propId,
      saveAsDefault: true,
      silent: true,
    });
  }, [
    hasHousehold,
    dataLoading,
    household,
    binSettings.autoSync,
    binSettings.propertyId,
    binSchedule,
    reconcileBinEventsAndReminder,
    syncBinCollections,
  ]);

  const computeUpdatedMemberEmails = useCallback(
    async (
      _fid: string,
      nextProfilesList: Array<{ email?: string }>,
      removedEmail?: string
    ): Promise<string[]> => {
      const emailSet = new Set<string>();
      for (const p of nextProfilesList) {
        const clean = (p.email || '').trim().toLowerCase().slice(0, LIMITS.PROFILE_EMAIL_MAX);
        if (clean) emailSet.add(clean);
      }
      const currentUserEmail = (user?.email || '').trim().toLowerCase().slice(0, LIMITS.PROFILE_EMAIL_MAX);
      if (currentUserEmail) emailSet.add(currentUserEmail);

      // Reuse live in-memory household.memberEmails instead of issuing an extra getDoc read
      const rawEmails = household?.memberEmails;
      if (Array.isArray(rawEmails)) {
        const cleanRemoved = (removedEmail || '').trim().toLowerCase();
        for (const entry of rawEmails) {
          if (typeof entry !== 'string') continue;
          const clean = entry.trim().toLowerCase().slice(0, LIMITS.PROFILE_EMAIL_MAX);
          if (!clean) continue;
          if (cleanRemoved && clean === cleanRemoved) continue;
          emailSet.add(clean);
        }
      }

      return Array.from(emailSet).slice(0, 30);
    },
    [user?.email, household?.memberEmails]
  );

  const addProfile = useCallback(
    async (input: ProfileDraftInput): Promise<string | undefined> => {
      if (!user || !household) return undefined;
      const cleanName = input.name.trim().slice(0, LIMITS.PROFILE_NAME_MAX);
      if (!cleanName) throw new Error('Enter a name.');
      const pid = makeSafeId('mem');
      const path = `${householdRoot}/${household.id}/profiles/${pid}`;
      const initials = (input.initials?.trim() || deriveInitials(cleanName))
        .toUpperCase()
        .slice(0, LIMITS.PROFILE_INITIALS_MAX);
      const birthDate = sanitizeOptionalDate(input.birthDate);
      const birthYear = birthDate
        ? sanitizeBirthYear(Number.parseInt(birthDate.slice(0, 4), 10))
        : sanitizeBirthYear(input.birthYear);
      const email = (input.email || '').trim().toLowerCase().slice(0, LIMITS.PROFILE_EMAIL_MAX);
      const now = serverTimestamp();
      const nextMemberEmails = await computeUpdatedMemberEmails(
        household.id,
        [...profiles, { email }]
      );
      const batch = writeBatch(db);
      batch.set(doc(db, path), {
        householdId: household.id,
        name: cleanName,
        role: input.role,
        initials: initials || '?',
        color: sanitizeMemberColor(input.color, 'blue'),
        birthYear,
        birthDate,
        email,
        createdBy: user.uid,
        createdAt: now,
        updatedAt: now,
      });
      batch.update(doc(db, householdRoot, household.id), {
        memberEmails: nextMemberEmails,
        updatedAt: now,
      });
      if (birthDate) {
        const bdayId = linkedBirthdayEventId(pid);
        batch.set(doc(db, `${householdRoot}/${household.id}/events/${bdayId}`), {
          householdId: household.id,
          title: `${cleanName}'s Birthday`.slice(0, LIMITS.EVENT_TITLE_MAX),
          category: 'birthday',
          startDate: birthDate,
          endDate: birthDate,
          allDay: true,
          startTime: '',
          endTime: '',
          memberIds: [pid],
          location: '',
          clinician: '',
          recurrence: 'yearly',
          birthYear,
          childcareNeeded: false,
          checklist: [],
          sourceTag: 'profile-birthday',
          sourceUrl: '',
          notes: '',
          letterId: '',
          referenceNumber: '',
          createdBy: user.uid,
          createdAt: now,
          updatedAt: now,
        });
      }
      try {
        const res = await commitFirestoreWrite(batch.commit(), {
          label: `Add member "${cleanName}"`,
        });
        showToast(
          res.queuedOffline
            ? OFFLINE_SAVED_TOAST
            : birthDate
              ? `Added ${cleanName} and synced birthday to calendar`
              : `Added ${cleanName}`,
          res.queuedOffline ? 'default' : 'success'
        );
        return pid;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
        return undefined;
      }
    },
    [user, household, householdRoot, profiles, computeUpdatedMemberEmails, showToast]
  );

  const updateProfile = useCallback(
    async (profileId: string, input: ProfileDraftInput) => {
      if (!user || !household) return;
      const cleanName = input.name.trim().slice(0, LIMITS.PROFILE_NAME_MAX);
      if (!cleanName) throw new Error('Enter a name.');
      const path = `${householdRoot}/${household.id}/profiles/${profileId}`;
      const initials = (input.initials?.trim() || deriveInitials(cleanName))
        .toUpperCase()
        .slice(0, LIMITS.PROFILE_INITIALS_MAX);
      const birthDate = sanitizeOptionalDate(input.birthDate);
      const birthYear = birthDate
        ? sanitizeBirthYear(Number.parseInt(birthDate.slice(0, 4), 10))
        : sanitizeBirthYear(input.birthYear);
      const email = (input.email || '').trim().toLowerCase().slice(0, LIMITS.PROFILE_EMAIL_MAX);
      const previousProfile = profiles.find((p) => p.id === profileId);
      const removedEmail =
        previousProfile?.email && previousProfile.email !== email ? previousProfile.email : undefined;
      const nextProfilesList = profiles.map((p) => (p.id === profileId ? { ...p, email } : p));
      const now = serverTimestamp();
      const bdayId = linkedBirthdayEventId(profileId);
      const bdayRef = doc(db, `${householdRoot}/${household.id}/events/${bdayId}`);
      try {
        const [existingBday, nextMemberEmails] = await Promise.all([
          isClientCurrentlyOffline()
            ? getDocFromCache(bdayRef).catch(() => getDoc(bdayRef))
            : getDoc(bdayRef).catch(() => getDocFromCache(bdayRef)),
          computeUpdatedMemberEmails(household.id, nextProfilesList, removedEmail),
        ]);
        const batch = writeBatch(db);
        batch.update(doc(db, path), {
          name: cleanName,
          role: input.role,
          initials: initials || '?',
          color: sanitizeMemberColor(input.color, 'blue'),
          birthYear,
          birthDate,
          email,
          updatedAt: now,
        });
        batch.update(doc(db, householdRoot, household.id), {
          memberEmails: nextMemberEmails,
          updatedAt: now,
        });
        if (birthDate) {
          if (existingBday.exists()) {
            // Update Tier-2 compatible fields only so co-parent members can also update profile birthdays
            batch.update(bdayRef, {
              title: `${cleanName}'s Birthday`.slice(0, LIMITS.EVENT_TITLE_MAX),
              category: 'birthday',
              startDate: birthDate,
              endDate: birthDate,
              allDay: true,
              recurrence: 'yearly',
              birthYear,
              memberIds: [profileId],
              updatedAt: now,
            });
          } else {
            batch.set(bdayRef, {
              householdId: household.id,
              title: `${cleanName}'s Birthday`.slice(0, LIMITS.EVENT_TITLE_MAX),
              category: 'birthday',
              startDate: birthDate,
              endDate: birthDate,
              allDay: true,
              startTime: '',
              endTime: '',
              memberIds: [profileId],
              location: '',
              clinician: '',
              recurrence: 'yearly',
              birthYear,
              childcareNeeded: false,
              checklist: [],
              sourceTag: 'profile-birthday',
              sourceUrl: '',
              notes: '',
              letterId: '',
              referenceNumber: '',
              createdBy: user.uid,
              createdAt: now,
              updatedAt: now,
            });
          }
        } else if (existingBday.exists()) {
          batch.delete(bdayRef);
        }
        const res = await commitFirestoreWrite(batch.commit(), {
          label: `Update member "${cleanName}"`,
        });
        showToast(
          res.queuedOffline
            ? OFFLINE_SAVED_TOAST
            : birthDate
              ? `Updated ${cleanName} and synced birthday`
              : `Updated ${cleanName}`,
          res.queuedOffline ? 'default' : 'success'
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [user, household, householdRoot, profiles, computeUpdatedMemberEmails, showToast]
  );

  const deleteProfile = useCallback(
    async (profileId: string) => {
      if (!user || !household) return;
      const path = `${householdRoot}/${household.id}/profiles/${profileId}`;
      const bdayRef = doc(db, `${householdRoot}/${household.id}/events/${linkedBirthdayEventId(profileId)}`);
      const targetProfile = profiles.find((p) => p.id === profileId);
      const nextProfilesList = profiles.filter((p) => p.id !== profileId);
      try {
        const [existingBday, nextMemberEmails] = await Promise.all([
          isClientCurrentlyOffline()
            ? getDocFromCache(bdayRef).catch(() => getDoc(bdayRef))
            : getDoc(bdayRef).catch(() => getDocFromCache(bdayRef)),
          computeUpdatedMemberEmails(household.id, nextProfilesList, targetProfile?.email),
        ]);
        const batch = writeBatch(db);
        batch.delete(doc(db, path));
        batch.update(doc(db, householdRoot, household.id), {
          memberEmails: nextMemberEmails,
          updatedAt: serverTimestamp(),
        });
        if (existingBday.exists()) {
          batch.delete(bdayRef);
        }
        const canClearAny = household.ownerId === user.uid;
        for (const member of accessMembers) {
          if (member.linkedProfileId === profileId && (canClearAny || member.uid === user.uid)) {
            batch.update(doc(db, `${householdRoot}/${household.id}/access/${member.uid}`), {
              linkedProfileId: '',
            });
          }
        }
        const res = await commitFirestoreWrite(batch.commit(), {
          label: `Remove member "${targetProfile?.name || 'member'}"`,
        });
        showToast(res.queuedOffline ? OFFLINE_SAVED_TOAST : 'Family member removed');
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [user, household, householdRoot, profiles, accessMembers, computeUpdatedMemberEmails, showToast]
  );

  const addEvent = useCallback(
    async (input: EventDraftInput) => {
      if (!user || !household) return;
      const title = input.title.trim().slice(0, LIMITS.EVENT_TITLE_MAX);
      if (!title) throw new Error('Enter an event title.');
      const startDate = input.startDate.trim();
      const endDate = input.endDate.trim() >= startDate ? input.endDate.trim() : startDate;
      if (!PATTERNS.DATE.test(startDate) || !PATTERNS.DATE.test(endDate)) {
        throw new Error('Enter valid start and end dates.');
      }
      const eid = makeSafeId('evt');
      const path = `${householdRoot}/${household.id}/events/${eid}`;
      const now = serverTimestamp();
      const rec =
        input.category === 'birthday'
          ? { recurrence: 'yearly' as RecurrenceRule, recurrenceConfig: null }
          : sanitizeRecurrenceForFirestore(input.recurrence, input.recurrenceConfig, startDate);
      try {
        const res = await commitFirestoreWrite(
          setDoc(doc(db, path), {
            householdId: household.id,
            title,
            category: input.category,
            startDate,
            endDate,
            allDay: Boolean(input.allDay),
            startTime: sanitizeTime(input.startTime, input.allDay),
            endTime: sanitizeTime(input.endTime, input.allDay),
            memberIds: sanitizeMemberIds(input.memberIds),
            location: input.location.trim().slice(0, LIMITS.EVENT_LOCATION_MAX),
            clinician: input.clinician.trim().slice(0, LIMITS.EVENT_CLINICIAN_MAX),
            recurrence: rec.recurrence,
            recurrenceConfig: rec.recurrenceConfig,
            birthYear: sanitizeBirthYear(input.birthYear),
            childcareNeeded: Boolean(input.childcareNeeded),
            checklist: sanitizeChecklist(input.checklist),
            sourceTag: (input.sourceTag || '').trim().slice(0, LIMITS.EVENT_SOURCE_TAG_MAX),
            sourceUrl: sanitizeUrl(input.sourceUrl),
            notes: input.notes.trim().slice(0, LIMITS.EVENT_NOTES_MAX),
            letterId:
              input.letterId && PATTERNS.ID.test(input.letterId)
                ? input.letterId.slice(0, 128)
                : '',
            referenceNumber: (input.referenceNumber || '').trim().slice(0, LIMITS.EVENT_REFERENCE_MAX),
            createdBy: user.uid,
            createdAt: now,
            updatedAt: now,
          }),
          { label: `Add "${title}"` }
        );
        showToast(res.queuedOffline ? OFFLINE_SAVED_TOAST : `Added "${title}"`, res.queuedOffline ? 'default' : 'success');
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [user, household, householdRoot, showToast]
  );

  const updateEvent = useCallback(
    async (eventId: string, input: EventDraftInput) => {
      if (!household) return;
      const title = input.title.trim().slice(0, LIMITS.EVENT_TITLE_MAX);
      if (!title) throw new Error('Enter an event title.');
      const startDate = input.startDate.trim();
      const endDate = input.endDate.trim() >= startDate ? input.endDate.trim() : startDate;
      if (!PATTERNS.DATE.test(startDate) || !PATTERNS.DATE.test(endDate)) {
        throw new Error('Enter valid start and end dates.');
      }
      const existing = events.find((ev) => ev.id === eventId);
      const canUpdateSourceTag = Boolean(
        user &&
          existing &&
          (existing.createdBy === user.uid || household.ownerId === user.uid)
      );
      const rec =
        input.category === 'birthday'
          ? { recurrence: 'yearly' as RecurrenceRule, recurrenceConfig: null }
          : sanitizeRecurrenceForFirestore(input.recurrence, input.recurrenceConfig, startDate);
      const patch: Record<string, unknown> = {
        title,
        category: input.category,
        startDate,
        endDate,
        allDay: Boolean(input.allDay),
        startTime: sanitizeTime(input.startTime, input.allDay),
        endTime: sanitizeTime(input.endTime, input.allDay),
        memberIds: sanitizeMemberIds(input.memberIds),
        location: input.location.trim().slice(0, LIMITS.EVENT_LOCATION_MAX),
        clinician: input.clinician.trim().slice(0, LIMITS.EVENT_CLINICIAN_MAX),
        recurrence: rec.recurrence,
        recurrenceConfig: rec.recurrenceConfig,
        birthYear: sanitizeBirthYear(input.birthYear),
        childcareNeeded: Boolean(input.childcareNeeded),
        checklist: sanitizeChecklist(input.checklist),
        notes: input.notes.trim().slice(0, LIMITS.EVENT_NOTES_MAX),
        referenceNumber: (input.referenceNumber || '').trim().slice(0, LIMITS.EVENT_REFERENCE_MAX),
        updatedAt: serverTimestamp(),
      };
      if (canUpdateSourceTag && input.sourceTag !== undefined) {
        const cleanTag = input.sourceTag.trim().slice(0, LIMITS.EVENT_SOURCE_TAG_MAX);
        if (cleanTag !== (existing?.sourceTag || '')) {
          patch.sourceTag = cleanTag;
        }
      }
      const path = `${householdRoot}/${household.id}/events/${eventId}`;
      try {
        const res = await commitFirestoreWrite(updateDoc(doc(db, path), patch), {
          label: `Save "${title}"`,
        });
        showToast(res.queuedOffline ? OFFLINE_SAVED_TOAST : `Saved "${title}"`, res.queuedOffline ? 'default' : 'success');
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [household, householdRoot, user, events, showToast]
  );

  const toggleEventChecklistItem = useCallback(
    async (event: FamilyEvent, itemId: string) => {
      if (!household) return;
      const updated = sanitizeChecklist(
        event.checklist.map((c) => (c.id === itemId ? { ...c, done: !c.done } : c))
      );
      const path = `${householdRoot}/${household.id}/events/${event.id}`;
      try {
        await commitFirestoreWrite(
          updateDoc(doc(db, path), {
            checklist: updated,
            updatedAt: serverTimestamp(),
          }),
          {
            label: `Checklist: ${event.title}`,
            onQueuedOffline: () => {
              if (shouldShowOfflineSaveToast()) showToast(OFFLINE_SAVED_TOAST, 'default');
            },
          }
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [household, householdRoot, showToast]
  );

  const deleteEvent = useCallback(
    async (eventId: string) => {
      if (!household) return;
      const path = `${householdRoot}/${household.id}/events/${eventId}`;
      try {
        const res = await commitFirestoreWrite(deleteDoc(doc(db, path)), {
          label: 'Delete event',
        });
        showToast(res.queuedOffline ? OFFLINE_SAVED_TOAST : 'Event deleted');
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [household, householdRoot, showToast]
  );

  const batchImportHolidays = useCallback(
    async (items: StagedHolidayItem[]): Promise<number> => {
      if (!user || !household) return 0;
      const valid = items
        .filter((it) => it.selected && it.title.trim().length > 0 && PATTERNS.DATE.test(it.startDate))
        .map((it) => ({
          ...it,
          title: it.title.trim().slice(0, LIMITS.EVENT_TITLE_MAX),
          endDate: PATTERNS.DATE.test(it.endDate) && it.endDate >= it.startDate ? it.endDate : it.startDate,
        }));

      if (valid.length === 0) return 0;

      const now = serverTimestamp();
      const CHUNK_SIZE = 200;
      try {
        for (let i = 0; i < valid.length; i += CHUNK_SIZE) {
          const chunk = valid.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const it of chunk) {
            const eid = makeSafeId('hol');
            batch.set(doc(db, householdRoot, household.id, 'events', eid), {
              householdId: household.id,
              title: it.title,
              category: it.category,
              startDate: it.startDate,
              endDate: it.endDate,
              allDay: true,
              startTime: '',
              endTime: '',
              memberIds: sanitizeMemberIds(it.memberIds || []),
              location: (it.location || '').trim().slice(0, LIMITS.EVENT_LOCATION_MAX),
              clinician: '',
              recurrence: 'none',
              birthYear: null,
              childcareNeeded: Boolean(it.childcareNeeded),
              checklist: [],
              sourceTag: it.sourceTag.trim().slice(0, LIMITS.EVENT_SOURCE_TAG_MAX),
              sourceUrl: sanitizeUrl(it.sourceUrl),
              notes: it.note.trim().slice(0, LIMITS.EVENT_NOTES_MAX),
              createdBy: user.uid,
              createdAt: now,
              updatedAt: now,
            });
          }
          const res = await commitFirestoreWrite(batch.commit(), {
            label: `Import ${chunk.length} holiday dates`,
          });
          if (res.queuedOffline && i + CHUNK_SIZE >= valid.length) {
            showToast(OFFLINE_SAVED_TOAST);
            return valid.length;
          }
        }
        showToast(`Imported ${valid.length} ${valid.length === 1 ? 'date' : 'dates'} to your calendar`, 'success');
        return valid.length;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `${householdRoot}/${household.id}/events`);
      }
    },
    [user, household, householdRoot, showToast]
  );

  const saveWorkRotaDefaults = useCallback(
    async (profileId: string, defaults: WorkShiftDefaults): Promise<void> => {
      if (!user || !household || !PATTERNS.ID.test(profileId)) return;
      const cleanDefaults = sanitizeWorkShiftDefaults(defaults);
      const path = `${householdRoot}/${household.id}/workRotas/${profileId}`;
      const existingCfg = workRotas.find((w) => w.id === profileId);
      const now = serverTimestamp();
      try {
        if (existingCfg) {
          await updateDoc(doc(db, path), {
            defaultShifts: cleanDefaults,
            lastUpdatedStamp: existingCfg.lastUpdatedStamp,
            lastImportedAt: existingCfg.lastImportedAt,
            updatedBy: user.uid,
            updatedAt: now,
          });
        } else {
          await setDoc(doc(db, path), {
            householdId: household.id,
            profileId,
            defaultShifts: cleanDefaults,
            lastUpdatedStamp: '',
            lastImportedAt: '',
            updatedBy: user.uid,
            createdAt: now,
            updatedAt: now,
          });
        }
        showToast('Saved default shift hours', 'success');
      } catch (error) {
        handleFirestoreError(
          error,
          existingCfg ? OperationType.UPDATE : OperationType.CREATE,
          path
        );
        throw error;
      }
    },
    [user, household, householdRoot, workRotas, showToast]
  );

  const batchApplyWorkRota = useCallback(
    async (params: {
      profileId: string;
      defaults: WorkShiftDefaults;
      lastUpdatedStamp: string;
      items: StagedWorkRotaDiffItem[];
      droppedToRemove?: DroppedWorkRotaEvent[];
    }): Promise<{ applied: number; removed: number }> => {
      if (!user || !household || !PATTERNS.ID.test(params.profileId)) {
        return { applied: 0, removed: 0 };
      }

      const cleanDefaults = sanitizeWorkShiftDefaults(params.defaults);
      const cleanStamp = params.lastUpdatedStamp
        .trim()
        .replace(/\s+/g, ' ')
        .slice(0, LIMITS.WORK_ROTA_STAMP_MAX);
      const selectedItems = params.items.filter(
        (it) => it.selected && PATTERNS.DATE.test(it.date) && it.title.trim().length > 0
      );
      const toRemove = (params.droppedToRemove || []).filter((d) => d.selectedToRemove);

      const ops: Array<
        | { kind: 'set'; refPath: string; data: Record<string, unknown> }
        | { kind: 'update'; refPath: string; data: Record<string, unknown> }
        | { kind: 'delete'; refPath: string }
      > = [];

      const now = serverTimestamp();
      const existingById = new Map(events.map((ev) => [ev.id, ev]));
      const batchId = makeWorkBatchId();
      const createdEventIds: string[] = [];
      const overwrittenEvents: FamilyEvent[] = [];

      for (const item of selectedItems) {
        const deterministicId = buildWorkRotaEventId(params.profileId, item.date);
        const existingMatch =
          item.existingEvent && PATTERNS.ID.test(item.existingEvent.id)
            ? item.existingEvent
            : existingById.get(deterministicId) || null;
        const targetId = existingMatch ? existingMatch.id : deterministicId;
        const refPath = `${householdRoot}/${household.id}/events/${targetId}`;
        const sourceTag = encodeWorkRotaSourceTag({
          code: item.code,
          rawLabel: item.rawLabel,
          starred: item.starred,
          versionStamp: cleanStamp,
          batchId,
        });
        const cleanTitle = item.title.trim().slice(0, LIMITS.EVENT_TITLE_MAX);
        const cleanNotes = item.notes.trim().slice(0, LIMITS.EVENT_NOTES_MAX);
        const cleanStart = item.allDay ? '' : sanitizeTime(item.startTime, false);
        const cleanEnd = item.allDay ? '' : sanitizeTime(item.endTime, false);

        if (existingMatch) {
          overwrittenEvents.push({ ...existingMatch });
          ops.push({
            kind: 'update',
            refPath,
            data: {
              title: cleanTitle,
              category: 'work',
              startDate: item.date,
              endDate: item.date,
              allDay: Boolean(item.allDay),
              startTime: cleanStart,
              endTime: cleanEnd,
              memberIds: [params.profileId],
              location: existingMatch.location || '',
              clinician: '',
              recurrence: 'none',
              recurrenceConfig: null,
              birthYear: null,
              childcareNeeded: false,
              checklist: existingMatch.checklist || [],
              sourceTag,
              sourceUrl: '',
              notes: cleanNotes,
              letterId: '',
              referenceNumber: '',
              updatedAt: now,
            },
          });
        } else {
          createdEventIds.push(targetId);
          ops.push({
            kind: 'set',
            refPath,
            data: {
              householdId: household.id,
              title: cleanTitle,
              category: 'work',
              startDate: item.date,
              endDate: item.date,
              allDay: Boolean(item.allDay),
              startTime: cleanStart,
              endTime: cleanEnd,
              memberIds: [params.profileId],
              location: '',
              clinician: '',
              recurrence: 'none',
              recurrenceConfig: null,
              birthYear: null,
              childcareNeeded: false,
              checklist: [],
              sourceTag,
              sourceUrl: '',
              notes: cleanNotes,
              letterId: '',
              referenceNumber: '',
              createdBy: user.uid,
              createdAt: now,
              updatedAt: now,
            },
          });
        }
      }

      for (const rem of toRemove) {
        if (!PATTERNS.ID.test(rem.event.id)) continue;
        overwrittenEvents.push({ ...rem.event });
        ops.push({
          kind: 'delete',
          refPath: `${householdRoot}/${household.id}/events/${rem.event.id}`,
        });
      }

      const existingRotaCfg = workRotas.find((w) => w.id === params.profileId);
      const rotaPath = `${householdRoot}/${household.id}/workRotas/${params.profileId}`;
      const importedIso = new Date().toISOString().slice(0, 40);
      if (existingRotaCfg) {
        ops.push({
          kind: 'update',
          refPath: rotaPath,
          data: {
            defaultShifts: cleanDefaults,
            lastUpdatedStamp: cleanStamp || existingRotaCfg.lastUpdatedStamp,
            lastImportedAt: importedIso,
            updatedBy: user.uid,
            updatedAt: now,
          },
        });
      } else {
        ops.push({
          kind: 'set',
          refPath: rotaPath,
          data: {
            householdId: household.id,
            profileId: params.profileId,
            defaultShifts: cleanDefaults,
            lastUpdatedStamp: cleanStamp,
            lastImportedAt: importedIso,
            updatedBy: user.uid,
            createdAt: now,
            updatedAt: now,
          },
        });
      }

      const CHUNK_SIZE = 300;
      try {
        for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
          const chunk = ops.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const op of chunk) {
            const ref = doc(db, op.refPath);
            if (op.kind === 'set') batch.set(ref, op.data);
            else if (op.kind === 'update') batch.update(ref, op.data);
            else batch.delete(ref);
          }
          await batch.commit();
        }
        const memberName = profiles.find((p) => p.id === params.profileId)?.name || 'work';
        if (createdEventIds.length > 0 || overwrittenEvents.length > 0) {
          setLastWorkRotaUndoSnapshot({
            batchId,
            profileId: params.profileId,
            profileName: memberName,
            importedAt: importedIso,
            createdEventIds,
            overwrittenEvents,
            previousRotaConfig: existingRotaCfg ? { ...existingRotaCfg } : null,
          });
        }
        const parts: string[] = [];
        if (selectedItems.length > 0) {
          parts.push(`synced ${selectedItems.length} ${selectedItems.length === 1 ? 'day' : 'days'}`);
        }
        if (toRemove.length > 0) {
          parts.push(`removed ${toRemove.length}`);
        }
        showToast(
          parts.length > 0
            ? `${memberName}’s rota: ${parts.join(', ')}`
            : `Updated ${memberName}’s rota settings`,
          'success'
        );
        return { applied: selectedItems.length, removed: toRemove.length };
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `${householdRoot}/${household.id}/events`);
        throw error;
      }
    },
    [user, household, householdRoot, events, workRotas, profiles, showToast]
  );

  const undoLastWorkRotaImport = useCallback(async (): Promise<{
    deleted: number;
    restored: number;
  }> => {
    if (!user || !household || !lastWorkRotaUndoSnapshot) {
      return { deleted: 0, restored: 0 };
    }
    const snap = lastWorkRotaUndoSnapshot;
    const ops: Array<
      | { kind: 'set'; refPath: string; data: Record<string, unknown> }
      | { kind: 'update'; refPath: string; data: Record<string, unknown> }
      | { kind: 'delete'; refPath: string }
    > = [];
    const now = serverTimestamp();

    for (const id of snap.createdEventIds) {
      if (!PATTERNS.ID.test(id)) continue;
      ops.push({ kind: 'delete', refPath: `${householdRoot}/${household.id}/events/${id}` });
    }

    const inMemoryIds = new Set(eventsRef.current.map((e) => e.id));
    const missingIds = snap.overwrittenEvents
      .map((prev) => prev.id)
      .filter((id) => PATTERNS.ID.test(id) && !inMemoryIds.has(id));
    const existenceMap = new Map<string, boolean>();
    if (missingIds.length > 0) {
      const checks = await Promise.all(
        missingIds.map(async (id) => {
          const existingSnap = await getDoc(
            doc(db, `${householdRoot}/${household.id}/events/${id}`)
          ).catch(() => null);
          return [id, Boolean(existingSnap?.exists())] as const;
        })
      );
      for (const [id, exists] of checks) {
        existenceMap.set(id, exists);
      }
    }

    for (const prev of snap.overwrittenEvents) {
      if (!PATTERNS.ID.test(prev.id)) continue;
      const refPath = `${householdRoot}/${household.id}/events/${prev.id}`;
      const docExists = inMemoryIds.has(prev.id) || existenceMap.get(prev.id) === true;
      const mutableFields = {
        title: prev.title.slice(0, LIMITS.EVENT_TITLE_MAX),
        category: prev.category,
        startDate: prev.startDate,
        endDate: prev.endDate,
        allDay: Boolean(prev.allDay),
        startTime: prev.startTime || '',
        endTime: prev.endTime || '',
        memberIds: sanitizeMemberIds(prev.memberIds),
        location: (prev.location || '').slice(0, LIMITS.EVENT_LOCATION_MAX),
        clinician: (prev.clinician || '').slice(0, LIMITS.EVENT_CLINICIAN_MAX),
        recurrence: prev.recurrence || 'none',
        recurrenceConfig: prev.recurrenceConfig ?? null,
        birthYear: sanitizeBirthYear(prev.birthYear),
        childcareNeeded: Boolean(prev.childcareNeeded),
        checklist: sanitizeChecklist(prev.checklist || []),
        sourceTag: (prev.sourceTag || '').slice(0, LIMITS.EVENT_SOURCE_TAG_MAX),
        sourceUrl: sanitizeUrl(prev.sourceUrl),
        notes: (prev.notes || '').slice(0, LIMITS.EVENT_NOTES_MAX),
        letterId: prev.letterId || '',
        referenceNumber: (prev.referenceNumber || '').slice(0, LIMITS.EVENT_REFERENCE_MAX),
        updatedAt: now,
      };
      if (docExists) {
        ops.push({
          kind: 'update',
          refPath,
          data: mutableFields,
        });
      } else {
        ops.push({
          kind: 'set',
          refPath,
          data: {
            householdId: household.id,
            ...mutableFields,
            createdBy: user.uid,
            createdAt: now,
          },
        });
      }
    }

    if (snap.previousRotaConfig && PATTERNS.ID.test(snap.profileId)) {
      ops.push({
        kind: 'update',
        refPath: `${householdRoot}/${household.id}/workRotas/${snap.profileId}`,
        data: {
          defaultShifts: sanitizeWorkShiftDefaults(snap.previousRotaConfig.defaultShifts),
          lastUpdatedStamp: (snap.previousRotaConfig.lastUpdatedStamp || '').slice(
            0,
            LIMITS.WORK_ROTA_STAMP_MAX
          ),
          lastImportedAt: snap.previousRotaConfig.lastImportedAt || '',
          updatedBy: user.uid,
          updatedAt: now,
        },
      });
    }

    if (ops.length === 0) {
      setLastWorkRotaUndoSnapshot(null);
      return { deleted: 0, restored: 0 };
    }

    const CHUNK_SIZE = 300;
    try {
      for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        const chunk = ops.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const op of chunk) {
          const ref = doc(db, op.refPath);
          if (op.kind === 'set') batch.set(ref, op.data);
          else if (op.kind === 'update') batch.update(ref, op.data);
          else batch.delete(ref);
        }
        await batch.commit();
      }
      setLastWorkRotaUndoSnapshot(null);
      const deleted = snap.createdEventIds.length;
      const restored = snap.overwrittenEvents.length;
      showToast(
        `Undid ${snap.profileName}’s last import (${deleted} removed, ${restored} restored)`,
        'success'
      );
      return { deleted, restored };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `${householdRoot}/${household.id}/events`);
      throw error;
    }
  }, [user, household, householdRoot, lastWorkRotaUndoSnapshot, showToast]);

  const deleteLastWorkRotaImportBatch = useCallback(async (): Promise<number> => {
    if (!household) return 0;
    const batches = collectWorkImportBatches(events);
    const latest = batches[0];
    if (!latest || latest.eventIds.length === 0) return 0;

    const CHUNK_SIZE = 300;
    try {
      for (let i = 0; i < latest.eventIds.length; i += CHUNK_SIZE) {
        const chunk = latest.eventIds.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const id of chunk) {
          if (!PATTERNS.ID.test(id)) continue;
          batch.delete(doc(db, `${householdRoot}/${household.id}/events/${id}`));
        }
        await batch.commit();
      }
      if (lastWorkRotaUndoSnapshot?.batchId === latest.batchId) {
        setLastWorkRotaUndoSnapshot(null);
      }
      showToast(
        `Deleted last import (${latest.eventIds.length} ${latest.eventIds.length === 1 ? 'shift' : 'shifts'})`
      );
      return latest.eventIds.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `${householdRoot}/${household.id}/events`);
      throw error;
    }
  }, [household, householdRoot, events, lastWorkRotaUndoSnapshot, showToast]);

  const bulkDeleteWorkEvents = useCallback(
    async (eventIds: string[]): Promise<number> => {
      if (!household || eventIds.length === 0) return 0;
      const targetIds = new Set(eventIds.filter((id) => PATTERNS.ID.test(id)));
      const matches = events.filter((ev) => ev.category === 'work' && targetIds.has(ev.id));
      if (matches.length === 0) return 0;

      const CHUNK_SIZE = 300;
      try {
        for (let i = 0; i < matches.length; i += CHUNK_SIZE) {
          const chunk = matches.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const ev of chunk) {
            batch.delete(doc(db, `${householdRoot}/${household.id}/events/${ev.id}`));
          }
          await batch.commit();
        }
        showToast(
          `Deleted ${matches.length} ${matches.length === 1 ? 'work shift' : 'work shifts'}`
        );
        return matches.length;
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `${householdRoot}/${household.id}/events`);
        throw error;
      }
    },
    [household, householdRoot, events, showToast]
  );

  const bulkReassignWorkEvents = useCallback(
    async (
      eventIds: string[],
      targetProfileId: string,
      overwriteConflicts = false
    ): Promise<{ moved: number; skipped: number }> => {
      if (!user || !household || !PATTERNS.ID.test(targetProfileId) || eventIds.length === 0) {
        return { moved: 0, skipped: 0 };
      }
      const targetProfile = profiles.find((p) => p.id === targetProfileId);
      if (!targetProfile) throw new Error('Selected person not found.');

      const targetIds = new Set(eventIds.filter((id) => PATTERNS.ID.test(id)));
      const matches = events.filter((ev) => ev.category === 'work' && targetIds.has(ev.id));
      if (matches.length === 0) return { moved: 0, skipped: 0 };

      const existingById = new Map(events.map((ev) => [ev.id, ev]));
      const existingTargetByDate = new Map<string, FamilyEvent>();
      for (const ev of events) {
        if (
          ev.category === 'work' &&
          (ev.memberIds.includes(targetProfileId) ||
            ev.id === buildWorkRotaEventId(targetProfileId, ev.startDate))
        ) {
          existingTargetByDate.set(ev.startDate, ev);
        }
      }

      const ops: Array<
        | { kind: 'set'; refPath: string; data: Record<string, unknown> }
        | { kind: 'update'; refPath: string; data: Record<string, unknown> }
        | { kind: 'delete'; refPath: string }
      > = [];
      const now = serverTimestamp();
      let moved = 0;
      let skipped = 0;

      for (const ev of matches) {
        const alreadySoleOwner =
          ev.memberIds.length === 1 &&
          ev.memberIds[0] === targetProfileId &&
          (!isWorkRotaEvent(ev) || ev.id === buildWorkRotaEventId(targetProfileId, ev.startDate));
        if (alreadySoleOwner) {
          skipped++;
          continue;
        }

        if (isWorkRotaEvent(ev)) {
          const newId = buildWorkRotaEventId(targetProfileId, ev.startDate);
          const conflict = existingById.get(newId) || existingTargetByDate.get(ev.startDate);
          if (conflict && conflict.id !== ev.id && !overwriteConflicts) {
            skipped++;
            continue;
          }

          const refPath = `${householdRoot}/${household.id}/events/${newId}`;
          const targetExists = existingById.has(newId);
          if (targetExists) {
            ops.push({
              kind: 'update',
              refPath,
              data: {
                title: ev.title.slice(0, LIMITS.EVENT_TITLE_MAX),
                category: 'work',
                startDate: ev.startDate,
                endDate: ev.endDate,
                allDay: Boolean(ev.allDay),
                startTime: ev.allDay ? '' : sanitizeTime(ev.startTime, false),
                endTime: ev.allDay ? '' : sanitizeTime(ev.endTime, false),
                memberIds: [targetProfileId],
                location: (ev.location || '').slice(0, LIMITS.EVENT_LOCATION_MAX),
                clinician: '',
                recurrence: 'none',
                recurrenceConfig: null,
                birthYear: null,
                childcareNeeded: false,
                checklist: sanitizeChecklist(ev.checklist || []),
                sourceTag: (ev.sourceTag || '').slice(0, LIMITS.EVENT_SOURCE_TAG_MAX),
                sourceUrl: '',
                notes: (ev.notes || '').slice(0, LIMITS.EVENT_NOTES_MAX),
                letterId: '',
                referenceNumber: '',
                updatedAt: now,
              },
            });
          } else {
            ops.push({
              kind: 'set',
              refPath,
              data: {
                householdId: household.id,
                title: ev.title.slice(0, LIMITS.EVENT_TITLE_MAX),
                category: 'work',
                startDate: ev.startDate,
                endDate: ev.endDate,
                allDay: Boolean(ev.allDay),
                startTime: ev.allDay ? '' : sanitizeTime(ev.startTime, false),
                endTime: ev.allDay ? '' : sanitizeTime(ev.endTime, false),
                memberIds: [targetProfileId],
                location: (ev.location || '').slice(0, LIMITS.EVENT_LOCATION_MAX),
                clinician: '',
                recurrence: 'none',
                recurrenceConfig: null,
                birthYear: null,
                childcareNeeded: false,
                checklist: sanitizeChecklist(ev.checklist || []),
                sourceTag: (ev.sourceTag || '').slice(0, LIMITS.EVENT_SOURCE_TAG_MAX),
                sourceUrl: '',
                notes: (ev.notes || '').slice(0, LIMITS.EVENT_NOTES_MAX),
                letterId: '',
                referenceNumber: '',
                createdBy: user.uid,
                createdAt: now,
                updatedAt: now,
              },
            });
          }

          if (ev.id !== newId) {
            ops.push({
              kind: 'delete',
              refPath: `${householdRoot}/${household.id}/events/${ev.id}`,
            });
          }
          moved++;
        } else {
          ops.push({
            kind: 'update',
            refPath: `${householdRoot}/${household.id}/events/${ev.id}`,
            data: {
              memberIds: [targetProfileId],
              updatedAt: now,
            },
          });
          moved++;
        }
      }

      if (ops.length === 0) {
        if (skipped > 0) {
          showToast(
            `No shifts moved (${skipped} ${skipped === 1 ? 'date already exists' : 'dates already exist'} for ${targetProfile.name})`,
            'error'
          );
        }
        return { moved: 0, skipped };
      }

      const CHUNK_SIZE = 300;
      try {
        for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
          const chunk = ops.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const op of chunk) {
            const ref = doc(db, op.refPath);
            if (op.kind === 'set') batch.set(ref, op.data);
            else if (op.kind === 'update') batch.update(ref, op.data);
            else batch.delete(ref);
          }
          await batch.commit();
        }
        const suffix = skipped > 0 ? ` (${skipped} skipped)` : '';
        showToast(
          `Reassigned ${moved} ${moved === 1 ? 'shift' : 'shifts'} to ${targetProfile.name}${suffix}`,
          'success'
        );
        return { moved, skipped };
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `${householdRoot}/${household.id}/events`);
        throw error;
      }
    },
    [user, household, householdRoot, profiles, events, showToast]
  );

  const clearWorkRotaForProfile = useCallback(
    async (profileId: string, memberName?: string): Promise<number> => {
      if (!household || !PATTERNS.ID.test(profileId)) return 0;
      const rotaEvents = events.filter(
        (ev) => isWorkRotaEvent(ev) && ev.memberIds.includes(profileId)
      );
      const hasConfig = workRotas.some((w) => w.id === profileId);
      const ops: string[] = rotaEvents.map(
        (ev) => `${householdRoot}/${household.id}/events/${ev.id}`
      );
      if (hasConfig) {
        ops.push(`${householdRoot}/${household.id}/workRotas/${profileId}`);
      }
      if (ops.length === 0) return 0;

      const CHUNK_SIZE = 300;
      try {
        for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
          const chunk = ops.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const path of chunk) {
            batch.delete(doc(db, path));
          }
          await batch.commit();
        }
        showToast(
          memberName
            ? `Cleared ${memberName}’s imported rota (${rotaEvents.length} ${rotaEvents.length === 1 ? 'entry' : 'entries'})`
            : `Cleared ${rotaEvents.length} rota ${rotaEvents.length === 1 ? 'entry' : 'entries'}`
        );
        return rotaEvents.length;
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `${householdRoot}/${household.id}/events`);
        throw error;
      }
    },
    [household, householdRoot, events, workRotas, showToast]
  );

  const addReminder = useCallback(
    async (input: ReminderDraftInput) => {
      if (!user || !household) return;
      const title = input.title.trim().slice(0, LIMITS.REMINDER_TITLE_MAX);
      if (!title) throw new Error('Enter a reminder title.');
      const rawDueDate = input.dueDate.trim();
      if (rawDueDate && !PATTERNS.DATE.test(rawDueDate)) throw new Error('Enter a valid date.');
      const todayISO = getTodayISO();
      const recRule = coerceRecurrenceRule(input.recurrence);
      const dueDate = !rawDueDate && recRule !== 'none' ? todayISO : rawDueDate;
      const rec = sanitizeRecurrenceForFirestore(recRule, input.recurrenceConfig, dueDate || todayISO);
      const rid = makeSafeId('rem');
      const path = `${householdRoot}/${household.id}/reminders/${rid}`;
      const now = serverTimestamp();
      try {
        const res = await commitFirestoreWrite(
          setDoc(doc(db, path), {
            householdId: household.id,
            title,
            topic: input.topic,
            dueDate,
            pinned: Boolean(input.pinned),
            completed: Boolean(input.completed),
            memberIds: sanitizeMemberIds(input.memberIds),
            notes: input.notes.trim().slice(0, LIMITS.REMINDER_NOTES_MAX),
            recurrence: rec.recurrence,
            recurrenceConfig: rec.recurrenceConfig,
            recurrenceCompleted: 0,
            createdBy: user.uid,
            createdAt: now,
            updatedAt: now,
          }),
          { label: `Add reminder "${title}"` }
        );
        showToast(
          res.queuedOffline ? OFFLINE_SAVED_TOAST : input.toastMessage || 'Reminder saved',
          res.queuedOffline ? 'default' : 'success'
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [user, household, householdRoot, showToast]
  );

  const updateReminder = useCallback(
    async (reminderId: string, input: ReminderDraftInput) => {
      if (!household) return;
      const title = input.title.trim().slice(0, LIMITS.REMINDER_TITLE_MAX);
      if (!title) throw new Error('Enter a reminder title.');
      const rawDueDate = input.dueDate.trim();
      if (rawDueDate && !PATTERNS.DATE.test(rawDueDate)) throw new Error('Enter a valid date.');
      const todayISO = getTodayISO();
      const recRule = coerceRecurrenceRule(input.recurrence);
      const dueDate = !rawDueDate && recRule !== 'none' ? todayISO : rawDueDate;
      const rec = sanitizeRecurrenceForFirestore(recRule, input.recurrenceConfig, dueDate || todayISO);
      const existing = reminders.find((r) => r.id === reminderId);
      const nextCompletedCount =
        rec.recurrence === 'none'
          ? 0
          : typeof input.recurrenceCompleted === 'number' && Number.isFinite(input.recurrenceCompleted)
            ? Math.max(0, Math.min(LIMITS.RECURRENCE_COMPLETED_MAX, Math.trunc(input.recurrenceCompleted)))
            : existing?.recurrenceCompleted ?? 0;
      const path = `${householdRoot}/${household.id}/reminders/${reminderId}`;
      try {
        const res = await commitFirestoreWrite(
          updateDoc(doc(db, path), {
            title,
            topic: input.topic,
            dueDate,
            pinned: Boolean(input.pinned),
            completed: Boolean(input.completed),
            memberIds: sanitizeMemberIds(input.memberIds),
            notes: input.notes.trim().slice(0, LIMITS.REMINDER_NOTES_MAX),
            recurrence: rec.recurrence,
            recurrenceConfig: rec.recurrenceConfig,
            recurrenceCompleted: nextCompletedCount,
            updatedAt: serverTimestamp(),
          }),
          { label: `Update reminder "${title}"` }
        );
        showToast(
          res.queuedOffline ? OFFLINE_SAVED_TOAST : input.toastMessage || 'Reminder updated',
          res.queuedOffline ? 'default' : 'success'
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [household, householdRoot, reminders, showToast]
  );

  const toggleReminderComplete = useCallback(
    async (reminder: ReminderNote) => {
      if (!household) return;
      const path = `${householdRoot}/${household.id}/reminders/${reminder.id}`;
      try {
        const isRecurring = Boolean(reminder.recurrence && reminder.recurrence !== 'none');
        if (!reminder.completed && isRecurring) {
          const allChildIds = profiles.filter((p) => p.role === 'child').map((p) => p.id);
          const step = computeNextReminderStepSchoolAware(
            reminder,
            getTodayISO(),
            events,
            publicBankHolidays,
            allChildIds
          );
          if (!step.finished) {
            const res = await commitFirestoreWrite(
              updateDoc(doc(db, path), {
                dueDate: step.nextDueDate,
                completed: false,
                recurrenceCompleted: step.nextCompletedCount,
                updatedAt: serverTimestamp(),
              }),
              { label: `Complete "${reminder.title}"` }
            );
            showToast(res.queuedOffline ? OFFLINE_SAVED_TOAST : step.message, res.queuedOffline ? 'default' : 'success');
            return;
          }
          const res = await commitFirestoreWrite(
            updateDoc(doc(db, path), {
              completed: true,
              recurrenceCompleted: step.nextCompletedCount,
              updatedAt: serverTimestamp(),
            }),
            { label: `Complete "${reminder.title}"` }
          );
          showToast(res.queuedOffline ? OFFLINE_SAVED_TOAST : step.message, res.queuedOffline ? 'default' : 'success');
          return;
        }

        await commitFirestoreWrite(
          updateDoc(doc(db, path), {
            completed: !reminder.completed,
            updatedAt: serverTimestamp(),
          }),
          {
            label: `Toggle "${reminder.title}"`,
            onQueuedOffline: () => {
              if (shouldShowOfflineSaveToast()) showToast(OFFLINE_SAVED_TOAST, 'default');
            },
          }
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [household, householdRoot, profiles, events, publicBankHolidays, showToast]
  );

  const toggleReminderPin = useCallback(
    async (reminder: ReminderNote) => {
      if (!household) return;
      const path = `${householdRoot}/${household.id}/reminders/${reminder.id}`;
      try {
        await commitFirestoreWrite(
          updateDoc(doc(db, path), {
            pinned: !reminder.pinned,
            updatedAt: serverTimestamp(),
          }),
          {
            label: `Pin "${reminder.title}"`,
            onQueuedOffline: () => {
              if (shouldShowOfflineSaveToast()) showToast(OFFLINE_SAVED_TOAST, 'default');
            },
          }
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [household, householdRoot, showToast]
  );

  const deleteReminder = useCallback(
    async (reminderId: string) => {
      if (!household) return;
      const path = `${householdRoot}/${household.id}/reminders/${reminderId}`;
      try {
        const res = await commitFirestoreWrite(deleteDoc(doc(db, path)), {
          label: 'Delete reminder',
        });
        showToast(res.queuedOffline ? OFFLINE_SAVED_TOAST : 'Reminder deleted');
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [household, householdRoot, showToast]
  );

  const mapLetterDoc = useCallback((id: string, data: Record<string, unknown>, hhId: string): AppointmentLetter => {
    const rawUrl = typeof data.imageDataUrl === 'string' ? data.imageDataUrl : '';
    const eventId = typeof data.eventId === 'string' ? data.eventId : '';
    const appointmentDate = typeof data.appointmentDate === 'string' ? data.appointmentDate : '';
    const letterDate = typeof data.letterDate === 'string' ? data.letterDate : '';
    const fallbackCategory: LetterCategory =
      eventId || appointmentDate ? 'appointment' : 'other';
    return {
      id,
      householdId: String(data.householdId || hhId),
      eventId,
      title: String(data.title || 'Hospital Letter'),
      fileName: String(data.fileName || 'letter.jpg'),
      mimeType: 'image/jpeg',
      pageCount: typeof data.pageCount === 'number' && data.pageCount >= 1 ? Math.trunc(data.pageCount) : 1,
      imageDataUrl: isSafeJpegDataUrl(rawUrl) ? rawUrl : '',
      patientName: typeof data.patientName === 'string' ? data.patientName : '',
      hospital: typeof data.hospital === 'string' ? data.hospital : '',
      department: typeof data.department === 'string' ? data.department : '',
      appointmentDate,
      letterDate,
      letterCategory: normalizeLetterCategory(data.letterCategory, fallbackCategory),
      referenceNumber: typeof data.referenceNumber === 'string' ? data.referenceNumber : '',
      contactPhone: typeof data.contactPhone === 'string' ? data.contactPhone : '',
      extractedSummary: typeof data.extractedSummary === 'string' ? data.extractedSummary : '',
      searchableText: typeof data.searchableText === 'string' ? data.searchableText : '',
      createdBy: String(data.createdBy || ''),
    };
  }, []);

  const mapLetterPageDoc = useCallback(
    (id: string, data: Record<string, unknown>, hhId: string): AppointmentLetterPage | null => {
      const rawUrl = typeof data.imageDataUrl === 'string' ? data.imageDataUrl : '';
      const letterId = typeof data.letterId === 'string' ? data.letterId : '';
      if (!isSafeJpegDataUrl(rawUrl) || !letterId) return null;
      const pageNum =
        typeof data.pageNumber === 'number' && data.pageNumber >= 2
          ? Math.min(LIMITS.LETTER_STORED_PAGES_MAX, Math.trunc(data.pageNumber))
          : 2;
      return {
        id,
        householdId: String(data.householdId || hhId),
        letterId,
        pageNumber: pageNum,
        mimeType: 'image/jpeg',
        imageDataUrl: rawUrl,
        createdBy: String(data.createdBy || ''),
      };
    },
    []
  );

  const sanitizeExtraLetterPages = (rawUrls: string[] | undefined, maxCount: number): string[] => {
    if (!Array.isArray(rawUrls) || maxCount <= 0) return [];
    const clean: string[] = [];
    for (const url of rawUrls) {
      if (typeof url === 'string' && isSafeJpegDataUrl(url)) {
        clean.push(url);
        if (clean.length >= maxCount) break;
      }
    }
    return clean;
  };

  const buildSanitizedLetterPayload = (
    input: LetterDraftInput,
    hhId: string,
    eventId: string,
    uid: string
  ) => {
    if (!isSafeJpegDataUrl(input.imageDataUrl)) {
      throw new Error('Scanned copy must be a compressed JPEG under 450 KB.');
    }
    const validExtraPages = sanitizeExtraLetterPages(
      input.extraPages,
      LIMITS.LETTER_STORED_PAGES_MAX - 1
    );
    const cleanTitle = input.title.trim().slice(0, LIMITS.LETTER_TITLE_MAX) || 'Hospital Letter';
    const cleanFile = input.fileName.trim().slice(0, LIMITS.LETTER_FILENAME_MAX) || 'hospital-letter.jpg';
    const cleanApptDate = PATTERNS.DATE.test(input.appointmentDate.trim()) ? input.appointmentDate.trim() : '';
    const cleanLetterDate =
      typeof input.letterDate === 'string' && PATTERNS.DATE.test(input.letterDate.trim())
        ? input.letterDate.trim()
        : '';
    const fallbackCategory: LetterCategory =
      eventId || cleanApptDate ? 'appointment' : 'other';
    const cleanCategory = normalizeLetterCategory(input.letterCategory, fallbackCategory);
    const pageCount = Math.max(
      1 + validExtraPages.length,
      Math.min(LIMITS.LETTER_PAGE_COUNT_MAX, Math.trunc(input.pageCount || 1))
    );
    const searchableText =
      typeof input.searchableText === 'string'
        ? input.searchableText.trim().slice(0, LIMITS.LETTER_SEARCH_TEXT_MAX)
        : '';
    return {
      letterCore: {
        householdId: hhId,
        eventId: eventId && PATTERNS.ID.test(eventId) ? eventId.slice(0, 128) : '',
        title: cleanTitle,
        fileName: cleanFile,
        mimeType: 'image/jpeg' as const,
        pageCount,
        imageDataUrl: input.imageDataUrl,
        patientName: input.patientName.trim().slice(0, LIMITS.LETTER_PATIENT_MAX),
        hospital: input.hospital.trim().slice(0, LIMITS.LETTER_HOSPITAL_MAX),
        department: input.department.trim().slice(0, LIMITS.LETTER_DEPARTMENT_MAX),
        appointmentDate: cleanApptDate,
        letterDate: cleanLetterDate,
        letterCategory: cleanCategory,
        referenceNumber: input.referenceNumber.trim().slice(0, LIMITS.LETTER_REFERENCE_MAX),
        contactPhone: input.contactPhone.trim().slice(0, LIMITS.LETTER_PHONE_MAX),
        extractedSummary: input.extractedSummary.trim().slice(0, LIMITS.LETTER_SUMMARY_MAX),
        searchableText,
        createdBy: uid,
      },
      validExtraPages,
    };
  };

  const persistLetterOfflineStats = useCallback(
    (hhId: string, list: AppointmentLetter[]) => {
      let fullCount = 0;
      for (const l of list) {
        if ((l.pageCount || 1) <= 1) {
          fullCount += 1;
        } else if (letterPagesCacheRef.current.has(l.id)) {
          fullCount += 1;
        }
      }
      const next: OfflineLetterStats = {
        totalLetters: list.length,
        metadataCachedCount: list.length,
        fullPagesCachedCount: fullCount,
        updatedAt: Date.now(),
      };
      setOfflineLetterStats(next);
      saveOfflineLetterStats(hhId, next);
    },
    []
  );

  const LETTERS_PAGE_SIZE = 20;

  const loadMoreEvents = useCallback(() => {
    setEventsLimit((curr) => curr + 250);
  }, []);

  const loadLetters = useCallback(
    async (force = false) => {
      if (!household) return;
      if (lettersLoaded && !force) return;
      setLettersLoading(true);
      const path = `${householdRoot}/${household.id}/letters`;
      const q = query(
        collection(db, path),
        orderBy('createdAt', 'desc'),
        limit(LETTERS_PAGE_SIZE)
      );
      try {
        const snap = isClientCurrentlyOffline()
          ? await getDocsFromCache(q).catch(() => getDocs(q))
          : await getDocs(q).catch(() => getDocsFromCache(q));
        const list = sortLettersByDate(
          snap.docs.map((d) => mapLetterDoc(d.id, d.data() as Record<string, unknown>, household.id))
        );
        letterCacheRef.current.clear();
        for (const l of list) {
          letterCacheRef.current.set(l.id, l);
        }
        lastLetterDocRef.current = snap.docs[snap.docs.length - 1] ?? null;
        setLettersHasMore(snap.docs.length >= LETTERS_PAGE_SIZE);
        setLetters(list);
        setLettersLoaded(true);
        persistLetterOfflineStats(household.id, list);
      } catch (error) {
        if (isClientCurrentlyOffline()) {
          setLettersLoaded(true);
          return;
        }
        handleFirestoreError(error, OperationType.LIST, path);
      } finally {
        setLettersLoading(false);
      }
    },
    [household, householdRoot, lettersLoaded, mapLetterDoc, persistLetterOfflineStats]
  );

  const loadMoreLetters = useCallback(async () => {
    if (!household || !lettersHasMore || lettersLoadingMore || !lastLetterDocRef.current) return;
    setLettersLoadingMore(true);
    const path = `${householdRoot}/${household.id}/letters`;
    const q = query(
      collection(db, path),
      orderBy('createdAt', 'desc'),
      startAfter(lastLetterDocRef.current),
      limit(LETTERS_PAGE_SIZE)
    );
    try {
      const snap = isClientCurrentlyOffline()
        ? await getDocsFromCache(q).catch(() => getDocs(q))
        : await getDocs(q).catch(() => getDocsFromCache(q));
      if (snap.docs.length > 0) {
        lastLetterDocRef.current = snap.docs[snap.docs.length - 1];
      }
      setLettersHasMore(snap.docs.length >= LETTERS_PAGE_SIZE);
      const nextBatch = snap.docs.map((d) =>
        mapLetterDoc(d.id, d.data() as Record<string, unknown>, household.id)
      );
      for (const l of nextBatch) {
        letterCacheRef.current.set(l.id, l);
      }
      setLetters((prev) => {
        const merged = new Map<string, AppointmentLetter>();
        for (const l of prev) merged.set(l.id, l);
        for (const l of nextBatch) merged.set(l.id, l);
        const sorted = sortLettersByDate(Array.from(merged.values()));
        persistLetterOfflineStats(household.id, sorted);
        return sorted;
      });
    } catch (error) {
      if (!isClientCurrentlyOffline()) {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    } finally {
      setLettersLoadingMore(false);
    }
  }, [household, householdRoot, lettersHasMore, lettersLoadingMore, mapLetterDoc, persistLetterOfflineStats]);

  const getLetterById = useCallback(
    async (letterId: string): Promise<AppointmentLetter | null> => {
      if (!household || !letterId || !PATTERNS.ID.test(letterId)) return null;
      const cached = letterCacheRef.current.get(letterId);
      if (cached && cached.householdId === household.id) return cached;
      const path = `${householdRoot}/${household.id}/letters/${letterId}`;
      const ref = doc(db, path);
      try {
        const snap = isClientCurrentlyOffline()
          ? await getDocFromCache(ref).catch(() => getDoc(ref))
          : await getDoc(ref).catch(() => getDocFromCache(ref));
        if (!snap.exists()) return null;
        const mapped = mapLetterDoc(snap.id, snap.data() as Record<string, unknown>, household.id);
        letterCacheRef.current.set(mapped.id, mapped);
        return mapped;
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, path);
      }
    },
    [household, householdRoot, mapLetterDoc]
  );

  const getLetterPages = useCallback(
    async (letterId: string, force = false): Promise<AppointmentLetterPage[]> => {
      if (!household || !letterId || !PATTERNS.ID.test(letterId)) return [];
      if (!force) {
        const cached = letterPagesCacheRef.current.get(letterId);
        if (cached && cached.every((p) => p.householdId === household.id)) {
          return cached;
        }
      }
      const path = `${householdRoot}/${household.id}/letterPages`;
      const q = query(
        collection(db, path),
        where('householdId', '==', household.id),
        where('letterId', '==', letterId),
        limit(LIMITS.LETTER_STORED_PAGES_MAX)
      );
      try {
        const snap = isClientCurrentlyOffline()
          ? await getDocsFromCache(q).catch(() => getDocs(q))
          : await getDocs(q).catch(() => getDocsFromCache(q));
        const mapped = snap.docs
          .map((d) => mapLetterPageDoc(d.id, d.data() as Record<string, unknown>, household.id))
          .filter((p): p is AppointmentLetterPage => p !== null)
          .sort((a, b) => a.pageNumber - b.pageNumber);
        letterPagesCacheRef.current.set(letterId, mapped);
        if (letters.length > 0) {
          persistLetterOfflineStats(household.id, letters);
        }
        return mapped;
      } catch (error) {
        if (isClientCurrentlyOffline()) return [];
        handleFirestoreError(error, OperationType.LIST, path);
        return [];
      }
    },
    [household, householdRoot, mapLetterPageDoc, letters, persistLetterOfflineStats]
  );

  const downloadAllLettersForOffline: FamilyContextValue['downloadAllLettersForOffline'] = useCallback(
    async (opts) => {
      if (!household) {
        return { total: 0, completed: 0, pagesCached: 0, cancelled: false, failed: 0 };
      }
      if (isClientCurrentlyOffline()) {
        throw new Error('Connect to the internet first to download letters for offline viewing.');
      }

      const path = `${householdRoot}/${household.id}/letters`;
      let list: AppointmentLetter[];
      if (lettersLoaded && !lettersHasMore) {
        list = [...letters];
      } else {
        const merged = new Map<string, AppointmentLetter>();
        if (lettersLoaded) {
          for (const l of letters) merged.set(l.id, l);
        }
        let cursor: QueryDocumentSnapshot<DocumentData> | null = lettersLoaded
          ? lastLetterDocRef.current
          : null;
        let more = true;
        while (more && merged.size < 120) {
          if (opts?.signal?.aborted) break;
          const q = cursor
            ? query(collection(db, path), orderBy('createdAt', 'desc'), startAfter(cursor), limit(LETTERS_PAGE_SIZE))
            : query(collection(db, path), orderBy('createdAt', 'desc'), limit(LETTERS_PAGE_SIZE));
          const snap = await getDocs(q);
          for (const d of snap.docs) {
            const mapped = mapLetterDoc(d.id, d.data() as Record<string, unknown>, household.id);
            merged.set(mapped.id, mapped);
            letterCacheRef.current.set(mapped.id, mapped);
          }
          cursor = snap.docs[snap.docs.length - 1] ?? cursor;
          more = snap.docs.length >= LETTERS_PAGE_SIZE;
        }
        lastLetterDocRef.current = cursor;
        setLettersHasMore(more);
        list = sortLettersByDate(Array.from(merged.values()));
        setLetters(list);
        setLettersLoaded(true);
      }

      let pagesCached = 0;
      let completed = 0;
      let failed = 0;
      let cancelled = false;
      const total = list.length;

      opts?.onProgress?.({ completed: 0, total, pagesCached: 0 });

      for (const letter of list) {
        if (opts?.signal?.aborted) {
          cancelled = true;
          break;
        }
        if ((letter.pageCount || 1) > 1 && !letterPagesCacheRef.current.has(letter.id)) {
          try {
            const pages = await getLetterPages(letter.id, true);
            pagesCached += pages.length;
          } catch (err) {
            const msg = err instanceof Error ? err.message.toLowerCase() : '';
            if (msg.includes('quota')) {
              persistLetterOfflineStats(household.id, list);
              throw new Error('Device storage is full — clear old cache or free space before downloading more letters.');
            }
            failed += 1;
          }
        }
        completed += 1;
        opts?.onProgress?.({ completed, total, pagesCached });
      }

      persistLetterOfflineStats(household.id, list);
      return { total, completed, pagesCached, cancelled, failed };
    },
    [household, householdRoot, letters, lettersLoaded, lettersHasMore, mapLetterDoc, getLetterPages, persistLetterOfflineStats]
  );

  const queueExtraLetterPages = useCallback(
    (
      batch: ReturnType<typeof writeBatch>,
      hhId: string,
      letterId: string,
      extraDataUrls: string[],
      startingPageNumber: number,
      uid: string,
      now: ReturnType<typeof serverTimestamp>
    ): AppointmentLetterPage[] => {
      const created: AppointmentLetterPage[] = [];
      for (let i = 0; i < extraDataUrls.length; i++) {
        const pageNumber = startingPageNumber + i;
        const pid = makeSafeId('lpg');
        const pageRecord: AppointmentLetterPage = {
          id: pid,
          householdId: hhId,
          letterId,
          pageNumber,
          mimeType: 'image/jpeg',
          imageDataUrl: extraDataUrls[i],
          createdBy: uid,
        };
        batch.set(doc(db, householdRoot, hhId, 'letterPages', pid), {
          ...pageRecord,
          createdAt: now,
          updatedAt: now,
        });
        created.push(pageRecord);
      }
      return created;
    },
    [householdRoot]
  );

  const saveEventWithLetter = useCallback(
    async (eventInput: EventDraftInput, letterInput: LetterDraftInput) => {
      if (!user || !household) throw new Error('Sign in required.');
      const title = eventInput.title.trim().slice(0, LIMITS.EVENT_TITLE_MAX);
      if (!title) throw new Error('Enter an appointment title.');
      const startDate = eventInput.startDate.trim();
      const endDate = eventInput.endDate.trim() >= startDate ? eventInput.endDate.trim() : startDate;
      if (!PATTERNS.DATE.test(startDate) || !PATTERNS.DATE.test(endDate)) {
        throw new Error('Enter a valid appointment date.');
      }

      const eid = makeSafeId('evt');
      const lid = makeSafeId('ltr');
      const now = serverTimestamp();

      const { letterCore, validExtraPages } = buildSanitizedLetterPayload(
        {
          ...letterInput,
          title: letterInput.title || title,
          appointmentDate: letterInput.appointmentDate || startDate,
          letterCategory: letterInput.letterCategory || 'appointment',
        },
        household.id,
        eid,
        user.uid
      );

      const batch = writeBatch(db);
      batch.set(doc(db, householdRoot, household.id, 'events', eid), {
        householdId: household.id,
        title,
        category: eventInput.category,
        startDate,
        endDate,
        allDay: Boolean(eventInput.allDay),
        startTime: sanitizeTime(eventInput.startTime, eventInput.allDay),
        endTime: sanitizeTime(eventInput.endTime, eventInput.allDay),
        memberIds: sanitizeMemberIds(eventInput.memberIds),
        location: eventInput.location.trim().slice(0, LIMITS.EVENT_LOCATION_MAX),
        clinician: eventInput.clinician.trim().slice(0, LIMITS.EVENT_CLINICIAN_MAX),
        recurrence: eventInput.category === 'birthday' ? 'yearly' : eventInput.recurrence,
        recurrenceConfig:
          eventInput.category === 'birthday'
            ? null
            : sanitizeRecurrenceForFirestore(eventInput.recurrence, eventInput.recurrenceConfig),
        birthYear: sanitizeBirthYear(eventInput.birthYear),
        childcareNeeded: Boolean(eventInput.childcareNeeded),
        checklist: sanitizeChecklist(eventInput.checklist),
        sourceTag: 'letter-scan',
        sourceUrl: '',
        notes: eventInput.notes.trim().slice(0, LIMITS.EVENT_NOTES_MAX),
        letterId: lid,
        referenceNumber: (eventInput.referenceNumber || letterCore.referenceNumber)
          .trim()
          .slice(0, LIMITS.EVENT_REFERENCE_MAX),
        createdBy: user.uid,
        createdAt: now,
        updatedAt: now,
      });

      batch.set(doc(db, householdRoot, household.id, 'letters', lid), {
        ...letterCore,
        createdAt: now,
        updatedAt: now,
      });

      const savedExtraPages = queueExtraLetterPages(
        batch,
        household.id,
        lid,
        validExtraPages,
        2,
        user.uid,
        now
      );

      try {
        const res = await commitFirestoreWrite(batch.commit(), {
          label: `Save "${title}" & letter`,
        });
        const savedLetter: AppointmentLetter = { id: lid, ...letterCore };
        letterCacheRef.current.set(lid, savedLetter);
        letterPagesCacheRef.current.set(lid, savedExtraPages);
        setLetters((prev) => {
          const next = sortLettersByDate([savedLetter, ...prev.filter((x) => x.id !== lid)]);
          persistLetterOfflineStats(household.id, next);
          return next;
        });
        showToast(
          res.queuedOffline ? OFFLINE_SAVED_TOAST : `Saved "${title}" with scanned letter`,
          res.queuedOffline ? 'default' : 'success'
        );
        return { eventId: eid, letterId: lid };
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `${householdRoot}/${household.id}/letters/${lid}`);
      }
    },
    [user, household, householdRoot, queueExtraLetterPages, persistLetterOfflineStats, showToast]
  );

  const attachLetterToEvent = useCallback(
    async (eventId: string, letterInput: LetterDraftInput) => {
      if (!user || !household) throw new Error('Sign in required.');
      if (!PATTERNS.ID.test(eventId)) throw new Error('Invalid event ID.');
      const lid = makeSafeId('ltr');
      const now = serverTimestamp();
      const { letterCore, validExtraPages } = buildSanitizedLetterPayload(
        letterInput,
        household.id,
        eventId,
        user.uid
      );

      const batch = writeBatch(db);
      batch.set(doc(db, householdRoot, household.id, 'letters', lid), {
        ...letterCore,
        createdAt: now,
        updatedAt: now,
      });
      const savedExtraPages = queueExtraLetterPages(
        batch,
        household.id,
        lid,
        validExtraPages,
        2,
        user.uid,
        now
      );
      const eventPatch: Record<string, unknown> = {
        letterId: lid,
        updatedAt: now,
      };
      if (letterCore.referenceNumber) {
        eventPatch.referenceNumber = letterCore.referenceNumber;
      }
      batch.update(doc(db, householdRoot, household.id, 'events', eventId), eventPatch);

      try {
        const res = await commitFirestoreWrite(batch.commit(), {
          label: 'Attach letter to appointment',
        });
        const savedLetter: AppointmentLetter = { id: lid, ...letterCore };
        letterCacheRef.current.set(lid, savedLetter);
        letterPagesCacheRef.current.set(lid, savedExtraPages);
        setLetters((prev) => {
          const next = sortLettersByDate([savedLetter, ...prev.filter((x) => x.id !== lid)]);
          persistLetterOfflineStats(household.id, next);
          return next;
        });
        showToast(
          res.queuedOffline ? OFFLINE_SAVED_TOAST : 'Attached scanned letter to appointment',
          res.queuedOffline ? 'default' : 'success'
        );
        return lid;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `${householdRoot}/${household.id}/letters/${lid}`);
      }
    },
    [user, household, householdRoot, queueExtraLetterPages, persistLetterOfflineStats, showToast]
  );

  const saveLetterOnly = useCallback(
    async (letterInput: LetterDraftInput) => {
      if (!user || !household) throw new Error('Sign in required.');
      const lid = makeSafeId('ltr');
      const now = serverTimestamp();
      const { letterCore, validExtraPages } = buildSanitizedLetterPayload(
        letterInput,
        household.id,
        '',
        user.uid
      );
      const path = `${householdRoot}/${household.id}/letters/${lid}`;
      const batch = writeBatch(db);
      batch.set(doc(db, path), {
        ...letterCore,
        createdAt: now,
        updatedAt: now,
      });
      const savedExtraPages = queueExtraLetterPages(
        batch,
        household.id,
        lid,
        validExtraPages,
        2,
        user.uid,
        now
      );
      try {
        const res = await commitFirestoreWrite(batch.commit(), {
          label: `Archive "${letterCore.title}"`,
        });
        const savedLetter: AppointmentLetter = { id: lid, ...letterCore };
        letterCacheRef.current.set(lid, savedLetter);
        letterPagesCacheRef.current.set(lid, savedExtraPages);
        setLetters((prev) => {
          const next = sortLettersByDate([savedLetter, ...prev.filter((x) => x.id !== lid)]);
          persistLetterOfflineStats(household.id, next);
          return next;
        });
        showToast(
          res.queuedOffline ? OFFLINE_SAVED_TOAST : 'Saved letter copy to archive',
          res.queuedOffline ? 'default' : 'success'
        );
        return lid;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [user, household, householdRoot, queueExtraLetterPages, persistLetterOfflineStats, showToast]
  );

  const appendLetterPages = useCallback(
    async (
      letterId: string,
      newPageDataUrls: string[],
      additionalSearchableText?: string
    ): Promise<{ pages: AppointmentLetterPage[]; letter: AppointmentLetter } | null> => {
      if (!user || !household || !PATTERNS.ID.test(letterId)) {
        throw new Error('Sign in required.');
      }
      const existing =
        letters.find((l) => l.id === letterId) ||
        letterCacheRef.current.get(letterId) ||
        (await getLetterById(letterId));
      if (!existing) {
        throw new Error('Could not find saved letter.');
      }
      const existingPages = await getLetterPages(letterId, true);
      const currentStoredCount = 1 + existingPages.length;
      const remainingSlots = LIMITS.LETTER_STORED_PAGES_MAX - currentStoredCount;
      if (remainingSlots <= 0) {
        throw new Error(`Maximum ${LIMITS.LETTER_STORED_PAGES_MAX} stored pages per letter reached.`);
      }

      const validNewUrls = sanitizeExtraLetterPages(newPageDataUrls, remainingSlots);
      if (validNewUrls.length === 0) {
        throw new Error('No valid compressed JPEG pages to add.');
      }

      const now = serverTimestamp();
      const batch = writeBatch(db);
      const highestPageNum = existingPages.reduce((max, p) => Math.max(max, p.pageNumber), 1);
      const startPageNumber = Math.max(currentStoredCount, highestPageNum) + 1;
      const newlyCreated = queueExtraLetterPages(
        batch,
        household.id,
        letterId,
        validNewUrls,
        startPageNumber,
        user.uid,
        now
      );

      const allPages = [...existingPages, ...newlyCreated].sort((a, b) => a.pageNumber - b.pageNumber);
      const newPageCount = Math.max(existing.pageCount, 1 + allPages.length);
      const extraText = (additionalSearchableText || '').trim();
      const combinedSearchable = extraText
        ? [existing.searchableText || '', extraText]
            .filter(Boolean)
            .join('\n\n')
            .slice(0, LIMITS.LETTER_SEARCH_TEXT_MAX)
        : existing.searchableText || '';

      const parentPath = `${householdRoot}/${household.id}/letters/${letterId}`;
      batch.update(doc(db, parentPath), {
        pageCount: newPageCount,
        searchableText: combinedSearchable,
        updatedAt: now,
      });

      try {
        const res = await commitFirestoreWrite(batch.commit(), {
          label: `Add pages to "${existing.title}"`,
        });
        const updatedLetter: AppointmentLetter = {
          ...existing,
          pageCount: newPageCount,
          searchableText: combinedSearchable,
        };
        letterCacheRef.current.set(letterId, updatedLetter);
        letterPagesCacheRef.current.set(letterId, allPages);
        setLetters((prev) => {
          const next = sortLettersByDate(
            prev.some((x) => x.id === letterId)
              ? prev.map((x) => (x.id === letterId ? updatedLetter : x))
              : [updatedLetter, ...prev]
          );
          persistLetterOfflineStats(household.id, next);
          return next;
        });
        showToast(
          res.queuedOffline
            ? OFFLINE_SAVED_TOAST
            : `Added ${newlyCreated.length} ${newlyCreated.length === 1 ? 'page' : 'pages'} to letter`,
          res.queuedOffline ? 'default' : 'success'
        );
        return { pages: allPages, letter: updatedLetter };
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, parentPath);
        return null;
      }
    },
    [user, household, householdRoot, letters, getLetterById, getLetterPages, queueExtraLetterPages, persistLetterOfflineStats, showToast]
  );

  const removeLetterPage = useCallback(
    async (
      letterId: string,
      pageId: string
    ): Promise<{ pages: AppointmentLetterPage[]; letter: AppointmentLetter } | null> => {
      if (!user || !household || !PATTERNS.ID.test(letterId) || !PATTERNS.ID.test(pageId)) {
        return null;
      }
      const existing =
        letters.find((l) => l.id === letterId) ||
        letterCacheRef.current.get(letterId) ||
        (await getLetterById(letterId));
      if (!existing) return null;

      const existingPages = await getLetterPages(letterId, true);
      const target = existingPages.find((p) => p.id === pageId);
      if (!target) return null;

      const now = serverTimestamp();
      const batch = writeBatch(db);
      batch.delete(doc(db, householdRoot, household.id, 'letterPages', pageId));

      const remaining = existingPages
        .filter((p) => p.id !== pageId)
        .map((p, idx) => {
          const nextNum = idx + 2;
          if (p.pageNumber !== nextNum) {
            batch.update(doc(db, householdRoot, household.id, 'letterPages', p.id), {
              pageNumber: nextNum,
              updatedAt: now,
            });
          }
          return { ...p, pageNumber: nextNum };
        });

      const nextPageCount = Math.max(1, 1 + remaining.length);
      const parentPath = `${householdRoot}/${household.id}/letters/${letterId}`;
      batch.update(doc(db, parentPath), {
        pageCount: nextPageCount,
        updatedAt: now,
      });

      try {
        const res = await commitFirestoreWrite(batch.commit(), {
          label: `Remove page from "${existing.title}"`,
        });
        const updatedLetter: AppointmentLetter = {
          ...existing,
          pageCount: nextPageCount,
        };
        letterCacheRef.current.set(letterId, updatedLetter);
        letterPagesCacheRef.current.set(letterId, remaining);
        setLetters((prev) => {
          const next = sortLettersByDate(
            prev.some((x) => x.id === letterId)
              ? prev.map((x) => (x.id === letterId ? updatedLetter : x))
              : prev
          );
          persistLetterOfflineStats(household.id, next);
          return next;
        });
        showToast(res.queuedOffline ? OFFLINE_SAVED_TOAST : 'Removed page from letter');
        return { pages: remaining, letter: updatedLetter };
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, parentPath);
        return null;
      }
    },
    [user, household, householdRoot, letters, getLetterById, getLetterPages, persistLetterOfflineStats, showToast]
  );

  const updateLetter = useCallback(
    async (letterId: string, patch: LetterMetadataPatch): Promise<AppointmentLetter | null> => {
      if (!user || !household || !PATTERNS.ID.test(letterId)) return null;
      const existing =
        letters.find((l) => l.id === letterId) || letterCacheRef.current.get(letterId) || null;
      if (!existing) {
        throw new Error('Could not find saved letter to update.');
      }

      const cleanTitle = patch.title.trim().slice(0, LIMITS.LETTER_TITLE_MAX) || existing.title;
      const cleanApptDate = PATTERNS.DATE.test(patch.appointmentDate.trim())
        ? patch.appointmentDate.trim()
        : '';
      const cleanLetterDate = PATTERNS.DATE.test(patch.letterDate.trim())
        ? patch.letterDate.trim()
        : '';
      const cleanCategory = normalizeLetterCategory(
        patch.letterCategory,
        existing.letterCategory || (existing.eventId || cleanApptDate ? 'appointment' : 'other')
      );

      const updateFields = {
        title: cleanTitle,
        patientName: patch.patientName.trim().slice(0, LIMITS.LETTER_PATIENT_MAX),
        hospital: patch.hospital.trim().slice(0, LIMITS.LETTER_HOSPITAL_MAX),
        department: patch.department.trim().slice(0, LIMITS.LETTER_DEPARTMENT_MAX),
        appointmentDate: cleanApptDate,
        letterDate: cleanLetterDate,
        letterCategory: cleanCategory,
        referenceNumber: patch.referenceNumber.trim().slice(0, LIMITS.LETTER_REFERENCE_MAX),
        contactPhone: patch.contactPhone.trim().slice(0, LIMITS.LETTER_PHONE_MAX),
        extractedSummary: patch.extractedSummary.trim().slice(0, LIMITS.LETTER_SUMMARY_MAX),
        updatedAt: serverTimestamp(),
      };

      const path = `${householdRoot}/${household.id}/letters/${letterId}`;
      try {
        const res = await commitFirestoreWrite(updateDoc(doc(db, path), updateFields), {
          label: `Update "${cleanTitle}"`,
        });
        const updated: AppointmentLetter = {
          ...existing,
          title: updateFields.title,
          patientName: updateFields.patientName,
          hospital: updateFields.hospital,
          department: updateFields.department,
          appointmentDate: updateFields.appointmentDate,
          letterDate: updateFields.letterDate,
          letterCategory: updateFields.letterCategory,
          referenceNumber: updateFields.referenceNumber,
          contactPhone: updateFields.contactPhone,
          extractedSummary: updateFields.extractedSummary,
        };
        letterCacheRef.current.set(letterId, updated);
        setLetters((prev) =>
          sortLettersByDate(
            prev.some((x) => x.id === letterId)
              ? prev.map((x) => (x.id === letterId ? updated : x))
              : [updated, ...prev]
          )
        );
        showToast(
          res.queuedOffline ? OFFLINE_SAVED_TOAST : 'Letter details updated',
          res.queuedOffline ? 'default' : 'success'
        );
        return updated;
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [user, household, householdRoot, letters, showToast]
  );

  const deleteLetter = useCallback(
    async (letterId: string, linkedEventId?: string) => {
      if (!household || !PATTERNS.ID.test(letterId)) return;
      const batch = writeBatch(db);
      batch.delete(doc(db, householdRoot, household.id, 'letters', letterId));
      try {
        const pagesQuery = query(
          collection(db, `${householdRoot}/${household.id}/letterPages`),
          where('householdId', '==', household.id),
          where('letterId', '==', letterId),
          limit(LIMITS.LETTER_STORED_PAGES_MAX)
        );
        const pagesSnap = isClientCurrentlyOffline()
          ? await getDocsFromCache(pagesQuery).catch(() => getDocs(pagesQuery))
          : await getDocs(pagesQuery).catch(() => getDocsFromCache(pagesQuery));
        for (const pDoc of pagesSnap.docs) {
          batch.delete(pDoc.ref);
        }
      } catch {
        // Ignore page query failure so parent letter deletion still completes
      }
      const targetEventId =
        linkedEventId ||
        events.find((e) => e.letterId === letterId)?.id ||
        '';
      if (targetEventId && events.some((e) => e.id === targetEventId)) {
        batch.update(doc(db, householdRoot, household.id, 'events', targetEventId), {
          letterId: '',
          updatedAt: serverTimestamp(),
        });
      }
      try {
        const res = await commitFirestoreWrite(batch.commit(), {
          label: 'Delete scanned letter',
        });
        letterCacheRef.current.delete(letterId);
        letterPagesCacheRef.current.delete(letterId);
        setLetters((prev) => {
          const next = prev.filter((l) => l.id !== letterId);
          persistLetterOfflineStats(household.id, next);
          return next;
        });
        showToast(res.queuedOffline ? OFFLINE_SAVED_TOAST : 'Scanned letter deleted');
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `${householdRoot}/${household.id}/letters/${letterId}`);
      }
    },
    [household, householdRoot, events, persistLetterOfflineStats, showToast]
  );

  const buildSanitizedTimetableCore = useCallback(
    (input: TimetableDraftInput) => {
      const childId = input.childId.trim();
      if (!PATTERNS.ID.test(childId)) {
        throw new Error('Please choose which child this timetable belongs to.');
      }
      const rotation: TimetableRotation = input.rotation === 'two_week' ? 'two_week' : 'single';
      const weekStyle: TimetableWeekStyle = input.weekStyle === '12' ? '12' : 'AB';
      const anchorMonday = PATTERNS.DATE.test(input.anchorMonday.trim())
        ? getMondayOfWeekISO(input.anchorMonday.trim())
        : getMondayOfWeekISO(getTodayISO());
      const anchorWeek: TimetableWeekCode = input.anchorWeek === 'B' ? 'B' : 'A';
      return {
        childId,
        label: truncateUtf8Bytes(
          input.label.trim().replace(/\s+/g, ' '),
          LIMITS.TIMETABLE_LABEL_MAX
        ),
        schoolName: truncateUtf8Bytes(
          input.schoolName.trim().replace(/\s+/g, ' '),
          LIMITS.TIMETABLE_SCHOOL_MAX
        ),
        rotation,
        weekStyle,
        anchorMonday,
        anchorWeek,
        skipHolidayWeeks: Boolean(input.skipHolidayWeeks),
        showOnMyDay: Boolean(input.showOnMyDay),
        lessons: sanitizeTimetableLessonsList(input.lessons, rotation),
        sourceNote: truncateUtf8Bytes(
          (input.sourceNote || '').trim().replace(/\s+/g, ' '),
          LIMITS.TIMETABLE_SOURCE_NOTE_MAX
        ),
      };
    },
    []
  );

  const addTimetable = useCallback(
    async (input: TimetableDraftInput): Promise<string> => {
      if (!user || !household) {
        throw new Error('Sign in and select a household before saving a timetable.');
      }
      const tid = makeSafeId('tt');
      const core = buildSanitizedTimetableCore(input);
      const now = serverTimestamp();
      const path = `${householdRoot}/${household.id}/timetables/${tid}`;
      try {
        const res = await commitFirestoreWrite(
          setDoc(doc(db, path), {
            householdId: household.id,
            ...core,
            createdBy: user.uid,
            createdAt: now,
            updatedAt: now,
          }),
          { label: `Save timetable "${core.label || 'Timetable'}"` }
        );
        showToast(
          res.queuedOffline ? OFFLINE_SAVED_TOAST : input.toastMessage || 'Timetable saved',
          res.queuedOffline ? 'default' : 'success'
        );
        return tid;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
        throw error;
      }
    },
    [user, household, householdRoot, buildSanitizedTimetableCore, showToast]
  );

  const buildShareSnapshotFields = useCallback(
    (
      tt: Pick<
        SchoolTimetable,
        | 'childId'
        | 'label'
        | 'schoolName'
        | 'rotation'
        | 'weekStyle'
        | 'anchorMonday'
        | 'anchorWeek'
        | 'skipHolidayWeeks'
        | 'lessons'
      >,
      opts: { hideTeachers: boolean; hideSchool: boolean }
    ) => {
      const child = profiles.find((p) => p.id === tt.childId);
      const childName =
        truncateUtf8Bytes((child?.name || 'Child').trim(), LIMITS.PROFILE_NAME_MAX) || 'Child';
      const childInitials =
        truncateUtf8Bytes(
          (child?.initials || deriveInitials(childName)).trim(),
          LIMITS.PROFILE_INITIALS_MAX
        ) || 'C';
      const childColor: MemberColor = sanitizeMemberColor(child?.color, 'blue');
      const cleanedLessons = sanitizeTimetableLessonsList(tt.lessons, tt.rotation).map((l) =>
        opts.hideTeachers ? { ...l, teacher: '' } : l
      );
      const holidayMondays = tt.skipHolidayWeeks
        ? extractFullHolidayMondays(events, tt.childId, getTodayISO())
        : [];

      return {
        active: true,
        childName,
        childInitials,
        childColor,
        label: truncateUtf8Bytes(String(tt.label || '').trim(), LIMITS.TIMETABLE_LABEL_MAX),
        schoolName: opts.hideSchool
          ? ''
          : truncateUtf8Bytes(String(tt.schoolName || '').trim(), LIMITS.TIMETABLE_SCHOOL_MAX),
        hideTeachers: Boolean(opts.hideTeachers),
        hideSchool: Boolean(opts.hideSchool),
        rotation: tt.rotation,
        weekStyle: tt.weekStyle,
        anchorMonday: PATTERNS.DATE.test(tt.anchorMonday)
          ? getMondayOfWeekISO(tt.anchorMonday)
          : getMondayOfWeekISO(getTodayISO()),
        anchorWeek: tt.anchorWeek === 'B' ? ('B' as const) : ('A' as const),
        skipHolidayWeeks: Boolean(tt.skipHolidayWeeks),
        holidayMondays,
        lessons: cleanedLessons,
      };
    },
    [profiles, events]
  );

  const updateTimetable = useCallback(
    async (timetableId: string, input: TimetableDraftInput): Promise<void> => {
      if (!household || !PATTERNS.ID.test(timetableId)) return;
      const core = buildSanitizedTimetableCore(input);
      const path = `${householdRoot}/${household.id}/timetables/${timetableId}`;
      const existing = timetables.find((t) => t.id === timetableId);
      try {
        const now = serverTimestamp();
        const hasActiveShare = Boolean(
          existing?.shareToken && PATTERNS.SHARE_TOKEN.test(existing.shareToken)
        );
        let res: { queuedOffline: boolean };
        if (hasActiveShare && existing?.shareToken) {
          const shareFields = buildShareSnapshotFields(core, {
            hideTeachers: Boolean(existing.shareHideTeachers),
            hideSchool: Boolean(existing.shareHideSchool),
          });
          const batch = writeBatch(db);
          batch.update(doc(db, path), { ...core, updatedAt: now });
          batch.update(doc(db, `timetableShares/${existing.shareToken}`), {
            ...shareFields,
            updatedAt: now,
          });
          try {
            res = await commitFirestoreWrite(batch.commit(), {
              label: `Update timetable "${core.label || 'Timetable'}"`,
            });
          } catch {
            // Fall back to timetable-only update if the share doc was deleted externally
            res = await commitFirestoreWrite(
              updateDoc(doc(db, path), { ...core, updatedAt: serverTimestamp() }),
              { label: `Update timetable "${core.label || 'Timetable'}"` }
            );
          }
        } else {
          res = await commitFirestoreWrite(
            updateDoc(doc(db, path), { ...core, updatedAt: now }),
            { label: `Update timetable "${core.label || 'Timetable'}"` }
          );
        }
        showToast(
          res.queuedOffline ? OFFLINE_SAVED_TOAST : input.toastMessage || 'Timetable updated',
          res.queuedOffline ? 'default' : 'success'
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
        throw error;
      }
    },
    [household, householdRoot, timetables, buildSanitizedTimetableCore, buildShareSnapshotFields, showToast]
  );

  const calibrateTimetable = useCallback(
    async (
      timetableId: string,
      patch: {
        anchorMonday: string;
        anchorWeek: TimetableWeekCode;
        skipHolidayWeeks: boolean;
        showOnMyDay: boolean;
      },
      toastMessage?: string
    ): Promise<void> => {
      if (!household || !PATTERNS.ID.test(timetableId)) return;
      const anchorMonday = PATTERNS.DATE.test(patch.anchorMonday.trim())
        ? getMondayOfWeekISO(patch.anchorMonday.trim())
        : getMondayOfWeekISO(getTodayISO());
      const anchorWeek: TimetableWeekCode = patch.anchorWeek === 'B' ? 'B' : 'A';
      const skipHolidayWeeks = Boolean(patch.skipHolidayWeeks);
      const path = `${householdRoot}/${household.id}/timetables/${timetableId}`;
      const existing = timetables.find((t) => t.id === timetableId);
      try {
        const now = serverTimestamp();
        const ttPatch = {
          anchorMonday,
          anchorWeek,
          skipHolidayWeeks,
          showOnMyDay: Boolean(patch.showOnMyDay),
          updatedAt: now,
        };
        let res: { queuedOffline: boolean };
        if (existing?.shareToken && PATTERNS.SHARE_TOKEN.test(existing.shareToken)) {
          const holidayMondays = skipHolidayWeeks
            ? extractFullHolidayMondays(events, existing.childId, getTodayISO())
            : [];
          const batch = writeBatch(db);
          batch.update(doc(db, path), ttPatch);
          batch.update(doc(db, `timetableShares/${existing.shareToken}`), {
            anchorMonday,
            anchorWeek,
            skipHolidayWeeks,
            holidayMondays,
            updatedAt: now,
          });
          try {
            res = await commitFirestoreWrite(batch.commit(), {
              label: 'Update timetable schedule',
            });
          } catch {
            res = await commitFirestoreWrite(
              updateDoc(doc(db, path), { ...ttPatch, updatedAt: serverTimestamp() }),
              { label: 'Update timetable schedule' }
            );
          }
        } else {
          res = await commitFirestoreWrite(
            updateDoc(doc(db, path), ttPatch),
            { label: 'Update timetable schedule' }
          );
        }
        if (res.queuedOffline) {
          showToast(OFFLINE_SAVED_TOAST);
        } else if (toastMessage) {
          showToast(toastMessage, 'success');
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
        throw error;
      }
    },
    [household, householdRoot, timetables, events, showToast]
  );

  const deleteTimetable = useCallback(
    async (timetableId: string, childName?: string): Promise<void> => {
      if (!household || !PATTERNS.ID.test(timetableId)) return;
      const path = `${householdRoot}/${household.id}/timetables/${timetableId}`;
      const existing = timetables.find((t) => t.id === timetableId);
      try {
        const batch = writeBatch(db);
        batch.delete(doc(db, path));
        if (existing?.shareToken && PATTERNS.SHARE_TOKEN.test(existing.shareToken)) {
          const shareRef = doc(db, `timetableShares/${existing.shareToken}`);
          const shareSnap = isClientCurrentlyOffline()
            ? await getDocFromCache(shareRef).catch(() => null)
            : await getDoc(shareRef).catch(() => getDocFromCache(shareRef).catch(() => null));
          if (shareSnap?.exists()) {
            batch.delete(shareRef);
          }
        }
        const res = await commitFirestoreWrite(batch.commit(), {
          label: childName ? `Remove ${childName}'s timetable` : 'Remove timetable',
        });
        showToast(
          res.queuedOffline
            ? OFFLINE_SAVED_TOAST
            : childName
              ? `Removed ${childName}'s timetable`
              : 'Timetable removed'
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    },
    [household, householdRoot, timetables, showToast]
  );

  const enableTimetableShare = useCallback(
    async (
      timetableId: string,
      opts?: { hideTeachers?: boolean; hideSchool?: boolean }
    ): Promise<string> => {
      if (!user || !household || !PATTERNS.ID.test(timetableId)) {
        throw new Error('Sign in before sharing a timetable.');
      }
      if (isClientCurrentlyOffline()) {
        throw new Error('Internet connection is required to create or update a timetable share link.');
      }
      const existing = timetables.find((t) => t.id === timetableId);
      if (!existing) throw new Error('Timetable not found.');
      if (existing.shareToken && PATTERNS.SHARE_TOKEN.test(existing.shareToken)) {
        return existing.shareToken;
      }

      const token = generateShareToken(32);
      const hideTeachers = opts?.hideTeachers ?? Boolean(existing.shareHideTeachers);
      const hideSchool = opts?.hideSchool ?? Boolean(existing.shareHideSchool);
      const now = serverTimestamp();
      const ttRef = doc(db, `${householdRoot}/${household.id}/timetables/${timetableId}`);
      const shareRef = doc(db, `timetableShares/${token}`);
      const snapshotFields = buildShareSnapshotFields(existing, { hideTeachers, hideSchool });

      try {
        const batch = writeBatch(db);
        batch.set(shareRef, {
          token,
          householdId: household.id,
          timetableId,
          ...snapshotFields,
          createdBy: user.uid,
          createdAt: now,
          updatedAt: now,
        });
        batch.update(ttRef, {
          shareToken: token,
          shareHideTeachers: hideTeachers,
          shareHideSchool: hideSchool,
          updatedAt: now,
        });
        await batch.commit();
        showToast(`Share link ready for ${snapshotFields.childName}.`, 'success');
        return token;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `timetableShares/${token}`);
        throw error;
      }
    },
    [user, household, householdRoot, timetables, buildShareSnapshotFields, showToast]
  );

  const rotateTimetableShare = useCallback(
    async (timetableId: string): Promise<string> => {
      if (!user || !household || !PATTERNS.ID.test(timetableId)) {
        throw new Error('Sign in before updating a share link.');
      }
      const existing = timetables.find((t) => t.id === timetableId);
      if (!existing) throw new Error('Timetable not found.');

      const oldToken =
        existing.shareToken && PATTERNS.SHARE_TOKEN.test(existing.shareToken)
          ? existing.shareToken
          : '';
      const newToken = generateShareToken(32);
      const hideTeachers = Boolean(existing.shareHideTeachers);
      const hideSchool = Boolean(existing.shareHideSchool);
      const now = serverTimestamp();
      const ttRef = doc(db, `${householdRoot}/${household.id}/timetables/${timetableId}`);
      const newShareRef = doc(db, `timetableShares/${newToken}`);
      const snapshotFields = buildShareSnapshotFields(existing, { hideTeachers, hideSchool });

      try {
        let oldShareExists = false;
        const oldShareRef = oldToken ? doc(db, `timetableShares/${oldToken}`) : null;
        if (oldShareRef) {
          const oldSnap = await getDoc(oldShareRef).catch(() => null);
          oldShareExists = Boolean(oldSnap?.exists());
        }

        const batch = writeBatch(db);
        batch.set(newShareRef, {
          token: newToken,
          householdId: household.id,
          timetableId,
          ...snapshotFields,
          createdBy: user.uid,
          createdAt: now,
          updatedAt: now,
        });
        batch.update(ttRef, {
          shareToken: newToken,
          shareHideTeachers: hideTeachers,
          shareHideSchool: hideSchool,
          updatedAt: now,
        });
        if (oldShareRef && oldShareExists) {
          batch.delete(oldShareRef);
        }
        await batch.commit();
        showToast('Created a new link. The old link no longer works.', 'success');
        return newToken;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `timetableShares/${newToken}`);
        throw error;
      }
    },
    [user, household, householdRoot, timetables, buildShareSnapshotFields, showToast]
  );

  const updateTimetableShareOptions = useCallback(
    async (
      timetableId: string,
      opts: { hideTeachers: boolean; hideSchool: boolean }
    ): Promise<void> => {
      if (!household || !PATTERNS.ID.test(timetableId)) return;
      const existing = timetables.find((t) => t.id === timetableId);
      if (!existing) return;
      const token =
        existing.shareToken && PATTERNS.SHARE_TOKEN.test(existing.shareToken)
          ? existing.shareToken
          : '';
      const now = serverTimestamp();
      const ttRef = doc(db, `${householdRoot}/${household.id}/timetables/${timetableId}`);
      try {
        const shareRef = token ? doc(db, `timetableShares/${token}`) : null;
        let shareExists = false;
        if (shareRef) {
          const shareSnap = await getDoc(shareRef).catch(() => null);
          shareExists = Boolean(shareSnap?.exists());
        }

        const batch = writeBatch(db);
        batch.update(ttRef, {
          shareToken: token,
          shareHideTeachers: Boolean(opts.hideTeachers),
          shareHideSchool: Boolean(opts.hideSchool),
          updatedAt: now,
        });
        if (shareRef && shareExists) {
          const snapshotFields = buildShareSnapshotFields(existing, opts);
          batch.update(shareRef, {
            ...snapshotFields,
            updatedAt: now,
          });
        }
        await batch.commit();
        showToast('Updated share privacy settings.', 'success');
      } catch (error) {
        handleFirestoreError(
          error,
          OperationType.UPDATE,
          token ? `timetableShares/${token}` : `${householdRoot}/${household.id}/timetables/${timetableId}`
        );
        throw error;
      }
    },
    [household, householdRoot, timetables, buildShareSnapshotFields, showToast]
  );

  const revokeTimetableShare = useCallback(
    async (timetableId: string, childName?: string): Promise<void> => {
      if (!household || !PATTERNS.ID.test(timetableId)) return;
      const existing = timetables.find((t) => t.id === timetableId);
      if (!existing) return;
      const oldToken =
        existing.shareToken && PATTERNS.SHARE_TOKEN.test(existing.shareToken)
          ? existing.shareToken
          : '';
      const ttPath = `${householdRoot}/${household.id}/timetables/${timetableId}`;
      try {
        const shareRef = oldToken ? doc(db, `timetableShares/${oldToken}`) : null;
        let shareExists = false;
        if (shareRef) {
          const shareSnap = await getDoc(shareRef).catch(() => null);
          shareExists = Boolean(shareSnap?.exists());
        }

        const batch = writeBatch(db);
        batch.update(doc(db, ttPath), {
          shareToken: '',
          shareHideTeachers: Boolean(existing.shareHideTeachers),
          shareHideSchool: Boolean(existing.shareHideSchool),
          updatedAt: serverTimestamp(),
        });
        if (shareRef && shareExists) {
          batch.delete(shareRef);
        }
        await batch.commit();
        showToast(
          childName ? `Stopped sharing ${childName}'s link.` : 'Share link turned off.'
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, ttPath);
        throw error;
      }
    },
    [household, householdRoot, timetables, showToast]
  );

  const sendIngredientsToFamilyList = useCallback(
    async (input: SendIngredientsToListInput): Promise<number> => {
      if (!user || !household) return 0;

      const cleanedItems = input.items
        .map((item) => item.replace(/\s+/g, ' ').trim().slice(0, LIMITS.FAMILY_LIST_ITEM_MAX))
        .filter(Boolean)
        .slice(0, 50);

      if (cleanedItems.length === 0) return 0;

      const cleanChildId = PATTERNS.ID.test(input.childId) ? input.childId : '';
      const cleanChildName =
        (input.childName || '').trim().slice(0, LIMITS.PROFILE_NAME_MAX) || 'Child';
      const cleanHex = resolveMemberColorHex(input.memberColour);
      const cleanRecipeTitle =
        (input.lessonTitle || '').trim().slice(0, LIMITS.FAMILY_LIST_RECIPE_TITLE_MAX) ||
        'Food lesson';
      const cleanNote = (input.lessonSubject ? `School · ${input.lessonSubject}` : 'School').slice(0, LIMITS.FAMILY_LIST_NOTE_MAX);

      let targetRoot: HouseholdCollectionRoot = householdRoot;
      if (targetRoot !== 'families') {
        const famDoc = await getDoc(doc(db, 'families', household.id)).catch(() => null);
        if (famDoc?.exists()) targetRoot = 'families';
      }
      const listColPath = `${targetRoot}/${household.id}/familyLists`;
      try {
        const batch = writeBatch(db);
        const now = serverTimestamp();

        for (const item of cleanedItems) {
          const itemId = makeSafeId('ing');
          const ref = doc(db, `${listColPath}/${itemId}`);
          batch.set(ref, {
            itemId,
            listId: 'family',
            ownerUid: household.ownerId || user.uid,
            name: item,
            amount: '',
            quantityCount: 1,
            addedByUid: cleanChildId || user.uid,
            addedByName: cleanChildName,
            addedByColor: cleanHex,
            note: cleanNote,
            recipeTitle: cleanRecipeTitle,
            checked: false,
            checkedByName: '',
            priceQuotes: [],
            createdAt: now,
            updatedAt: now,
          });
        }

        await batch.commit();
        return cleanedItems.length;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, listColPath);
        throw error;
      }
    },
    [user, household, householdRoot]
  );

  const isOwner = Boolean(user && household && household.ownerId === user.uid);

  const value = useMemo<FamilyContextValue>(
    () => ({
      user,
      authReady,
      householdLoading,
      dataLoading,
      household,
      accessMembers,
      profiles,
      events,
      reminders,
      timetables,
      workRotas,
      lastWorkRotaUndoSnapshot,
      publicBankHolidays,
      binSettings,
      binSchedule,
      binSyncing,
      binLookupResult,
      letters,
      lettersLoading,
      lettersLoadingMore,
      lettersLoaded,
      lettersHasMore,
      eventsHasMore,
      isOwner,
      theme,
      toggleTheme,
      showToast,
      signInWithGoogle,
      signOut,
      googleCalendarConnected,
      getGoogleAccessToken,
      connectGoogleCalendar,
      clearGoogleCalendarSession,
      createHousehold,
      lookupInvite,
      joinHousehold,
      leaveHousehold,
      removeAccessMember,
      linkAccessMemberProfile,
      rotateInviteCode,
      updateHouseholdSettings,
      updateBinSettings,
      syncBinCollections,
      addProfile,
      updateProfile,
      deleteProfile,
      addEvent,
      updateEvent,
      toggleEventChecklistItem,
      deleteEvent,
      batchImportHolidays,
      saveWorkRotaDefaults,
      batchApplyWorkRota,
      undoLastWorkRotaImport,
      deleteLastWorkRotaImportBatch,
      bulkDeleteWorkEvents,
      bulkReassignWorkEvents,
      clearWorkRotaForProfile,
      addReminder,
      updateReminder,
      toggleReminderComplete,
      toggleReminderPin,
      deleteReminder,
      loadLetters,
      loadMoreLetters,
      loadMoreEvents,
      offlineLetterStats,
      downloadAllLettersForOffline,
      getLetterById,
      getLetterPages,
      appendLetterPages,
      removeLetterPage,
      saveEventWithLetter,
      attachLetterToEvent,
      saveLetterOnly,
      updateLetter,
      deleteLetter,
      addTimetable,
      updateTimetable,
      calibrateTimetable,
      deleteTimetable,
      enableTimetableShare,
      rotateTimetableShare,
      updateTimetableShareOptions,
      revokeTimetableShare,
      sendIngredientsToFamilyList,
    }),
    [
      user,
      authReady,
      householdLoading,
      dataLoading,
      household,
      accessMembers,
      profiles,
      events,
      reminders,
      timetables,
      workRotas,
      lastWorkRotaUndoSnapshot,
      publicBankHolidays,
      binSettings,
      binSchedule,
      binSyncing,
      binLookupResult,
      letters,
      lettersLoading,
      lettersLoadingMore,
      lettersLoaded,
      lettersHasMore,
      eventsHasMore,
      isOwner,
      theme,
      toggleTheme,
      showToast,
      signInWithGoogle,
      signOut,
      googleCalendarConnected,
      connectGoogleCalendar,
      clearGoogleCalendarSession,
      createHousehold,
      lookupInvite,
      joinHousehold,
      leaveHousehold,
      removeAccessMember,
      linkAccessMemberProfile,
      rotateInviteCode,
      updateHouseholdSettings,
      updateBinSettings,
      syncBinCollections,
      addProfile,
      updateProfile,
      deleteProfile,
      addEvent,
      updateEvent,
      toggleEventChecklistItem,
      deleteEvent,
      batchImportHolidays,
      saveWorkRotaDefaults,
      batchApplyWorkRota,
      undoLastWorkRotaImport,
      deleteLastWorkRotaImportBatch,
      bulkDeleteWorkEvents,
      bulkReassignWorkEvents,
      clearWorkRotaForProfile,
      addReminder,
      updateReminder,
      toggleReminderComplete,
      toggleReminderPin,
      deleteReminder,
      loadLetters,
      loadMoreLetters,
      loadMoreEvents,
      offlineLetterStats,
      downloadAllLettersForOffline,
      getLetterById,
      getLetterPages,
      appendLetterPages,
      removeLetterPage,
      saveEventWithLetter,
      attachLetterToEvent,
      saveLetterOnly,
      updateLetter,
      deleteLetter,
      addTimetable,
      updateTimetable,
      calibrateTimetable,
      deleteTimetable,
      enableTimetableShare,
      rotateTimetableShare,
      updateTimetableShareOptions,
      revokeTimetableShare,
      sendIngredientsToFamilyList,
    ]
  );

  const toastValue = useMemo<ToastContextValue>(
    () => ({ toasts, dismissToast }),
    [toasts, dismissToast]
  );

  if (fatalError) {
    throw fatalError;
  }

  return (
    <FamilyContext.Provider value={value}>
      <ToastContext.Provider value={toastValue}>{children}</ToastContext.Provider>
    </FamilyContext.Provider>
  );
}

export function useFamily(): FamilyContextValue {
  const ctx = useContext(FamilyContext);
  if (!ctx) throw new Error('useFamily must be used inside FamilyProvider');
  return ctx;
}

export function useToasts(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToasts must be used inside FamilyProvider');
  return ctx;
}
