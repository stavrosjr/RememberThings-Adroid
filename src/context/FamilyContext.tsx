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
  Timestamp,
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
  formatFirestoreUserError,
  getGoogleAccessToken,
  googleCalendarProvider,
  googleProvider,
  handleFirestoreError,
  isClientCurrentlyOffline,
  isFirestoreQuotaError,
  OperationType,
  setGoogleAccessToken,
  testConnection,
} from '../lib/firebase';
import {
  clearHouseholdSnapshot,
  enqueuePendingMutation,
  hydrateFirestorePayload,
  readHouseholdSnapshot,
  readPendingMutations,
  removePendingMutation,
  SERVER_TIMESTAMP_SENTINEL,
  stripLetterImages,
  writeHouseholdSnapshot,
  type HouseholdSnapshot,
  type PendingMutation,
  type PendingWriteOp,
} from '../lib/localCacheStore';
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
  markSyncCompleted,
  OFFLINE_SAVED_TOAST,
  QUOTA_SAVED_TOAST,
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
  type TodoCard,
  type TodoCardDraftInput,
  type TodoList,
  type TodoListDraftInput,
  type WorkRotaConfig,
  type WorkRotaImportUndoSnapshot,
  type WorkShiftDefaults,
} from '../types';
import {
  DEFAULT_TODO_LIST_ID,
  TODO_LIST_ID_PREFIX,
  TODO_LIST_NAME_MAX,
  isTodoReminderDoc,
  makeTodoCardId,
  makeTodoListId,
  parseTodoCards,
  parseTodoLists,
  sanitizeTodoCheckItems,
  serializeTodoCardMeta,
  serializeTodoListMeta,
} from '../utils/todoUtils';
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
import { isBirthdayCategory, resolveMemberColorHex, sanitizeMemberColor } from '../data/categories';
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
import {
  UK_OCCASION_EVENT_ID_PREFIX,
  UK_OCCASION_SOURCE_TAG_PREFIX,
  buildUKOccasionEventId,
  encodeUKOccasionSourceTag,
  getUKOccasionsForYear,
  isUKOccasionEvent,
} from '../utils/ukOccasions';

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
  isPrivate?: boolean;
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
  todoLists: TodoList[];
  todoCards: TodoCard[];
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
  quotaExceeded: boolean;
  usingCachedData: boolean;
  pendingMutationCount: number;
  syncingRetry: boolean;
  lastSnapshotAt: number | null;
  retryCloudSync: () => Promise<void>;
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
  saveTodoList: (input: TodoListDraftInput) => Promise<TodoList | null>;
  deleteTodoList: (listId: string) => Promise<void>;
  saveTodoCard: (input: TodoCardDraftInput) => Promise<TodoCard | null>;
  toggleTodoCardPin: (card: TodoCard) => Promise<void>;
  deleteTodoCard: (cardId: string) => Promise<void>;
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
  const ukOccasionsSyncAttemptedRef = useRef<string>('');
  const eventsRef = useRef<FamilyEvent[]>([]);
  const remindersRef = useRef<ReminderNote[]>([]);
  const [letters, setLetters] = useState<AppointmentLetter[]>([]);
  const [lettersLoading, setLettersLoading] = useState(false);
  const [lettersLoadingMore, setLettersLoadingMore] = useState(false);
  const [lettersLoaded, setLettersLoaded] = useState(false);
  const [lettersHasMore, setLettersHasMore] = useState(false);
  const [eventsLimit, setEventsLimit] = useState(250);
  const [eventsHasMore, setEventsHasMore] = useState(false);
  const [offlineLetterStats, setOfflineLetterStats] = useState<OfflineLetterStats | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [usingCachedData, setUsingCachedData] = useState(false);
  const [pendingMutations, setPendingMutations] = useState<PendingMutation[]>([]);
  const [syncingRetry, setSyncingRetry] = useState(false);
  const [syncGeneration, setSyncGeneration] = useState(0);
  const [lastSnapshotAt, setLastSnapshotAt] = useState<number | null>(null);
  const quotaExceededRef = useRef(false);
  const pendingMutationsRef = useRef<PendingMutation[]>([]);
  const lettersSyncedAtRef = useRef<number | null>(null);
  const deltaCheckedSessionRef = useRef<string>('');
  const lastQuotaRetryAttemptAtRef = useRef<number>(0);
  const householdRef = useRef<Household | null>(null);
  const accessMembersRef = useRef<HouseholdAccessMember[]>([]);
  const profilesRef = useRef<FamilyProfile[]>([]);
  const timetablesRef = useRef<SchoolTimetable[]>([]);
  const workRotasRef = useRef<WorkRotaConfig[]>([]);
  const binScheduleRef = useRef<BinScheduleCacheDoc | null>(null);
  const lettersRef = useRef<AppointmentLetter[]>([]);
  const publicBankHolidaysRef = useRef<PublicBankHoliday[]>([]);
  const householdIdRef = useRef<string>('');
  const householdRootRef = useRef<HouseholdCollectionRoot>('families');
  const recentEventDocsRef = useRef<FamilyEvent[]>([]);
  const recurringEventDocsRef = useRef<FamilyEvent[]>([]);
  const listenersReadyRef = useRef({
    hh: false,
    profiles: false,
    events: false,
    reminders: false,
  });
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

  useEffect(() => {
    householdRef.current = household;
  }, [household]);

  useEffect(() => {
    accessMembersRef.current = accessMembers;
  }, [accessMembers]);

  useEffect(() => {
    profilesRef.current = profiles;
  }, [profiles]);

  useEffect(() => {
    timetablesRef.current = timetables;
  }, [timetables]);

  useEffect(() => {
    workRotasRef.current = workRotas;
  }, [workRotas]);

  useEffect(() => {
    binScheduleRef.current = binSchedule;
  }, [binSchedule]);

  useEffect(() => {
    lettersRef.current = letters;
  }, [letters]);

  useEffect(() => {
    publicBankHolidaysRef.current = publicBankHolidays;
  }, [publicBankHolidays]);

  useEffect(() => {
    householdIdRef.current = householdId;
  }, [householdId]);

  useEffect(() => {
    householdRootRef.current = householdRoot;
  }, [householdRoot]);

  useEffect(() => {
    pendingMutationsRef.current = pendingMutations;
  }, [pendingMutations]);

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

  const showToastRef = useRef(showToast);
  useEffect(() => {
    showToastRef.current = showToast;
  }, [showToast]);

  const enterQuotaCachedMode = useCallback((silent = false) => {
    const alreadyQuota = quotaExceededRef.current;
    quotaExceededRef.current = true;
    setQuotaExceeded(true);
    setUsingCachedData(true);
    if (!silent && !alreadyQuota) {
      const nowMs = Date.now();
      if (nowMs - lastSyncErrorToastAtRef.current > 15_000) {
        lastSyncErrorToastAtRef.current = nowMs;
        showToastRef.current(
          'Daily cloud sync limit reached — showing cached data on this device.',
          'default'
        );
      }
    }
  }, []);

  const persistSnapshotNow = useCallback((overrides?: Partial<HouseholdSnapshot>) => {
    const hhId = overrides?.householdId ?? householdIdRef.current;
    if (!hhId) return;
    const savedAt = Date.now();
    const snap: HouseholdSnapshot = {
      householdId: hhId,
      householdRoot: overrides?.householdRoot ?? householdRootRef.current,
      household: overrides?.household !== undefined ? overrides.household : householdRef.current,
      accessMembers: overrides?.accessMembers ?? accessMembersRef.current,
      profiles: overrides?.profiles ?? profilesRef.current,
      events: overrides?.events ?? eventsRef.current,
      reminders: overrides?.reminders ?? remindersRef.current,
      timetables: overrides?.timetables ?? timetablesRef.current,
      workRotas: overrides?.workRotas ?? workRotasRef.current,
      binSchedule: overrides?.binSchedule !== undefined ? overrides.binSchedule : binScheduleRef.current,
      letterMetadata: stripLetterImages(overrides?.letterMetadata ?? lettersRef.current),
      lettersSyncedAt:
        overrides?.lettersSyncedAt !== undefined
          ? overrides.lettersSyncedAt
          : lettersSyncedAtRef.current,
      savedAt,
    };
    setLastSnapshotAt(savedAt);
    void writeHouseholdSnapshot(snap);
  }, []);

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
        quotaExceededRef.current = false;
        setQuotaExceeded(false);
        setUsingCachedData(false);
        setPendingMutations([]);
        pendingMutationsRef.current = [];
        setLastSnapshotAt(null);
        lettersSyncedAtRef.current = null;
        deltaCheckedSessionRef.current = '';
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

  const scheduledReminders = useMemo(
    () => reminders.filter((r) => !isTodoReminderDoc(r)),
    [reminders]
  );
  const todoLists = useMemo(() => parseTodoLists(reminders), [reminders]);
  const todoCards = useMemo(() => parseTodoCards(reminders), [reminders]);

  // Schedule rolling notifications whenever household data changes (native Android & Web/PWA)
  useEffect(() => {
    if (!hasHousehold || dataLoading) return;
    const prefs = getNotificationPrefs();
    if (!prefs.enabled) return;
    const timerId = window.setTimeout(() => {
      void reconcileLocalNotifications({
        events,
        reminders: scheduledReminders,
        letters,
        timetables,
        profiles,
        publicBankHolidays,
        prefs,
      });
    }, 450);
    return () => window.clearTimeout(timerId);
  }, [hasHousehold, dataLoading, events, scheduledReminders, letters, timetables, profiles, publicBankHolidays]);

  // Surface delayed sync errors for writes originally queued while offline
  useEffect(() => {
    setOfflineWriteErrorHandler((label, message) => {
      showToast(`${label}: ${message}`, 'error');
    });
    return () => setOfflineWriteErrorHandler(null);
  }, [showToast]);

  // Reconcile Firestore connection, cached bank holidays, and local notifications when returning online (web + native)
  useEffect(() => {
    const runReconnectSync = () => {
      if (quotaExceededRef.current) {
        const elapsed = Date.now() - lastQuotaRetryAttemptAtRef.current;
        if (elapsed < 30 * 60_000) {
          return;
        }
        lastQuotaRetryAttemptAtRef.current = Date.now();
      }
      void reconcileOnReconnect().then((status) => {
        if (status === 'quota') {
          enterQuotaCachedMode(true);
        } else if (status === 'ok' && quotaExceededRef.current) {
          quotaExceededRef.current = false;
          setQuotaExceeded(false);
          setUsingCachedData(false);
          setSyncGeneration((g) => g + 1);
        }
      });
      if (hasHousehold) {
        void fetchRegionalBankHolidays(bankHolidayRegion).then((list) => {
          if (list.length > 0) setPublicBankHolidays(list);
        });
        const prefs = getNotificationPrefs();
        if (prefs.enabled) {
          void reconcileLocalNotifications({
            events: eventsRef.current,
            reminders: remindersRef.current.filter((r) => !isTodoReminderDoc(r)),
            letters: lettersRef.current,
            timetables: timetablesRef.current,
            profiles: profilesRef.current,
            publicBankHolidays: publicBankHolidaysRef.current,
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
  }, [hasHousehold, bankHolidayRegion, enterQuotaCachedMode]);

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
      if (isClientCurrentlyOffline() || quotaExceededRef.current) {
        try {
          return await getDocFromCache(ref);
        } catch {
          return await getDoc(ref);
        }
      }
      try {
        return await getDocFromServer(ref);
      } catch (err) {
        if (isFirestoreQuotaError(err)) {
          enterQuotaCachedMode();
        }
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

      if (isClientCurrentlyOffline() || quotaExceededRef.current) {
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
            onQuotaExceeded: () => {
              enterQuotaCachedMode();
            },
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
        // Cache-first bootstrap: when we already have a saved household pointer, open straight into
        // that household instead of forcing 4-6 redundant getDocFromServer reads before onSnapshot.
        if (localPointer) {
          currentResolvedId = localPointer.householdId;
          setHouseholdRoot(localPointer.root);
          setHouseholdId(localPointer.householdId);
          setHouseholdLoading(false);
          initialResolveComplete = true;
          return;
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
        if (isFirestoreQuotaError(err)) {
          enterQuotaCachedMode();
        } else {
          console.error(err);
        }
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
      (error) => {
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
        }
      }
    );

    return () => {
      cancelled = true;
      unsubUser();
    };
  }, [authReady, userUid, userEmail, user?.displayName, enterQuotaCachedMode]);

  const mapEventDoc = useCallback((d: QueryDocumentSnapshot<DocumentData>, hhId: string): FamilyEvent => {
    const data = d.data();
    return {
      id: d.id,
      householdId: String(data.householdId || hhId),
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
      isPrivate: data.isPrivate === true,
      createdBy: String(data.createdBy || ''),
    };
  }, []);

  const sortRemindersList = useCallback((list: ReminderNote[]): ReminderNote[] => {
    return [...list].sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate && !b.dueDate) return -1;
      if (!a.dueDate && b.dueDate) return 1;
      return a.title.localeCompare(b.title);
    });
  }, []);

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

  // Watch active household & core subcollections (isolated from eventsLimit so Load More never restarts all listeners)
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
      setEventsLimit(250);
      setEventsHasMore(false);
      setOfflineLetterStats(null);
      recentEventDocsRef.current = [];
      recurringEventDocsRef.current = [];
      listenersReadyRef.current = { hh: false, profiles: false, events: false, reminders: false };
      lastLetterDocRef.current = null;
      letterCacheRef.current.clear();
      letterPagesCacheRef.current.clear();
      setDataLoading(false);
      return;
    }

    let cancelled = false;
    let hasServerSync = false;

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
    recentEventDocsRef.current = [];
    recurringEventDocsRef.current = [];
    lastLetterDocRef.current = null;
    letterCacheRef.current.clear();
    letterPagesCacheRef.current.clear();
    lettersSyncedAtRef.current = null;
    deltaCheckedSessionRef.current = '';

    listenersReadyRef.current = { hh: false, profiles: false, events: false, reminders: false };
    setDataLoading(true);
    const markCoreReady = (key: 'hh' | 'profiles' | 'reminders') => {
      listenersReadyRef.current[key] = true;
      const r = listenersReadyRef.current;
      if (r.hh && r.profiles && r.events && r.reminders) {
        setDataLoading(false);
      }
    };

    // Hydrate immediately from IndexedDB HouseholdSnapshot + PendingMutations so cached mode opens instantly
    void Promise.all([
      readHouseholdSnapshot(householdId),
      readPendingMutations(householdId),
    ]).then(([snap, pending]) => {
      if (cancelled) return;
      setPendingMutations(pending);
      pendingMutationsRef.current = pending;
      if (snap && snap.household) {
        if (snap.savedAt) setLastSnapshotAt(snap.savedAt);
        if (snap.lettersSyncedAt) lettersSyncedAtRef.current = snap.lettersSyncedAt;
        if (!hasServerSync) {
          setHousehold(snap.household);
          setAccessMembers(snap.accessMembers);
          setProfiles(snap.profiles);
          setEvents(snap.events);
          setReminders(snap.reminders);
          setTimetables(snap.timetables);
          setWorkRotas(snap.workRotas);
          if (snap.binSchedule) setBinSchedule(snap.binSchedule);
          if (snap.letterMetadata.length > 0) {
            setLetters(snap.letterMetadata);
            setLettersLoaded(true);
            for (const l of snap.letterMetadata) {
              letterCacheRef.current.set(l.id, l);
            }
            persistLetterOfflineStats(householdId, snap.letterMetadata);
          }
          setUsingCachedData(true);
          setDataLoading(false);
        }
      }
    });

    const handleSnapshotSyncSource = (fromCache: boolean) => {
      if (!fromCache) {
        hasServerSync = true;
        if (!quotaExceededRef.current) {
          setUsingCachedData(false);
        }
        markSyncCompleted();
      } else if (householdRef.current) {
        setUsingCachedData(true);
      }
    };

    const shouldSkipCachedEmission = (fromCache: boolean): boolean =>
      fromCache && pendingMutationsRef.current.length > 0;

    const hhPath = `${householdRoot}/${householdId}`;
    const unsubHousehold = onSnapshot(
      doc(db, householdRoot, householdId),
      (snap) => {
        const fromCache = snap.metadata.fromCache;
        handleSnapshotSyncSource(fromCache);
        if (!shouldSkipCachedEmission(fromCache)) {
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
          } else if (!fromCache || !householdRef.current) {
            setHousehold(null);
          }
        }
        markCoreReady('hh');
      },
      (error) => {
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          markCoreReady('hh');
          return;
        }
        const msg = (error?.message || '').toLowerCase();
        const code = (error?.code || '').toLowerCase();
        if (code.includes('permission') || msg.includes('permission') || msg.includes('permission_denied')) {
          clearLastHouseholdPointer(userUid);
          void clearHouseholdSnapshot(householdId);
          setHousehold(null);
          setHouseholdRoot('families');
          setHouseholdId('');
          setDataLoading(false);
          return;
        }
        if (isClientCurrentlyOffline() || code.includes('unavailable') || msg.includes('offline')) {
          setUsingCachedData(true);
          markCoreReady('hh');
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
      if (isFirestoreQuotaError(error)) {
        enterQuotaCachedMode();
        return;
      }
      const msg = (error?.message || '').toLowerCase();
      const code = (error?.code || '').toLowerCase();
      if (code.includes('permission') || msg.includes('permission') || msg.includes('insufficient')) {
        return;
      }
      const nowMs = Date.now();
      if (nowMs - lastSyncErrorToastAtRef.current > 15_000) {
        lastSyncErrorToastAtRef.current = nowMs;
        showToastRef.current('Some household data could not sync right now. Check your connection if items look stale.', 'error');
      }
    };

    const accessPath = `${householdRoot}/${householdId}/access`;
    const unsubAccess = onSnapshot(
      query(collection(db, accessPath), limit(50)),
      (snap) => {
        const fromCache = snap.metadata.fromCache;
        handleSnapshotSyncSource(fromCache);
        if (shouldSkipCachedEmission(fromCache)) return;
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
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          return;
        }
        notifyTransientSyncError(error);
      }
    );

    const profilesPath = `${householdRoot}/${householdId}/profiles`;
    const unsubProfiles = onSnapshot(
      query(collection(db, profilesPath), limit(100)),
      (snap) => {
        const fromCache = snap.metadata.fromCache;
        handleSnapshotSyncSource(fromCache);
        if (!shouldSkipCachedEmission(fromCache) && !(fromCache && snap.empty && profilesRef.current.length > 0)) {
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
        }
        markCoreReady('profiles');
      },
      (error) => {
        markCoreReady('profiles');
        notifyTransientSyncError(error);
      }
    );

    const eventsPath = `${householdRoot}/${householdId}/events`;
    // Keep birthdays and recurring events loaded even if older than the bounded recent window
    const unsubRecurringEvents = onSnapshot(
      query(collection(db, eventsPath), where('recurrence', '!=', 'none'), limit(150)),
      (snap) => {
        const fromCache = snap.metadata.fromCache;
        handleSnapshotSyncSource(fromCache);
        if (shouldSkipCachedEmission(fromCache)) return;
        recurringEventDocsRef.current = snap.docs.map((d) => mapEventDoc(d, householdId));
        if (fromCache && snap.empty && eventsRef.current.length > 0 && recentEventDocsRef.current.length === 0) {
          return;
        }
        const merged = new Map<string, FamilyEvent>();
        for (const ev of recurringEventDocsRef.current) merged.set(ev.id, ev);
        for (const ev of recentEventDocsRef.current) merged.set(ev.id, ev);
        setEvents(Array.from(merged.values()));
      },
      (error) => {
        notifyTransientSyncError(error);
      }
    );

    const remindersPath = `${householdRoot}/${householdId}/reminders`;
    const unsubReminders = onSnapshot(
      query(collection(db, remindersPath), limit(300)),
      (snap) => {
        const fromCache = snap.metadata.fromCache;
        handleSnapshotSyncSource(fromCache);
        if (!shouldSkipCachedEmission(fromCache) && !(fromCache && snap.empty && remindersRef.current.length > 0)) {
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
          setReminders(sortRemindersList(list));
        }
        markCoreReady('reminders');
      },
      (error) => {
        markCoreReady('reminders');
        notifyTransientSyncError(error);
      }
    );

    const timetablesPath = `${householdRoot}/${householdId}/timetables`;
    const unsubTimetables = onSnapshot(
      query(collection(db, timetablesPath), limit(20)),
      (snap) => {
        const fromCache = snap.metadata.fromCache;
        handleSnapshotSyncSource(fromCache);
        if (shouldSkipCachedEmission(fromCache)) return;
        if (fromCache && snap.empty && timetablesRef.current.length > 0) return;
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
      }
    );

    const workRotasPath = `${householdRoot}/${householdId}/workRotas`;
    const unsubWorkRotas = onSnapshot(
      query(collection(db, workRotasPath), limit(20)),
      (snap) => {
        const fromCache = snap.metadata.fromCache;
        handleSnapshotSyncSource(fromCache);
        if (shouldSkipCachedEmission(fromCache)) return;
        if (fromCache && snap.empty && workRotasRef.current.length > 0) return;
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
      }
    );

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
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
        }
      }
    );

    return () => {
      cancelled = true;
      unsubHousehold();
      unsubAccess();
      unsubProfiles();
      unsubRecurringEvents();
      unsubReminders();
      unsubTimetables();
      unsubWorkRotas();
      unsubBinSchedule();
    };
  }, [
    authReady,
    userUid,
    householdRoot,
    householdId,
    syncGeneration,
    enterQuotaCachedMode,
    mapEventDoc,
    sortRemindersList,
    persistLetterOfflineStats,
  ]);

  // Isolated recent events listener so changing eventsLimit never restarts the other 8 household listeners
  useEffect(() => {
    if (!authReady || !userUid || !householdId) return;
    const eventsPath = `${householdRoot}/${householdId}/events`;
    const markEventsReady = () => {
      listenersReadyRef.current.events = true;
      const r = listenersReadyRef.current;
      if (r.hh && r.profiles && r.events && r.reminders) {
        setDataLoading(false);
      }
    };

    const unsubEvents = onSnapshot(
      query(collection(db, eventsPath), orderBy('startDate', 'desc'), limit(eventsLimit)),
      (snap) => {
        const fromCache = snap.metadata.fromCache;
        if (!fromCache) {
          if (!quotaExceededRef.current) setUsingCachedData(false);
          markSyncCompleted();
        }
        const skipOverwrite =
          (fromCache && pendingMutationsRef.current.length > 0) ||
          (fromCache && snap.empty && eventsRef.current.length > 0);
        if (!skipOverwrite) {
          recentEventDocsRef.current = snap.docs.map((d) => mapEventDoc(d, householdId));
          setEventsHasMore(snap.docs.length >= eventsLimit);
          const merged = new Map<string, FamilyEvent>();
          for (const ev of recurringEventDocsRef.current) merged.set(ev.id, ev);
          for (const ev of recentEventDocsRef.current) merged.set(ev.id, ev);
          setEvents(Array.from(merged.values()));
        }
        markEventsReady();
      },
      (error) => {
        markEventsReady();
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          return;
        }
        const msg = (error?.message || '').toLowerCase();
        const code = (error?.code || '').toLowerCase();
        if (!code.includes('permission') && !msg.includes('permission')) {
          const nowMs = Date.now();
          if (nowMs - lastSyncErrorToastAtRef.current > 15_000) {
            lastSyncErrorToastAtRef.current = nowMs;
            showToastRef.current('Some events could not sync right now. Showing cached items.', 'default');
          }
        }
      }
    );

    return () => {
      unsubEvents();
    };
  }, [authReady, userUid, householdRoot, householdId, eventsLimit, syncGeneration, enterQuotaCachedMode, mapEventDoc]);

  // Debounced auto-save of household snapshot to IndexedDB (metadata-only for letters, skipping heavy JPEG images)
  useEffect(() => {
    if (!authReady || !userUid || !householdId || !household || dataLoading) return;
    const timer = window.setTimeout(() => {
      persistSnapshotNow();
    }, 450);
    return () => window.clearTimeout(timer);
  }, [
    authReady,
    userUid,
    householdId,
    householdRoot,
    household,
    accessMembers,
    profiles,
    events,
    reminders,
    timetables,
    workRotas,
    binSchedule,
    letters,
    dataLoading,
    persistSnapshotNow,
  ]);

  const executePendingWriteOps = useCallback(async (ops: PendingWriteOp[]): Promise<void> => {
    const CHUNK_SIZE = 300;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const chunk = ops.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const op of chunk) {
        const ref = doc(db, op.path);
        if (op.kind === 'delete') {
          batch.delete(ref);
        } else if (op.kind === 'set' && op.data) {
          batch.set(ref, hydrateFirestorePayload(op.data, () => serverTimestamp()));
        } else if (op.kind === 'update' && op.data) {
          batch.update(ref, hydrateFirestorePayload(op.data, () => serverTimestamp()));
        }
      }
      await batch.commit();
    }
  }, []);

  const recordQueuedMutation = useCallback(async (label: string, ops: PendingWriteOp[]) => {
    const hhId = householdIdRef.current;
    if (!hhId || ops.length === 0) return;
    const mutation: PendingMutation = {
      id: makeSafeId('mut'),
      householdId: hhId,
      label,
      createdAt: Date.now(),
      ops,
    };
    const nextList = await enqueuePendingMutation(mutation);
    setPendingMutations(nextList);
    pendingMutationsRef.current = nextList;
  }, []);

  const runResilientMutation = useCallback(
    async (opts: {
      label: string;
      ops: PendingWriteOp[];
      applyOptimistic: () => Partial<HouseholdSnapshot> | void;
      onlineSuccessToast?: { message: string; tone?: ToastItem['tone'] };
      suppressQueuedToast?: boolean;
      errorFallbackPath?: string;
      errorOperationType?: OperationType;
    }): Promise<{ queuedOffline: boolean; queuedQuota: boolean }> => {
      const applyAndPersist = () => {
        const snapshotOverrides = opts.applyOptimistic();
        persistSnapshotNow(snapshotOverrides || undefined);
      };

      // If quota is already exhausted, skip redundant doomed server write and queue immediately
      if (quotaExceededRef.current) {
        applyAndPersist();
        await recordQueuedMutation(opts.label, opts.ops);
        if (!opts.suppressQueuedToast && shouldShowOfflineSaveToast()) {
          showToastRef.current(QUOTA_SAVED_TOAST, 'default');
        }
        return { queuedOffline: true, queuedQuota: true };
      }

      if (isClientCurrentlyOffline()) {
        applyAndPersist();
      }

      let quotaTriggered = false;
      try {
        const res = await commitFirestoreWrite(executePendingWriteOps(opts.ops), {
          label: opts.label,
          onQueuedOffline: () => {
            applyAndPersist();
          },
          onQuotaExceeded: async () => {
            quotaTriggered = true;
            enterQuotaCachedMode(true);
            applyAndPersist();
            await recordQueuedMutation(opts.label, opts.ops);
          },
        });

        if (quotaTriggered || res.queuedQuota) {
          if (!opts.suppressQueuedToast && shouldShowOfflineSaveToast()) {
            showToastRef.current(QUOTA_SAVED_TOAST, 'default');
          }
          return { queuedOffline: true, queuedQuota: true };
        }

        if (res.queuedOffline) {
          applyAndPersist();
          if (!opts.suppressQueuedToast && shouldShowOfflineSaveToast()) {
            showToastRef.current(OFFLINE_SAVED_TOAST, 'default');
          }
          return { queuedOffline: true, queuedQuota: false };
        }

        applyAndPersist();
        if (opts.onlineSuccessToast) {
          showToastRef.current(opts.onlineSuccessToast.message, opts.onlineSuccessToast.tone ?? 'success');
        }
        return { queuedOffline: false, queuedQuota: false };
      } catch (error) {
        if (opts.errorFallbackPath) {
          handleFirestoreError(error, opts.errorOperationType ?? OperationType.WRITE, opts.errorFallbackPath);
        }
        throw error;
      }
    },
    [executePendingWriteOps, persistSnapshotNow, recordQueuedMutation, enterQuotaCachedMode]
  );

  const retryCloudSync = useCallback(async () => {
    const hhId = householdIdRef.current;
    if (!hhId) return;
    if (isClientCurrentlyOffline()) {
      showToastRef.current('Still offline — your changes remain safely saved on this device.', 'default');
      return;
    }
    setSyncingRetry(true);
    lastQuotaRetryAttemptAtRef.current = Date.now();
    try {
      const status = await testConnection();
      if (status === 'quota') {
        enterQuotaCachedMode(true);
        showToastRef.current('Daily cloud quota is still active — changes remain queued safely.', 'default');
        return;
      }
      if (status === 'offline') {
        showToastRef.current('Still offline — your changes remain safely saved on this device.', 'default');
        return;
      }
      if (status === 'error') {
        showToastRef.current('Could not reach cloud sync right now. Please try again in a moment.', 'error');
        return;
      }

      const queue = await readPendingMutations(hhId);
      let syncedCount = 0;
      for (const mutation of queue) {
        try {
          await executePendingWriteOps(mutation.ops);
          const remaining = await removePendingMutation(mutation.id, hhId);
          setPendingMutations(remaining);
          pendingMutationsRef.current = remaining;
          syncedCount += 1;
        } catch (err) {
          if (isFirestoreQuotaError(err)) {
            enterQuotaCachedMode(true);
            showToastRef.current(
              syncedCount > 0
                ? `Synced ${syncedCount} change${syncedCount === 1 ? '' : 's'} before quota limit — remaining edits stay queued.`
                : 'Daily cloud quota is still active — changes remain queued safely.',
              'default'
            );
            return;
          }
          throw err;
        }
      }

      await reconcileOnReconnect({ skipProbe: true });
      quotaExceededRef.current = false;
      setQuotaExceeded(false);
      setUsingCachedData(false);
      markSyncCompleted();
      setSyncGeneration((g) => g + 1);
      showToastRef.current(
        syncedCount > 0
          ? `Cloud sync resumed — synced ${syncedCount} queued ${syncedCount === 1 ? 'change' : 'changes'}`
          : 'Live cloud sync resumed',
        'success'
      );
    } catch (err) {
      showToastRef.current(
        formatFirestoreUserError(err, 'Could not sync queued changes right now.'),
        'error'
      );
    } finally {
      setSyncingRetry(false);
    }
  }, [enterQuotaCachedMode, executePendingWriteOps]);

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
      const updates: Record<string, unknown> = { updatedAt: SERVER_TIMESTAMP_SENTINEL };
      const optimisticPatch: Partial<Household> = {};
      if (patch.name !== undefined) {
        const clean = patch.name.trim().slice(0, LIMITS.HOUSEHOLD_NAME_MAX);
        if (!clean) throw new Error('Household name cannot be empty.');
        updates.name = clean;
        optimisticPatch.name = clean;
      }
      if (patch.bankHolidayRegion !== undefined) {
        updates.bankHolidayRegion = patch.bankHolidayRegion;
        optimisticPatch.bankHolidayRegion = patch.bankHolidayRegion;
      }
      if (patch.councilName !== undefined) {
        const cleanCouncil = patch.councilName.trim().slice(0, LIMITS.COUNCIL_NAME_MAX);
        updates.councilName = cleanCouncil;
        optimisticPatch.councilName = cleanCouncil;
      }
      if (patch.councilPostcode !== undefined) {
        const cleanPostcode = patch.councilPostcode.trim().toUpperCase().slice(0, LIMITS.COUNCIL_POSTCODE_MAX);
        updates.councilPostcode = cleanPostcode;
        optimisticPatch.councilPostcode = cleanPostcode;
      }
      const path = `${householdRoot}/${household.id}`;
      await runResilientMutation({
        label: 'Household settings',
        ops: [{ kind: 'update', path, data: updates }],
        applyOptimistic: () => {
          const base = householdRef.current;
          if (!base) return;
          const nextHousehold: Household = { ...base, ...optimisticPatch };
          householdRef.current = nextHousehold;
          setHousehold(nextHousehold);
          return { household: nextHousehold };
        },
        onlineSuccessToast: { message: 'Household settings saved', tone: 'success' },
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
    },
    [household, householdRoot, runResilientMutation]
  );

  const binSettings = useMemo(
    () => normalizeBinSettings(household?.binSettings),
    [household?.binSettings]
  );

  const updateBinSettings: FamilyContextValue['updateBinSettings'] = useCallback(
    async (patch) => {
      if (!household) return;
      const current = normalizeBinSettings(household.binSettings);
      const merged = normalizeBinSettings({
        ...current,
        ...patch,
      });
      if (JSON.stringify(current) === JSON.stringify(merged)) return;
      const path = `${householdRoot}/${household.id}`;
      await runResilientMutation({
        label: 'Bin settings',
        ops: [{ kind: 'update', path, data: { binSettings: merged, updatedAt: SERVER_TIMESTAMP_SENTINEL } }],
        applyOptimistic: () => {
          const base = householdRef.current;
          if (!base) return;
          const nextHousehold: Household = { ...base, binSettings: merged };
          householdRef.current = nextHousehold;
          setHousehold(nextHousehold);
          return { household: nextHousehold };
        },
        suppressQueuedToast: true,
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
    },
    [household, householdRoot, runResilientMutation]
  );

  const reconcileBinEventsAndReminder = useCallback(
    async (
      occurrences: BinCollectionOccurrence[],
      propertyId: string,
      address: string,
      portalUrl: string,
      extraOps: PendingWriteOp[] = []
    ) => {
      if (!user || !household || occurrences.length === 0) return;
      const todayISO = getTodayISO();
      const upcoming = occurrences.filter((occ) => occ.date >= todayISO).slice(0, 14);
      if (upcoming.length === 0 && extraOps.length === 0) return;

      const existingEvents = eventsRef.current;
      const existingById = new Map(existingEvents.map((ev) => [ev.id, ev]));
      const desiredIds = new Set<string>();
      const ops: PendingWriteOp[] = [...extraOps];
      const nextEventsMap = new Map(existingEvents.map((ev) => [ev.id, ev]));
      let eventsMutated = false;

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
            eventsMutated = true;
            nextEventsMap.set(eventId, {
              ...existing,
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
            });
            ops.push({
              kind: 'update',
              path: refPath,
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
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            });
          }
        } else {
          eventsMutated = true;
          nextEventsMap.set(eventId, {
            id: eventId,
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
            isPrivate: false,
            createdBy: user.uid,
          });
          ops.push({
            kind: 'set',
            path: refPath,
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
              isPrivate: false,
              createdBy: user.uid,
              createdAt: SERVER_TIMESTAMP_SENTINEL,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          });
        }
      }

      for (const ev of existingEvents) {
        if (isBinCollectionEvent(ev) && ev.startDate >= todayISO && !desiredIds.has(ev.id)) {
          eventsMutated = true;
          nextEventsMap.delete(ev.id);
          ops.push({
            kind: 'delete',
            path: `${householdRoot}/${household.id}/events/${ev.id}`,
          });
        }
      }

      let nextReminderForOptimistic: ReminderNote | null = null;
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
            const nextCompleted = existingRem.dueDate === nextOcc.date ? existingRem.completed : false;
            nextReminderForOptimistic = {
              ...existingRem,
              title: remTitle,
              topic: 'home',
              dueDate: nextOcc.date,
              completed: nextCompleted,
              notes: remNotes,
            };
            ops.push({
              kind: 'update',
              path: remPath,
              data: {
                title: remTitle,
                topic: 'home',
                dueDate: nextOcc.date,
                completed: nextCompleted,
                notes: remNotes,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            });
          }
        } else {
          nextReminderForOptimistic = {
            id: BIN_REMINDER_ID,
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
          };
          ops.push({
            kind: 'set',
            path: remPath,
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
              createdAt: SERVER_TIMESTAMP_SENTINEL,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          });
        }
      }

      if (ops.length === 0) return;

      await runResilientMutation({
        label: 'Bridgend bin schedule',
        ops,
        suppressQueuedToast: true,
        applyOptimistic: () => {
          const overrides: Partial<HouseholdSnapshot> = {};
          if (eventsMutated) {
            const nextEvents = Array.from(nextEventsMap.values());
            eventsRef.current = nextEvents;
            recentEventDocsRef.current = nextEvents.filter((e) => e.recurrence === 'none');
            setEvents(nextEvents);
            overrides.events = nextEvents;
          }
          if (nextReminderForOptimistic) {
            const rem = nextReminderForOptimistic;
            const nextReminders = sortRemindersList([
              rem,
              ...remindersRef.current.filter((r) => r.id !== BIN_REMINDER_ID),
            ]);
            remindersRef.current = nextReminders;
            setReminders(nextReminders);
            overrides.reminders = nextReminders;
          }
          return overrides;
        },
      }).catch(() => {});
    },
    [user, household, householdRoot, runResilientMutation, sortRemindersList]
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

            const existingSched = binScheduleRef.current;
            const scheduleChanged =
              !existingSched ||
              existingSched.propertyId !== docData.propertyId ||
              existingSched.address !== docData.address ||
              existingSched.postcode !== docData.postcode ||
              existingSched.house !== docData.house ||
              JSON.stringify(existingSched.services) !== JSON.stringify(docData.services);

            setBinSchedule(docData);
            binScheduleRef.current = docData;
            writeBinScheduleCache(household.id, docData);

            const extraBinOps: PendingWriteOp[] = [];
            if (scheduleChanged) {
              extraBinOps.push({
                kind: 'set',
                path: `${householdRoot}/${household.id}/binSchedules/${BIN_SCHEDULE_DOC_ID}`,
                data: {
                  ...docData,
                  updatedAt: SERVER_TIMESTAMP_SENTINEL,
                },
              });
            }

            const settingsChanged =
              binSettings.propertyId !== resolvedPropId ||
              binSettings.postcode !== docData.postcode ||
              binSettings.house !== docData.house ||
              binSettings.address !== docData.address ||
              binSettings.lastStatus !== result.status ||
              binSettings.lastError !== '';

            if (saveAsDefault && (scheduleChanged || settingsChanged)) {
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
                path: `${householdRoot}/${household.id}`,
                data: {
                  binSettings: nextSettings,
                  updatedAt: SERVER_TIMESTAMP_SENTINEL,
                },
              });
            }

            await reconcileBinEventsAndReminder(
              occurrences,
              resolvedPropId,
              docData.address,
              docData.portalUrl,
              extraBinOps
            ).catch(() => {});
          }

          if (!silent) {
            showToast(
              `Bridgend bin dates synced (${occurrences.length} upcoming)`,
              'success'
            );
          }
          return result;
        }

        const isTransientClientError =
          result.diagnosticCode === 'CLIENT_NETWORK_ERROR' ||
          result.diagnosticCode === 'CLIENT_OFFLINE' ||
          result.diagnosticCode === 'CLIENT_TIMEOUT';
        if (
          household &&
          result.status !== 'ambiguous' &&
          saveAsDefault &&
          !isTransientClientError &&
          !quotaExceededRef.current &&
          (binSettings.lastStatus !== result.status || binSettings.lastError !== result.message)
        ) {
          const nextSettings = normalizeBinSettings({
            ...binSettings,
            lastStatus: result.status,
            lastDiagnosticCode: result.diagnosticCode,
            lastError: result.message,
          });
          await commitFirestoreWrite(
            updateDoc(doc(db, householdRoot, household.id), {
              binSettings: nextSettings,
              updatedAt: serverTimestamp(),
            }),
            {
              label: 'Bin status',
              onQuotaExceeded: () => enterQuotaCachedMode(true),
            }
          ).catch(() => {});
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
      enterQuotaCachedMode,
      showToast,
      user,
    ]
  );

  // Auto-refresh Bridgend bin dates on startup when household loads and cache is missing or stale
  useEffect(() => {
    if (!hasHousehold || dataLoading || !household) return;
    if (binSettings.autoSync === false) return;
    if (quotaExceededRef.current) return;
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

  const reconcileUKOccasionEvents = useCallback(async () => {
    if (!user || !user.emailVerified || !household) return;
    if (quotaExceededRef.current || isClientCurrentlyOffline()) return;

    const currentYear = new Date().getFullYear();
    const targetYears = [currentYear, currentYear + 1];
    const region = household.bankHolidayRegion;
    const eventsPath = `${householdRoot}/${household.id}/events`;

    let existingUKOccasionEvents: FamilyEvent[] = [];
    if (eventsHasMore) {
      const snap = await getDocs(
        query(
          collection(db, eventsPath),
          where('sourceTag', '>=', UK_OCCASION_SOURCE_TAG_PREFIX),
          where('sourceTag', '<=', `${UK_OCCASION_SOURCE_TAG_PREFIX}\uf8ff`)
        )
      );
      existingUKOccasionEvents = snap.docs.map((d) => mapEventDoc(d, household.id));
    } else {
      existingUKOccasionEvents = eventsRef.current.filter((ev) => isUKOccasionEvent(ev));
    }

    const existingById = new Map(existingUKOccasionEvents.map((ev) => [ev.id, ev]));
    const nextEventsMap = new Map(eventsRef.current.map((ev) => [ev.id, ev]));
    const desiredIds = new Set<string>();
    const ops: PendingWriteOp[] = [];
    let eventsMutated = false;

    for (const year of targetYears) {
      const occasions = getUKOccasionsForYear(year, region);
      for (const occ of occasions) {
        const eventId = buildUKOccasionEventId(year, occ.slug);
        desiredIds.add(eventId);
        const title = occ.name.slice(0, LIMITS.EVENT_TITLE_MAX);
        const sourceTag = encodeUKOccasionSourceTag(occ.slug);
        const notes = occ.description.slice(0, LIMITS.EVENT_NOTES_MAX);
        const existing = existingById.get(eventId);
        const refPath = `${eventsPath}/${eventId}`;

        if (existing) {
          const changed =
            existing.title !== title ||
            existing.category !== 'occasion' ||
            existing.startDate !== occ.dateISO ||
            existing.endDate !== occ.dateISO ||
            !existing.allDay ||
            existing.recurrence !== 'none' ||
            existing.sourceTag !== sourceTag ||
            existing.notes !== notes;
          if (changed) {
            eventsMutated = true;
            nextEventsMap.set(eventId, {
              ...existing,
              title,
              category: 'occasion',
              startDate: occ.dateISO,
              endDate: occ.dateISO,
              allDay: true,
              startTime: '',
              endTime: '',
              memberIds: [],
              sourceTag,
              notes,
              recurrence: 'none',
            });
            ops.push({
              kind: 'update',
              path: refPath,
              data: {
                title,
                category: 'occasion',
                startDate: occ.dateISO,
                endDate: occ.dateISO,
                allDay: true,
                startTime: '',
                endTime: '',
                memberIds: [],
                recurrence: 'none',
                sourceTag,
                notes,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            });
          }
        } else {
          eventsMutated = true;
          nextEventsMap.set(eventId, {
            id: eventId,
            householdId: household.id,
            title,
            category: 'occasion',
            startDate: occ.dateISO,
            endDate: occ.dateISO,
            allDay: true,
            startTime: '',
            endTime: '',
            memberIds: [],
            location: '',
            clinician: '',
            recurrence: 'none',
            recurrenceConfig: null,
            birthYear: null,
            childcareNeeded: false,
            checklist: [],
            sourceTag,
            sourceUrl: '',
            notes,
            letterId: '',
            referenceNumber: '',
            isPrivate: false,
            createdBy: user.uid,
          });
          ops.push({
            kind: 'set',
            path: refPath,
            data: {
              householdId: household.id,
              title,
              category: 'occasion',
              startDate: occ.dateISO,
              endDate: occ.dateISO,
              allDay: true,
              startTime: '',
              endTime: '',
              memberIds: [],
              location: '',
              clinician: '',
              recurrence: 'none',
              birthYear: null,
              childcareNeeded: false,
              checklist: [],
              sourceTag,
              sourceUrl: '',
              notes,
              letterId: '',
              referenceNumber: '',
              isPrivate: false,
              createdBy: user.uid,
              createdAt: SERVER_TIMESTAMP_SENTINEL,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          });
        }
      }
    }

    const activeYearPrefixes = targetYears.map((y) => `${UK_OCCASION_EVENT_ID_PREFIX}${y}_`);
    for (const ev of existingUKOccasionEvents) {
      const inTargetYears =
        activeYearPrefixes.some((prefix) => ev.id.startsWith(prefix)) ||
        targetYears.some((y) => ev.startDate.startsWith(`${y}-`));
      if (inTargetYears && !desiredIds.has(ev.id)) {
        eventsMutated = true;
        nextEventsMap.delete(ev.id);
        ops.push({
          kind: 'delete',
          path: `${eventsPath}/${ev.id}`,
        });
      }
    }

    if (ops.length === 0) return;

    await runResilientMutation({
      label: 'Sync UK occasions',
      ops,
      suppressQueuedToast: true,
      errorFallbackPath: eventsPath,
      applyOptimistic: () => {
        if (!eventsMutated) return undefined;
        const nextEvents = Array.from(nextEventsMap.values());
        eventsRef.current = nextEvents;
        recentEventDocsRef.current = nextEvents.filter((e) => e.recurrence === 'none');
        setEvents(nextEvents);
        return { events: nextEvents };
      },
    }).catch(() => {});
  }, [user, household, householdRoot, eventsHasMore, mapEventDoc, runResilientMutation]);

  useEffect(() => {
    if (!hasHousehold || dataLoading || !household || !user || !user.emailVerified) return;
    if (quotaExceededRef.current || usingCachedData || isClientCurrentlyOffline()) return;

    const currentYear = new Date().getFullYear();
    const region = household.bankHolidayRegion || 'england-and-wales';
    const attemptKey = `${household.id}|${region}|${currentYear}`;
    if (ukOccasionsSyncAttemptedRef.current === attemptKey) return;

    ukOccasionsSyncAttemptedRef.current = attemptKey;
    void reconcileUKOccasionEvents().catch(() => {
      if (ukOccasionsSyncAttemptedRef.current === attemptKey) {
        ukOccasionsSyncAttemptedRef.current = '';
      }
    });
  }, [hasHousehold, dataLoading, household, user, usingCachedData, reconcileUKOccasionEvents]);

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
      const color = sanitizeMemberColor(input.color, 'blue');
      const birthDate = sanitizeOptionalDate(input.birthDate);
      const birthYear = birthDate
        ? sanitizeBirthYear(Number.parseInt(birthDate.slice(0, 4), 10))
        : sanitizeBirthYear(input.birthYear);
      const email = (input.email || '').trim().toLowerCase().slice(0, LIMITS.PROFILE_EMAIL_MAX);
      const nextMemberEmails = await computeUpdatedMemberEmails(
        household.id,
        [...profiles, { email }]
      );

      const ops: PendingWriteOp[] = [
        {
          kind: 'set',
          path,
          data: {
            householdId: household.id,
            name: cleanName,
            role: input.role,
            initials: initials || '?',
            color,
            birthYear,
            birthDate,
            email,
            createdBy: user.uid,
            createdAt: SERVER_TIMESTAMP_SENTINEL,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        },
      ];

      const emailsChanged =
        JSON.stringify(household.memberEmails || []) !== JSON.stringify(nextMemberEmails);
      if (emailsChanged) {
        ops.push({
          kind: 'update',
          path: `${householdRoot}/${household.id}`,
          data: {
            memberEmails: nextMemberEmails,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        });
      }

      let optimisticBday: FamilyEvent | null = null;
      if (birthDate) {
        const bdayId = linkedBirthdayEventId(pid);
        const bdayTitle = `${cleanName}'s Birthday`.slice(0, LIMITS.EVENT_TITLE_MAX);
        optimisticBday = {
          id: bdayId,
          householdId: household.id,
          title: bdayTitle,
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
          recurrenceConfig: null,
          birthYear,
          childcareNeeded: false,
          checklist: [],
          sourceTag: 'profile-birthday',
          sourceUrl: '',
          notes: '',
          letterId: '',
          referenceNumber: '',
          isPrivate: false,
          createdBy: user.uid,
        };
        ops.push({
          kind: 'set',
          path: `${householdRoot}/${household.id}/events/${bdayId}`,
          data: {
            householdId: household.id,
            title: bdayTitle,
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
            isPrivate: false,
            createdBy: user.uid,
            createdAt: SERVER_TIMESTAMP_SENTINEL,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        });
      }

      await runResilientMutation({
        label: `Add member "${cleanName}"`,
        ops,
        applyOptimistic: () => {
          const newProfile: FamilyProfile = {
            id: pid,
            householdId: household.id,
            name: cleanName,
            role: input.role,
            initials: initials || '?',
            color,
            birthYear,
            birthDate,
            email,
            createdBy: user.uid,
          };
          const nextProfiles = [...profilesRef.current.filter((p) => p.id !== pid), newProfile].sort(
            (a, b) => a.name.localeCompare(b.name)
          );
          profilesRef.current = nextProfiles;
          setProfiles(nextProfiles);

          const overrides: Partial<HouseholdSnapshot> = { profiles: nextProfiles };
          if (emailsChanged && householdRef.current) {
            const nextHh: Household = { ...householdRef.current, memberEmails: nextMemberEmails };
            householdRef.current = nextHh;
            setHousehold(nextHh);
            overrides.household = nextHh;
          }
          if (optimisticBday) {
            const nextEvents = [...eventsRef.current.filter((e) => e.id !== optimisticBday.id), optimisticBday];
            eventsRef.current = nextEvents;
            recurringEventDocsRef.current = [
              ...recurringEventDocsRef.current.filter((e) => e.id !== optimisticBday.id),
              optimisticBday,
            ];
            setEvents(nextEvents);
            overrides.events = nextEvents;
          }
          return overrides;
        },
        onlineSuccessToast: {
          message: birthDate
            ? `Added ${cleanName} and synced birthday to calendar`
            : `Added ${cleanName}`,
          tone: 'success',
        },
        errorFallbackPath: path,
        errorOperationType: OperationType.CREATE,
      });
      return pid;
    },
    [user, household, householdRoot, profiles, computeUpdatedMemberEmails, runResilientMutation]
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
      const color = sanitizeMemberColor(input.color, 'blue');
      const birthDate = sanitizeOptionalDate(input.birthDate);
      const birthYear = birthDate
        ? sanitizeBirthYear(Number.parseInt(birthDate.slice(0, 4), 10))
        : sanitizeBirthYear(input.birthYear);
      const email = (input.email || '').trim().toLowerCase().slice(0, LIMITS.PROFILE_EMAIL_MAX);
      const previousProfile = profiles.find((p) => p.id === profileId);
      const removedEmail =
        previousProfile?.email && previousProfile.email !== email ? previousProfile.email : undefined;
      const nextProfilesList = profiles.map((p) => (p.id === profileId ? { ...p, email } : p));
      const nextMemberEmails = await computeUpdatedMemberEmails(
        household.id,
        nextProfilesList,
        removedEmail
      );

      const bdayId = linkedBirthdayEventId(profileId);
      const bdayPath = `${householdRoot}/${household.id}/events/${bdayId}`;
      // Yearly recurring birthday events are always loaded in memory via unsubRecurringEvents
      const existingBday = eventsRef.current.find((ev) => ev.id === bdayId) || null;

      const ops: PendingWriteOp[] = [
        {
          kind: 'update',
          path,
          data: {
            name: cleanName,
            role: input.role,
            initials: initials || '?',
            color,
            birthYear,
            birthDate,
            email,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        },
      ];

      const emailsChanged =
        JSON.stringify(household.memberEmails || []) !== JSON.stringify(nextMemberEmails);
      if (emailsChanged) {
        ops.push({
          kind: 'update',
          path: `${householdRoot}/${household.id}`,
          data: {
            memberEmails: nextMemberEmails,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        });
      }

      let bdayMode: 'upsert' | 'delete' | 'none' = 'none';
      let optimisticBday: FamilyEvent | null = null;
      if (birthDate) {
        bdayMode = 'upsert';
        const bdayTitle = `${cleanName}'s Birthday`.slice(0, LIMITS.EVENT_TITLE_MAX);
        if (existingBday) {
          optimisticBday = {
            ...existingBday,
            title: bdayTitle,
            category: 'birthday',
            startDate: birthDate,
            endDate: birthDate,
            allDay: true,
            recurrence: 'yearly',
            birthYear,
            memberIds: [profileId],
          };
          ops.push({
            kind: 'update',
            path: bdayPath,
            data: {
              title: bdayTitle,
              category: 'birthday',
              startDate: birthDate,
              endDate: birthDate,
              allDay: true,
              recurrence: 'yearly',
              birthYear,
              memberIds: [profileId],
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          });
        } else {
          optimisticBday = {
            id: bdayId,
            householdId: household.id,
            title: bdayTitle,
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
            recurrenceConfig: null,
            birthYear,
            childcareNeeded: false,
            checklist: [],
            sourceTag: 'profile-birthday',
            sourceUrl: '',
            notes: '',
            letterId: '',
            referenceNumber: '',
            isPrivate: false,
            createdBy: user.uid,
          };
          ops.push({
            kind: 'set',
            path: bdayPath,
            data: {
              householdId: household.id,
              title: bdayTitle,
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
              isPrivate: false,
              createdBy: user.uid,
              createdAt: SERVER_TIMESTAMP_SENTINEL,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          });
        }
      } else if (existingBday) {
        bdayMode = 'delete';
        ops.push({ kind: 'delete', path: bdayPath });
      }

      await runResilientMutation({
        label: `Update member "${cleanName}"`,
        ops,
        applyOptimistic: () => {
          const nextProfiles = profilesRef.current
            .map((p) =>
              p.id === profileId
                ? {
                    ...p,
                    name: cleanName,
                    role: input.role,
                    initials: initials || '?',
                    color,
                    birthYear,
                    birthDate,
                    email,
                  }
                : p
            )
            .sort((a, b) => a.name.localeCompare(b.name));
          profilesRef.current = nextProfiles;
          setProfiles(nextProfiles);

          const overrides: Partial<HouseholdSnapshot> = { profiles: nextProfiles };
          if (emailsChanged && householdRef.current) {
            const nextHh: Household = { ...householdRef.current, memberEmails: nextMemberEmails };
            householdRef.current = nextHh;
            setHousehold(nextHh);
            overrides.household = nextHh;
          }
          if (bdayMode === 'upsert' && optimisticBday) {
            const nextEvents = [...eventsRef.current.filter((e) => e.id !== bdayId), optimisticBday];
            eventsRef.current = nextEvents;
            recurringEventDocsRef.current = [
              ...recurringEventDocsRef.current.filter((e) => e.id !== bdayId),
              optimisticBday,
            ];
            setEvents(nextEvents);
            overrides.events = nextEvents;
          } else if (bdayMode === 'delete') {
            const nextEvents = eventsRef.current.filter((e) => e.id !== bdayId);
            eventsRef.current = nextEvents;
            recurringEventDocsRef.current = recurringEventDocsRef.current.filter((e) => e.id !== bdayId);
            setEvents(nextEvents);
            overrides.events = nextEvents;
          }
          return overrides;
        },
        onlineSuccessToast: {
          message: birthDate
            ? `Updated ${cleanName} and synced birthday`
            : `Updated ${cleanName}`,
          tone: 'success',
        },
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
    },
    [user, household, householdRoot, profiles, computeUpdatedMemberEmails, runResilientMutation]
  );

  const deleteProfile = useCallback(
    async (profileId: string) => {
      if (!user || !household) return;
      const path = `${householdRoot}/${household.id}/profiles/${profileId}`;
      const bdayId = linkedBirthdayEventId(profileId);
      const bdayPath = `${householdRoot}/${household.id}/events/${bdayId}`;
      const targetProfile = profiles.find((p) => p.id === profileId);
      const nextProfilesList = profiles.filter((p) => p.id !== profileId);
      const nextMemberEmails = await computeUpdatedMemberEmails(
        household.id,
        nextProfilesList,
        targetProfile?.email
      );
      const hasExistingBday = eventsRef.current.some((ev) => ev.id === bdayId);

      const ops: PendingWriteOp[] = [{ kind: 'delete', path }];
      const emailsChanged =
        JSON.stringify(household.memberEmails || []) !== JSON.stringify(nextMemberEmails);
      if (emailsChanged) {
        ops.push({
          kind: 'update',
          path: `${householdRoot}/${household.id}`,
          data: {
            memberEmails: nextMemberEmails,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        });
      }
      if (hasExistingBday) {
        ops.push({ kind: 'delete', path: bdayPath });
      }
      const canClearAny = household.ownerId === user.uid;
      const accessIdsToClear = new Set<string>();
      for (const member of accessMembers) {
        if (member.linkedProfileId === profileId && (canClearAny || member.uid === user.uid)) {
          accessIdsToClear.add(member.uid);
          ops.push({
            kind: 'update',
            path: `${householdRoot}/${household.id}/access/${member.uid}`,
            data: { linkedProfileId: '' },
          });
        }
      }

      await runResilientMutation({
        label: `Remove member "${targetProfile?.name || 'member'}"`,
        ops,
        applyOptimistic: () => {
          const nextProfiles = profilesRef.current.filter((p) => p.id !== profileId);
          profilesRef.current = nextProfiles;
          setProfiles(nextProfiles);

          const overrides: Partial<HouseholdSnapshot> = { profiles: nextProfiles };
          if (emailsChanged && householdRef.current) {
            const nextHh: Household = { ...householdRef.current, memberEmails: nextMemberEmails };
            householdRef.current = nextHh;
            setHousehold(nextHh);
            overrides.household = nextHh;
          }
          if (hasExistingBday) {
            const nextEvents = eventsRef.current.filter((e) => e.id !== bdayId);
            eventsRef.current = nextEvents;
            recurringEventDocsRef.current = recurringEventDocsRef.current.filter((e) => e.id !== bdayId);
            setEvents(nextEvents);
            overrides.events = nextEvents;
          }
          if (accessIdsToClear.size > 0) {
            const nextAccess = accessMembersRef.current.map((m) =>
              accessIdsToClear.has(m.uid) ? { ...m, linkedProfileId: '' } : m
            );
            accessMembersRef.current = nextAccess;
            setAccessMembers(nextAccess);
            overrides.accessMembers = nextAccess;
          }
          return overrides;
        },
        onlineSuccessToast: { message: 'Family member removed', tone: 'default' },
        errorFallbackPath: path,
        errorOperationType: OperationType.DELETE,
      });
    },
    [user, household, householdRoot, profiles, accessMembers, computeUpdatedMemberEmails, runResilientMutation]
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
      const rec =
        isBirthdayCategory(input.category)
          ? { recurrence: 'yearly' as RecurrenceRule, recurrenceConfig: null }
          : sanitizeRecurrenceForFirestore(input.recurrence, input.recurrenceConfig, startDate);

      const newEvent: FamilyEvent = {
        id: eid,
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
        recurrenceConfig: parseRecurrenceConfigFromFirestore(rec.recurrenceConfig),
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
        isPrivate: Boolean(input.isPrivate),
        createdBy: user.uid,
      };

      const { id: _eventDocId, ...eventDoc } = newEvent;
      await runResilientMutation({
        label: `Add "${title}"`,
        ops: [
          {
            kind: 'set',
            path,
            data: {
              ...eventDoc,
              recurrenceConfig: rec.recurrenceConfig,
              createdAt: SERVER_TIMESTAMP_SENTINEL,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          },
        ],
        applyOptimistic: () => {
          const nextEvents = [newEvent, ...eventsRef.current.filter((e) => e.id !== eid)];
          eventsRef.current = nextEvents;
          if (newEvent.recurrence !== 'none') {
            recurringEventDocsRef.current = [newEvent, ...recurringEventDocsRef.current.filter((e) => e.id !== eid)];
          } else {
            recentEventDocsRef.current = [newEvent, ...recentEventDocsRef.current.filter((e) => e.id !== eid)];
          }
          setEvents(nextEvents);
          return { events: nextEvents };
        },
        onlineSuccessToast: { message: `Added "${title}"`, tone: 'success' },
        errorFallbackPath: path,
        errorOperationType: OperationType.CREATE,
      });
    },
    [user, household, householdRoot, runResilientMutation]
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
        isBirthdayCategory(input.category)
          ? { recurrence: 'yearly' as RecurrenceRule, recurrenceConfig: null }
          : sanitizeRecurrenceForFirestore(input.recurrence, input.recurrenceConfig, startDate);

      const cleanStartTime = sanitizeTime(input.startTime, input.allDay);
      const cleanEndTime = sanitizeTime(input.endTime, input.allDay);
      const cleanMembers = sanitizeMemberIds(input.memberIds);
      const cleanLocation = input.location.trim().slice(0, LIMITS.EVENT_LOCATION_MAX);
      const cleanClinician = input.clinician.trim().slice(0, LIMITS.EVENT_CLINICIAN_MAX);
      const cleanBirthYear = sanitizeBirthYear(input.birthYear);
      const cleanChecklist = sanitizeChecklist(input.checklist);
      const cleanNotes = input.notes.trim().slice(0, LIMITS.EVENT_NOTES_MAX);
      const cleanRef = (input.referenceNumber || '').trim().slice(0, LIMITS.EVENT_REFERENCE_MAX);
      const cleanPrivate =
        input.isPrivate !== undefined ? Boolean(input.isPrivate) : Boolean(existing?.isPrivate);

      const patch: Record<string, unknown> = {
        title,
        category: input.category,
        startDate,
        endDate,
        allDay: Boolean(input.allDay),
        startTime: cleanStartTime,
        endTime: cleanEndTime,
        memberIds: cleanMembers,
        location: cleanLocation,
        clinician: cleanClinician,
        recurrence: rec.recurrence,
        recurrenceConfig: rec.recurrenceConfig,
        birthYear: cleanBirthYear,
        childcareNeeded: Boolean(input.childcareNeeded),
        checklist: cleanChecklist,
        notes: cleanNotes,
        referenceNumber: cleanRef,
        isPrivate: cleanPrivate,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      };
      let nextSourceTag = existing?.sourceTag || '';
      if (canUpdateSourceTag && input.sourceTag !== undefined) {
        const cleanTag = input.sourceTag.trim().slice(0, LIMITS.EVENT_SOURCE_TAG_MAX);
        if (cleanTag !== (existing?.sourceTag || '')) {
          patch.sourceTag = cleanTag;
          nextSourceTag = cleanTag;
        }
      }
      const path = `${householdRoot}/${household.id}/events/${eventId}`;
      await runResilientMutation({
        label: `Save "${title}"`,
        ops: [{ kind: 'update', path, data: patch }],
        applyOptimistic: () => {
          const parsedCfg = parseRecurrenceConfigFromFirestore(rec.recurrenceConfig);
          const nextEvents = eventsRef.current.map((ev) =>
            ev.id === eventId
              ? {
                  ...ev,
                  title,
                  category: input.category,
                  startDate,
                  endDate,
                  allDay: Boolean(input.allDay),
                  startTime: cleanStartTime,
                  endTime: cleanEndTime,
                  memberIds: cleanMembers,
                  location: cleanLocation,
                  clinician: cleanClinician,
                  recurrence: rec.recurrence,
                  recurrenceConfig: parsedCfg,
                  birthYear: cleanBirthYear,
                  childcareNeeded: Boolean(input.childcareNeeded),
                  checklist: cleanChecklist,
                  notes: cleanNotes,
                  referenceNumber: cleanRef,
                  isPrivate: cleanPrivate,
                  sourceTag: nextSourceTag,
                }
              : ev
          );
          eventsRef.current = nextEvents;
          setEvents(nextEvents);
          return { events: nextEvents };
        },
        onlineSuccessToast: { message: `Saved "${title}"`, tone: 'success' },
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
    },
    [household, householdRoot, user, events, runResilientMutation]
  );

  const toggleEventChecklistItem = useCallback(
    async (event: FamilyEvent, itemId: string) => {
      if (!household) return;
      const updated = sanitizeChecklist(
        event.checklist.map((c) => (c.id === itemId ? { ...c, done: !c.done } : c))
      );
      const path = `${householdRoot}/${household.id}/events/${event.id}`;
      await runResilientMutation({
        label: `Checklist: ${event.title}`,
        ops: [
          {
            kind: 'update',
            path,
            data: {
              checklist: updated,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          },
        ],
        applyOptimistic: () => {
          const nextEvents = eventsRef.current.map((ev) =>
            ev.id === event.id ? { ...ev, checklist: updated } : ev
          );
          eventsRef.current = nextEvents;
          setEvents(nextEvents);
          return { events: nextEvents };
        },
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
    },
    [household, householdRoot, runResilientMutation]
  );

  const deleteEvent = useCallback(
    async (eventId: string) => {
      if (!household) return;
      const path = `${householdRoot}/${household.id}/events/${eventId}`;
      await runResilientMutation({
        label: 'Delete event',
        ops: [{ kind: 'delete', path }],
        applyOptimistic: () => {
          const nextEvents = eventsRef.current.filter((ev) => ev.id !== eventId);
          eventsRef.current = nextEvents;
          recentEventDocsRef.current = recentEventDocsRef.current.filter((ev) => ev.id !== eventId);
          recurringEventDocsRef.current = recurringEventDocsRef.current.filter((ev) => ev.id !== eventId);
          setEvents(nextEvents);
          return { events: nextEvents };
        },
        onlineSuccessToast: { message: 'Event deleted', tone: 'default' },
        errorFallbackPath: path,
        errorOperationType: OperationType.DELETE,
      });
    },
    [household, householdRoot, runResilientMutation]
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

      const ops: PendingWriteOp[] = [];
      const createdEvents: FamilyEvent[] = [];
      for (const it of valid) {
        const eid = makeSafeId('hol');
        const newEvent: FamilyEvent = {
          id: eid,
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
          recurrenceConfig: null,
          birthYear: null,
          childcareNeeded: Boolean(it.childcareNeeded),
          checklist: [],
          sourceTag: it.sourceTag.trim().slice(0, LIMITS.EVENT_SOURCE_TAG_MAX),
          sourceUrl: sanitizeUrl(it.sourceUrl),
          notes: it.note.trim().slice(0, LIMITS.EVENT_NOTES_MAX),
          letterId: '',
          referenceNumber: '',
          isPrivate: false,
          createdBy: user.uid,
        };
        createdEvents.push(newEvent);
        const { id: _holidayDocId, ...holidayDoc } = newEvent;
        ops.push({
          kind: 'set',
          path: `${householdRoot}/${household.id}/events/${eid}`,
          data: {
            ...holidayDoc,
            createdAt: SERVER_TIMESTAMP_SENTINEL,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        });
      }

      await runResilientMutation({
        label: `Import ${valid.length} holiday dates`,
        ops,
        applyOptimistic: () => {
          const nextEvents = [...createdEvents, ...eventsRef.current];
          eventsRef.current = nextEvents;
          recentEventDocsRef.current = [...createdEvents, ...recentEventDocsRef.current];
          setEvents(nextEvents);
          return { events: nextEvents };
        },
        onlineSuccessToast: {
          message: `Imported ${valid.length} ${valid.length === 1 ? 'date' : 'dates'} to your calendar`,
          tone: 'success',
        },
        errorFallbackPath: `${householdRoot}/${household.id}/events`,
        errorOperationType: OperationType.CREATE,
      });
      return valid.length;
    },
    [user, household, householdRoot, runResilientMutation]
  );

  const saveWorkRotaDefaults = useCallback(
    async (profileId: string, defaults: WorkShiftDefaults): Promise<void> => {
      if (!user || !household || !PATTERNS.ID.test(profileId)) return;
      const cleanDefaults = sanitizeWorkShiftDefaults(defaults);
      const path = `${householdRoot}/${household.id}/workRotas/${profileId}`;
      const existingCfg = workRotas.find((w) => w.id === profileId);
      const ops: PendingWriteOp[] = [
        existingCfg
          ? {
              kind: 'update',
              path,
              data: {
                defaultShifts: cleanDefaults,
                lastUpdatedStamp: existingCfg.lastUpdatedStamp,
                lastImportedAt: existingCfg.lastImportedAt,
                updatedBy: user.uid,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            }
          : {
              kind: 'set',
              path,
              data: {
                householdId: household.id,
                profileId,
                defaultShifts: cleanDefaults,
                lastUpdatedStamp: '',
                lastImportedAt: '',
                updatedBy: user.uid,
                createdAt: SERVER_TIMESTAMP_SENTINEL,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            },
      ];
      await runResilientMutation({
        label: 'Save default shift hours',
        ops,
        applyOptimistic: () => {
          const nextCfg: WorkRotaConfig = existingCfg
            ? { ...existingCfg, defaultShifts: cleanDefaults, updatedBy: user.uid }
            : {
                id: profileId,
                householdId: household.id,
                profileId,
                defaultShifts: cleanDefaults,
                lastUpdatedStamp: '',
                lastImportedAt: '',
                updatedBy: user.uid,
              };
          const nextRotas = [...workRotasRef.current.filter((w) => w.id !== profileId), nextCfg];
          workRotasRef.current = nextRotas;
          setWorkRotas(nextRotas);
          return { workRotas: nextRotas };
        },
        onlineSuccessToast: { message: 'Saved default shift hours', tone: 'success' },
        errorFallbackPath: path,
        errorOperationType: existingCfg ? OperationType.UPDATE : OperationType.CREATE,
      });
    },
    [user, household, householdRoot, workRotas, runResilientMutation]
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

      const ops: PendingWriteOp[] = [];
      const existingById = new Map(events.map((ev) => [ev.id, ev]));
      const nextEventsMap = new Map(eventsRef.current.map((ev) => [ev.id, ev]));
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
          const updatedEv: FamilyEvent = {
            ...existingMatch,
            title: cleanTitle,
            category: 'work',
            startDate: item.date,
            endDate: item.date,
            allDay: Boolean(item.allDay),
            startTime: cleanStart,
            endTime: cleanEnd,
            memberIds: [params.profileId],
            clinician: '',
            recurrence: 'none',
            recurrenceConfig: null,
            birthYear: null,
            childcareNeeded: false,
            sourceTag,
            sourceUrl: '',
            notes: cleanNotes,
            letterId: '',
            referenceNumber: '',
          };
          nextEventsMap.set(targetId, updatedEv);
          ops.push({
            kind: 'update',
            path: refPath,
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
              isPrivate: Boolean(existingMatch.isPrivate),
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          });
        } else {
          createdEventIds.push(targetId);
          const createdEv: FamilyEvent = {
            id: targetId,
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
            isPrivate: false,
            createdBy: user.uid,
          };
          nextEventsMap.set(targetId, createdEv);
          const { id: _shiftDocId, ...shiftDoc } = createdEv;
          ops.push({
            kind: 'set',
            path: refPath,
            data: {
              ...shiftDoc,
              createdAt: SERVER_TIMESTAMP_SENTINEL,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          });
        }
      }

      for (const rem of toRemove) {
        if (!PATTERNS.ID.test(rem.event.id)) continue;
        overwrittenEvents.push({ ...rem.event });
        nextEventsMap.delete(rem.event.id);
        ops.push({
          kind: 'delete',
          path: `${householdRoot}/${household.id}/events/${rem.event.id}`,
        });
      }

      const existingRotaCfg = workRotas.find((w) => w.id === params.profileId);
      const rotaPath = `${householdRoot}/${household.id}/workRotas/${params.profileId}`;
      const importedIso = new Date().toISOString().slice(0, 40);
      const nextRotaCfg: WorkRotaConfig = {
        id: params.profileId,
        householdId: household.id,
        profileId: params.profileId,
        defaultShifts: cleanDefaults,
        lastUpdatedStamp: cleanStamp || existingRotaCfg?.lastUpdatedStamp || '',
        lastImportedAt: importedIso,
        updatedBy: user.uid,
      };
      if (existingRotaCfg) {
        ops.push({
          kind: 'update',
          path: rotaPath,
          data: {
            defaultShifts: cleanDefaults,
            lastUpdatedStamp: nextRotaCfg.lastUpdatedStamp,
            lastImportedAt: importedIso,
            updatedBy: user.uid,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        });
      } else {
        ops.push({
          kind: 'set',
          path: rotaPath,
          data: {
            householdId: household.id,
            profileId: params.profileId,
            defaultShifts: cleanDefaults,
            lastUpdatedStamp: cleanStamp,
            lastImportedAt: importedIso,
            updatedBy: user.uid,
            createdAt: SERVER_TIMESTAMP_SENTINEL,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        });
      }

      const memberName = profiles.find((p) => p.id === params.profileId)?.name || 'work';
      const parts: string[] = [];
      if (selectedItems.length > 0) {
        parts.push(`synced ${selectedItems.length} ${selectedItems.length === 1 ? 'day' : 'days'}`);
      }
      if (toRemove.length > 0) {
        parts.push(`removed ${toRemove.length}`);
      }

      await runResilientMutation({
        label: `Import ${memberName} work rota`,
        ops,
        applyOptimistic: () => {
          const nextEvents = Array.from(nextEventsMap.values());
          eventsRef.current = nextEvents;
          recentEventDocsRef.current = nextEvents.filter((e) => e.recurrence === 'none');
          setEvents(nextEvents);
          const nextRotas = [...workRotasRef.current.filter((w) => w.id !== params.profileId), nextRotaCfg];
          workRotasRef.current = nextRotas;
          setWorkRotas(nextRotas);
          return { events: nextEvents, workRotas: nextRotas };
        },
        onlineSuccessToast: {
          message:
            parts.length > 0
              ? `${memberName}’s rota: ${parts.join(', ')}`
              : `Updated ${memberName}’s rota settings`,
          tone: 'success',
        },
        errorFallbackPath: `${householdRoot}/${household.id}/events`,
        errorOperationType: OperationType.WRITE,
      });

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
      return { applied: selectedItems.length, removed: toRemove.length };
    },
    [user, household, householdRoot, events, workRotas, profiles, runResilientMutation]
  );

  const undoLastWorkRotaImport = useCallback(async (): Promise<{
    deleted: number;
    restored: number;
  }> => {
    if (!user || !household || !lastWorkRotaUndoSnapshot) {
      return { deleted: 0, restored: 0 };
    }
    const snap = lastWorkRotaUndoSnapshot;
    const ops: PendingWriteOp[] = [];
    const nextEventsMap = new Map(eventsRef.current.map((ev) => [ev.id, ev]));

    for (const id of snap.createdEventIds) {
      if (!PATTERNS.ID.test(id)) continue;
      nextEventsMap.delete(id);
      ops.push({ kind: 'delete', path: `${householdRoot}/${household.id}/events/${id}` });
    }

    const inMemoryIds = new Set(eventsRef.current.map((e) => e.id));
    const missingIds = snap.overwrittenEvents
      .map((prev) => prev.id)
      .filter((id) => PATTERNS.ID.test(id) && !inMemoryIds.has(id));
    const existenceMap = new Map<string, boolean>();
    if (missingIds.length > 0 && !isClientCurrentlyOffline() && !quotaExceededRef.current) {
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
      nextEventsMap.set(prev.id, prev);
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
        isPrivate: Boolean(prev.isPrivate),
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      };
      if (docExists) {
        ops.push({ kind: 'update', path: refPath, data: mutableFields });
      } else {
        ops.push({
          kind: 'set',
          path: refPath,
          data: {
            householdId: household.id,
            ...mutableFields,
            createdBy: user.uid,
            createdAt: SERVER_TIMESTAMP_SENTINEL,
          },
        });
      }
    }

    if (snap.previousRotaConfig && PATTERNS.ID.test(snap.profileId)) {
      ops.push({
        kind: 'update',
        path: `${householdRoot}/${household.id}/workRotas/${snap.profileId}`,
        data: {
          defaultShifts: sanitizeWorkShiftDefaults(snap.previousRotaConfig.defaultShifts),
          lastUpdatedStamp: (snap.previousRotaConfig.lastUpdatedStamp || '').slice(
            0,
            LIMITS.WORK_ROTA_STAMP_MAX
          ),
          lastImportedAt: snap.previousRotaConfig.lastImportedAt || '',
          updatedBy: user.uid,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
      });
    }

    if (ops.length === 0) {
      setLastWorkRotaUndoSnapshot(null);
      return { deleted: 0, restored: 0 };
    }

    const deleted = snap.createdEventIds.length;
    const restored = snap.overwrittenEvents.length;
    await runResilientMutation({
      label: `Undo ${snap.profileName} rota import`,
      ops,
      applyOptimistic: () => {
        const nextEvents = Array.from(nextEventsMap.values());
        eventsRef.current = nextEvents;
        recentEventDocsRef.current = nextEvents.filter((e) => e.recurrence === 'none');
        setEvents(nextEvents);
        const overrides: Partial<HouseholdSnapshot> = { events: nextEvents };
        if (snap.previousRotaConfig) {
          const prevCfg = snap.previousRotaConfig;
          const nextRotas = [...workRotasRef.current.filter((w) => w.id !== snap.profileId), prevCfg];
          workRotasRef.current = nextRotas;
          setWorkRotas(nextRotas);
          overrides.workRotas = nextRotas;
        }
        return overrides;
      },
      onlineSuccessToast: {
        message: `Undid ${snap.profileName}’s last import (${deleted} removed, ${restored} restored)`,
        tone: 'success',
      },
      errorFallbackPath: `${householdRoot}/${household.id}/events`,
      errorOperationType: OperationType.WRITE,
    });
    setLastWorkRotaUndoSnapshot(null);
    return { deleted, restored };
  }, [user, household, householdRoot, lastWorkRotaUndoSnapshot, runResilientMutation]);

  const deleteLastWorkRotaImportBatch = useCallback(async (): Promise<number> => {
    if (!household) return 0;
    const batches = collectWorkImportBatches(events);
    const latest = batches[0];
    if (!latest || latest.eventIds.length === 0) return 0;

    const validIds = latest.eventIds.filter((id) => PATTERNS.ID.test(id));
    if (validIds.length === 0) return 0;
    const ops: PendingWriteOp[] = validIds.map((id) => ({
      kind: 'delete',
      path: `${householdRoot}/${household.id}/events/${id}`,
    }));
    const idSet = new Set(validIds);

    await runResilientMutation({
      label: 'Delete last work rota import',
      ops,
      applyOptimistic: () => {
        const nextEvents = eventsRef.current.filter((ev) => !idSet.has(ev.id));
        eventsRef.current = nextEvents;
        recentEventDocsRef.current = recentEventDocsRef.current.filter((ev) => !idSet.has(ev.id));
        setEvents(nextEvents);
        return { events: nextEvents };
      },
      onlineSuccessToast: {
        message: `Deleted last import (${validIds.length} ${validIds.length === 1 ? 'shift' : 'shifts'})`,
        tone: 'default',
      },
      errorFallbackPath: `${householdRoot}/${household.id}/events`,
      errorOperationType: OperationType.DELETE,
    });
    if (lastWorkRotaUndoSnapshot?.batchId === latest.batchId) {
      setLastWorkRotaUndoSnapshot(null);
    }
    return validIds.length;
  }, [household, householdRoot, events, lastWorkRotaUndoSnapshot, runResilientMutation]);

  const bulkDeleteWorkEvents = useCallback(
    async (eventIds: string[]): Promise<number> => {
      if (!household || eventIds.length === 0) return 0;
      const targetIds = new Set(eventIds.filter((id) => PATTERNS.ID.test(id)));
      const matches = events.filter((ev) => ev.category === 'work' && targetIds.has(ev.id));
      if (matches.length === 0) return 0;

      const ops: PendingWriteOp[] = matches.map((ev) => ({
        kind: 'delete',
        path: `${householdRoot}/${household.id}/events/${ev.id}`,
      }));
      const matchSet = new Set(matches.map((m) => m.id));

      await runResilientMutation({
        label: `Delete ${matches.length} work shifts`,
        ops,
        applyOptimistic: () => {
          const nextEvents = eventsRef.current.filter((ev) => !matchSet.has(ev.id));
          eventsRef.current = nextEvents;
          recentEventDocsRef.current = recentEventDocsRef.current.filter((ev) => !matchSet.has(ev.id));
          setEvents(nextEvents);
          return { events: nextEvents };
        },
        onlineSuccessToast: {
          message: `Deleted ${matches.length} ${matches.length === 1 ? 'work shift' : 'work shifts'}`,
          tone: 'default',
        },
        errorFallbackPath: `${householdRoot}/${household.id}/events`,
        errorOperationType: OperationType.DELETE,
      });
      return matches.length;
    },
    [household, householdRoot, events, runResilientMutation]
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
      const nextEventsMap = new Map(eventsRef.current.map((ev) => [ev.id, ev]));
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

      const ops: PendingWriteOp[] = [];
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
          const reassignedEv: FamilyEvent = {
            ...ev,
            id: newId,
            category: 'work',
            allDay: Boolean(ev.allDay),
            startTime: ev.allDay ? '' : sanitizeTime(ev.startTime, false),
            endTime: ev.allDay ? '' : sanitizeTime(ev.endTime, false),
            memberIds: [targetProfileId],
            clinician: '',
            recurrence: 'none',
            recurrenceConfig: null,
            birthYear: null,
            childcareNeeded: false,
            checklist: sanitizeChecklist(ev.checklist || []),
            sourceUrl: '',
            letterId: '',
            referenceNumber: '',
          };
          nextEventsMap.set(newId, reassignedEv);
          if (targetExists) {
            ops.push({
              kind: 'update',
              path: refPath,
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
                isPrivate: Boolean(ev.isPrivate),
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            });
          } else {
            ops.push({
              kind: 'set',
              path: refPath,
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
                isPrivate: Boolean(ev.isPrivate),
                createdBy: user.uid,
                createdAt: SERVER_TIMESTAMP_SENTINEL,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            });
          }

          if (ev.id !== newId) {
            nextEventsMap.delete(ev.id);
            ops.push({
              kind: 'delete',
              path: `${householdRoot}/${household.id}/events/${ev.id}`,
            });
          }
          moved++;
        } else {
          nextEventsMap.set(ev.id, { ...ev, memberIds: [targetProfileId] });
          ops.push({
            kind: 'update',
            path: `${householdRoot}/${household.id}/events/${ev.id}`,
            data: {
              memberIds: [targetProfileId],
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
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

      const suffix = skipped > 0 ? ` (${skipped} skipped)` : '';
      await runResilientMutation({
        label: `Reassign ${moved} work shifts`,
        ops,
        applyOptimistic: () => {
          const nextEvents = Array.from(nextEventsMap.values());
          eventsRef.current = nextEvents;
          recentEventDocsRef.current = nextEvents.filter((e) => e.recurrence === 'none');
          setEvents(nextEvents);
          return { events: nextEvents };
        },
        onlineSuccessToast: {
          message: `Reassigned ${moved} ${moved === 1 ? 'shift' : 'shifts'} to ${targetProfile.name}${suffix}`,
          tone: 'success',
        },
        errorFallbackPath: `${householdRoot}/${household.id}/events`,
        errorOperationType: OperationType.WRITE,
      });
      return { moved, skipped };
    },
    [user, household, householdRoot, profiles, events, showToast, runResilientMutation]
  );

  const clearWorkRotaForProfile = useCallback(
    async (profileId: string, memberName?: string): Promise<number> => {
      if (!household || !PATTERNS.ID.test(profileId)) return 0;
      const rotaEvents = events.filter(
        (ev) => isWorkRotaEvent(ev) && ev.memberIds.includes(profileId)
      );
      const hasConfig = workRotas.some((w) => w.id === profileId);
      const ops: PendingWriteOp[] = rotaEvents.map((ev) => ({
        kind: 'delete',
        path: `${householdRoot}/${household.id}/events/${ev.id}`,
      }));
      if (hasConfig) {
        ops.push({
          kind: 'delete',
          path: `${householdRoot}/${household.id}/workRotas/${profileId}`,
        });
      }
      if (ops.length === 0) return 0;

      const clearIds = new Set(rotaEvents.map((e) => e.id));
      await runResilientMutation({
        label: `Clear ${memberName || 'work'} rota`,
        ops,
        applyOptimistic: () => {
          const nextEvents = eventsRef.current.filter((ev) => !clearIds.has(ev.id));
          eventsRef.current = nextEvents;
          recentEventDocsRef.current = recentEventDocsRef.current.filter((ev) => !clearIds.has(ev.id));
          setEvents(nextEvents);
          const overrides: Partial<HouseholdSnapshot> = { events: nextEvents };
          if (hasConfig) {
            const nextRotas = workRotasRef.current.filter((w) => w.id !== profileId);
            workRotasRef.current = nextRotas;
            setWorkRotas(nextRotas);
            overrides.workRotas = nextRotas;
          }
          return overrides;
        },
        onlineSuccessToast: {
          message: memberName
            ? `Cleared ${memberName}’s imported rota (${rotaEvents.length} ${rotaEvents.length === 1 ? 'entry' : 'entries'})`
            : `Cleared ${rotaEvents.length} rota ${rotaEvents.length === 1 ? 'entry' : 'entries'}`,
          tone: 'default',
        },
        errorFallbackPath: `${householdRoot}/${household.id}/events`,
        errorOperationType: OperationType.DELETE,
      });
      return rotaEvents.length;
    },
    [household, householdRoot, events, workRotas, runResilientMutation]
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
      const newReminder: ReminderNote = {
        id: rid,
        householdId: household.id,
        title,
        topic: input.topic,
        dueDate,
        pinned: Boolean(input.pinned),
        completed: Boolean(input.completed),
        memberIds: sanitizeMemberIds(input.memberIds),
        notes: input.notes.trim().slice(0, LIMITS.REMINDER_NOTES_MAX),
        recurrence: rec.recurrence,
        recurrenceConfig: parseRecurrenceConfigFromFirestore(rec.recurrenceConfig),
        recurrenceCompleted: 0,
        createdBy: user.uid,
      };
      const { id: _reminderDocId, ...reminderDoc } = newReminder;
      await runResilientMutation({
        label: `Add reminder "${title}"`,
        ops: [
          {
            kind: 'set',
            path,
            data: {
              ...reminderDoc,
              recurrenceConfig: rec.recurrenceConfig,
              createdAt: SERVER_TIMESTAMP_SENTINEL,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          },
        ],
        applyOptimistic: () => {
          const nextReminders = sortRemindersList([
            newReminder,
            ...remindersRef.current.filter((r) => r.id !== rid),
          ]);
          remindersRef.current = nextReminders;
          setReminders(nextReminders);
          return { reminders: nextReminders };
        },
        onlineSuccessToast: { message: input.toastMessage || 'Reminder saved', tone: 'success' },
        errorFallbackPath: path,
        errorOperationType: OperationType.CREATE,
      });
    },
    [user, household, householdRoot, runResilientMutation, sortRemindersList]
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
      const cleanMembers = sanitizeMemberIds(input.memberIds);
      const cleanNotes = input.notes.trim().slice(0, LIMITS.REMINDER_NOTES_MAX);
      const path = `${householdRoot}/${household.id}/reminders/${reminderId}`;

      await runResilientMutation({
        label: `Update reminder "${title}"`,
        ops: [
          {
            kind: 'update',
            path,
            data: {
              title,
              topic: input.topic,
              dueDate,
              pinned: Boolean(input.pinned),
              completed: Boolean(input.completed),
              memberIds: cleanMembers,
              notes: cleanNotes,
              recurrence: rec.recurrence,
              recurrenceConfig: rec.recurrenceConfig,
              recurrenceCompleted: nextCompletedCount,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          },
        ],
        applyOptimistic: () => {
          const parsedCfg = parseRecurrenceConfigFromFirestore(rec.recurrenceConfig);
          const nextReminders = sortRemindersList(
            remindersRef.current.map((r) =>
              r.id === reminderId
                ? {
                    ...r,
                    title,
                    topic: input.topic,
                    dueDate,
                    pinned: Boolean(input.pinned),
                    completed: Boolean(input.completed),
                    memberIds: cleanMembers,
                    notes: cleanNotes,
                    recurrence: rec.recurrence,
                    recurrenceConfig: parsedCfg,
                    recurrenceCompleted: nextCompletedCount,
                  }
                : r
            )
          );
          remindersRef.current = nextReminders;
          setReminders(nextReminders);
          return { reminders: nextReminders };
        },
        onlineSuccessToast: { message: input.toastMessage || 'Reminder updated', tone: 'success' },
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
    },
    [household, householdRoot, reminders, runResilientMutation, sortRemindersList]
  );

  const toggleReminderComplete = useCallback(
    async (reminder: ReminderNote) => {
      if (!household) return;
      const path = `${householdRoot}/${household.id}/reminders/${reminder.id}`;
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
          await runResilientMutation({
            label: `Complete "${reminder.title}"`,
            ops: [
              {
                kind: 'update',
                path,
                data: {
                  dueDate: step.nextDueDate,
                  completed: false,
                  recurrenceCompleted: step.nextCompletedCount,
                  updatedAt: SERVER_TIMESTAMP_SENTINEL,
                },
              },
            ],
            applyOptimistic: () => {
              const nextReminders = sortRemindersList(
                remindersRef.current.map((r) =>
                  r.id === reminder.id
                    ? {
                        ...r,
                        dueDate: step.nextDueDate,
                        completed: false,
                        recurrenceCompleted: step.nextCompletedCount,
                      }
                    : r
                )
              );
              remindersRef.current = nextReminders;
              setReminders(nextReminders);
              return { reminders: nextReminders };
            },
            onlineSuccessToast: { message: step.message, tone: 'success' },
            errorFallbackPath: path,
            errorOperationType: OperationType.UPDATE,
          });
          return;
        }
        await runResilientMutation({
          label: `Complete "${reminder.title}"`,
          ops: [
            {
              kind: 'update',
              path,
              data: {
                completed: true,
                recurrenceCompleted: step.nextCompletedCount,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            },
          ],
          applyOptimistic: () => {
            const nextReminders = sortRemindersList(
              remindersRef.current.map((r) =>
                r.id === reminder.id
                  ? {
                      ...r,
                      completed: true,
                      recurrenceCompleted: step.nextCompletedCount,
                    }
                  : r
              )
            );
            remindersRef.current = nextReminders;
            setReminders(nextReminders);
            return { reminders: nextReminders };
          },
          onlineSuccessToast: { message: step.message, tone: 'success' },
          errorFallbackPath: path,
          errorOperationType: OperationType.UPDATE,
        });
        return;
      }

      const nextCompleted = !reminder.completed;
      await runResilientMutation({
        label: `Toggle "${reminder.title}"`,
        ops: [
          {
            kind: 'update',
            path,
            data: {
              completed: nextCompleted,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          },
        ],
        applyOptimistic: () => {
          const nextReminders = sortRemindersList(
            remindersRef.current.map((r) =>
              r.id === reminder.id ? { ...r, completed: nextCompleted } : r
            )
          );
          remindersRef.current = nextReminders;
          setReminders(nextReminders);
          return { reminders: nextReminders };
        },
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
    },
    [household, householdRoot, profiles, events, publicBankHolidays, runResilientMutation, sortRemindersList]
  );

  const toggleReminderPin = useCallback(
    async (reminder: ReminderNote) => {
      if (!household) return;
      const path = `${householdRoot}/${household.id}/reminders/${reminder.id}`;
      const nextPinned = !reminder.pinned;
      await runResilientMutation({
        label: `Pin "${reminder.title}"`,
        ops: [
          {
            kind: 'update',
            path,
            data: {
              pinned: nextPinned,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          },
        ],
        applyOptimistic: () => {
          const nextReminders = sortRemindersList(
            remindersRef.current.map((r) =>
              r.id === reminder.id ? { ...r, pinned: nextPinned } : r
            )
          );
          remindersRef.current = nextReminders;
          setReminders(nextReminders);
          return { reminders: nextReminders };
        },
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
    },
    [household, householdRoot, runResilientMutation, sortRemindersList]
  );

  const deleteReminder = useCallback(
    async (reminderId: string) => {
      if (!household) return;
      const path = `${householdRoot}/${household.id}/reminders/${reminderId}`;
      await runResilientMutation({
        label: 'Delete reminder',
        ops: [{ kind: 'delete', path }],
        applyOptimistic: () => {
          const nextReminders = remindersRef.current.filter((r) => r.id !== reminderId);
          remindersRef.current = nextReminders;
          setReminders(nextReminders);
          return { reminders: nextReminders };
        },
        onlineSuccessToast: { message: 'Reminder deleted', tone: 'default' },
        errorFallbackPath: path,
        errorOperationType: OperationType.DELETE,
      });
    },
    [household, householdRoot, runResilientMutation]
  );

  const saveTodoList = useCallback(
    async (input: TodoListDraftInput): Promise<TodoList | null> => {
      if (!user || !household) return null;
      const name = input.name.replace(/\s+/g, ' ').trim().slice(0, TODO_LIST_NAME_MAX);
      if (!name) throw new Error('Enter a list name.');
      const listId =
        input.id && PATTERNS.ID.test(input.id) && input.id.startsWith(TODO_LIST_ID_PREFIX)
          ? input.id
          : makeTodoListId();
      const existingDoc = remindersRef.current.find((r) => r.id === listId);
      const currentLists = parseTodoLists(remindersRef.current);
      const existingList = currentLists.find((l) => l.id === listId);
      const order =
        typeof input.order === 'number' && Number.isFinite(input.order)
          ? input.order
          : existingList && !existingList.isVirtualDefault
            ? existingList.order
            : currentLists.reduce((max, l) => Math.max(max, l.order), -1) + 1;
      const isPrivate = Boolean(input.isPrivate);
      const notes = serializeTodoListMeta(input.color, order, isPrivate);
      const path = `${householdRoot}/${household.id}/reminders/${listId}`;

      const nextDoc: ReminderNote = {
        id: listId,
        householdId: household.id,
        title: name,
        topic: 'other',
        dueDate: '',
        pinned: false,
        completed: false,
        memberIds: [],
        notes,
        recurrence: 'none',
        recurrenceConfig: null,
        recurrenceCompleted: 0,
        createdBy: existingDoc?.createdBy || user.uid,
      };
      const { id: _docId, ...docPayload } = nextDoc;
      const ops: PendingWriteOp[] = [
        existingDoc
          ? {
              kind: 'update',
              path,
              data: {
                title: name,
                topic: 'other',
                dueDate: '',
                pinned: false,
                completed: false,
                memberIds: [],
                notes,
                recurrence: 'none',
                recurrenceConfig: null,
                recurrenceCompleted: 0,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            }
          : {
              kind: 'set',
              path,
              data: {
                ...docPayload,
                createdAt: SERVER_TIMESTAMP_SENTINEL,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            },
      ];

      await runResilientMutation({
        label: existingDoc ? `Update list "${name}"` : `Create list "${name}"`,
        ops,
        applyOptimistic: () => {
          const nextReminders = sortRemindersList([
            nextDoc,
            ...remindersRef.current.filter((r) => r.id !== listId),
          ]);
          remindersRef.current = nextReminders;
          setReminders(nextReminders);
          return { reminders: nextReminders };
        },
        onlineSuccessToast: {
          message: existingDoc ? `Updated "${name}"` : `Created "${name}"`,
          tone: 'success',
        },
        errorFallbackPath: path,
        errorOperationType: existingDoc ? OperationType.UPDATE : OperationType.CREATE,
      });

      return { id: listId, name, color: input.color, order, isPrivate };
    },
    [user, household, householdRoot, runResilientMutation, sortRemindersList]
  );

  const deleteTodoList = useCallback(
    async (listId: string) => {
      if (!household) return;
      const allCards = parseTodoCards(remindersRef.current);
      const cardsInList = allCards.filter((c) => c.listId === listId);
      const hasListDoc = remindersRef.current.some((r) => r.id === listId);
      const idsToDelete = [
        ...(hasListDoc ? [listId] : []),
        ...cardsInList.map((c) => c.id),
      ];
      if (idsToDelete.length === 0) return;
      const idSet = new Set(idsToDelete);
      const basePath = `${householdRoot}/${household.id}/reminders`;
      const ops: PendingWriteOp[] = idsToDelete.map((docId) => ({
        kind: 'delete',
        path: `${basePath}/${docId}`,
      }));

      await runResilientMutation({
        label: 'Delete to-do list',
        ops,
        applyOptimistic: () => {
          const nextReminders = remindersRef.current.filter((r) => !idSet.has(r.id));
          remindersRef.current = nextReminders;
          setReminders(nextReminders);
          return { reminders: nextReminders };
        },
        onlineSuccessToast: { message: 'List deleted', tone: 'default' },
        errorFallbackPath: basePath,
        errorOperationType: OperationType.DELETE,
      });
    },
    [household, householdRoot, runResilientMutation]
  );

  const saveTodoCard = useCallback(
    async (input: TodoCardDraftInput): Promise<TodoCard | null> => {
      if (!user || !household) return null;
      const cleanItems = input.kind === 'checklist' ? sanitizeTodoCheckItems(input.items) : [];
      const cleanBody = input.kind === 'note' ? input.body.trim() : '';
      const rawTitle = input.title.replace(/\s+/g, ' ').trim();
      const title = (
        rawTitle ||
        (input.kind === 'note' ? cleanBody.split('\n')[0]?.slice(0, 60) : 'Checklist') ||
        'Untitled'
      ).slice(0, LIMITS.REMINDER_TITLE_MAX);
      const safeListId = PATTERNS.ID.test(input.listId) ? input.listId : DEFAULT_TODO_LIST_ID;
      const serialized = serializeTodoCardMeta({
        listId: safeListId,
        kind: input.kind,
        tint: input.tint,
        body: cleanBody,
        items: cleanItems,
      });
      if (!serialized.ok) {
        showToast(serialized.error, 'error');
        throw new Error(serialized.error);
      }

      const cardId =
        input.id && PATTERNS.ID.test(input.id) && input.id.startsWith('todoc_')
          ? input.id
          : makeTodoCardId();
      const existingDoc = remindersRef.current.find((r) => r.id === cardId);
      const basePath = `${householdRoot}/${household.id}/reminders`;
      const path = `${basePath}/${cardId}`;
      const allDone =
        input.kind === 'checklist' &&
        cleanItems.length > 0 &&
        cleanItems.every((it) => it.done);

      const nextDoc: ReminderNote = {
        id: cardId,
        householdId: household.id,
        title,
        topic: 'other',
        dueDate: '',
        pinned: Boolean(input.pinned),
        completed: allDone,
        memberIds: [],
        notes: serialized.notes,
        recurrence: 'none',
        recurrenceConfig: null,
        recurrenceCompleted: 0,
        createdBy: existingDoc?.createdBy || user.uid,
      };
      const { id: _cardDocId, ...cardPayload } = nextDoc;

      const ops: PendingWriteOp[] = [];
      let virtualGeneralDoc: ReminderNote | null = null;
      const hasAnyPersistedList = remindersRef.current.some((r) =>
        r.id.startsWith(TODO_LIST_ID_PREFIX)
      );
      if (!hasAnyPersistedList && safeListId === DEFAULT_TODO_LIST_ID) {
        virtualGeneralDoc = {
          id: DEFAULT_TODO_LIST_ID,
          householdId: household.id,
          title: 'General',
          topic: 'other',
          dueDate: '',
          pinned: false,
          completed: false,
          memberIds: [],
          notes: serializeTodoListMeta('blue', 0),
          recurrence: 'none',
          recurrenceConfig: null,
          recurrenceCompleted: 0,
          createdBy: user.uid,
        };
        const { id: _listId, ...listPayload } = virtualGeneralDoc;
        ops.push({
          kind: 'set',
          path: `${basePath}/${DEFAULT_TODO_LIST_ID}`,
          data: {
            ...listPayload,
            createdAt: SERVER_TIMESTAMP_SENTINEL,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        });
      }

      ops.push(
        existingDoc
          ? {
              kind: 'update',
              path,
              data: {
                title,
                topic: 'other',
                dueDate: '',
                pinned: Boolean(input.pinned),
                completed: allDone,
                memberIds: [],
                notes: serialized.notes,
                recurrence: 'none',
                recurrenceConfig: null,
                recurrenceCompleted: 0,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            }
          : {
              kind: 'set',
              path,
              data: {
                ...cardPayload,
                createdAt: SERVER_TIMESTAMP_SENTINEL,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
            }
      );

      await runResilientMutation({
        label: existingDoc ? `Update "${title}"` : `Add "${title}"`,
        ops,
        applyOptimistic: () => {
          const filtered = remindersRef.current.filter(
            (r) => r.id !== cardId && (!virtualGeneralDoc || r.id !== DEFAULT_TODO_LIST_ID)
          );
          const nextReminders = sortRemindersList([
            nextDoc,
            ...(virtualGeneralDoc ? [virtualGeneralDoc] : []),
            ...filtered,
          ]);
          remindersRef.current = nextReminders;
          setReminders(nextReminders);
          return { reminders: nextReminders };
        },
        errorFallbackPath: path,
        errorOperationType: existingDoc ? OperationType.UPDATE : OperationType.CREATE,
      });

      return {
        id: cardId,
        listId: safeListId,
        title,
        kind: input.kind,
        tint: input.tint,
        pinned: Boolean(input.pinned),
        items: cleanItems,
        body: cleanBody,
      };
    },
    [user, household, householdRoot, runResilientMutation, sortRemindersList, showToast]
  );

  const toggleTodoCardPin = useCallback(
    async (card: TodoCard) => {
      if (!household) return;
      const path = `${householdRoot}/${household.id}/reminders/${card.id}`;
      const nextPinned = !card.pinned;
      await runResilientMutation({
        label: nextPinned ? `Pin "${card.title}"` : `Unpin "${card.title}"`,
        ops: [
          {
            kind: 'update',
            path,
            data: {
              pinned: nextPinned,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          },
        ],
        applyOptimistic: () => {
          const nextReminders = sortRemindersList(
            remindersRef.current.map((r) =>
              r.id === card.id ? { ...r, pinned: nextPinned } : r
            )
          );
          remindersRef.current = nextReminders;
          setReminders(nextReminders);
          return { reminders: nextReminders };
        },
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
    },
    [household, householdRoot, runResilientMutation, sortRemindersList]
  );

  const deleteTodoCard = useCallback(
    async (cardId: string) => {
      if (!household) return;
      const path = `${householdRoot}/${household.id}/reminders/${cardId}`;
      await runResilientMutation({
        label: 'Delete card',
        ops: [{ kind: 'delete', path }],
        applyOptimistic: () => {
          const nextReminders = remindersRef.current.filter((r) => r.id !== cardId);
          remindersRef.current = nextReminders;
          setReminders(nextReminders);
          return { reminders: nextReminders };
        },
        onlineSuccessToast: { message: 'Card deleted', tone: 'default' },
        errorFallbackPath: path,
        errorOperationType: OperationType.DELETE,
      });
    },
    [household, householdRoot, runResilientMutation]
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

  const LETTERS_PAGE_SIZE = 20;

  const loadMoreEvents = useCallback(() => {
    setEventsLimit((curr) => curr + 250);
  }, []);

  const loadLetters = useCallback(
    async (force = false) => {
      if (!household) return;
      if (quotaExceededRef.current || isClientCurrentlyOffline()) {
        if (force && lettersRef.current.length > 0) {
          showToastRef.current('Showing cached letter details while cloud sync is paused.', 'default');
        }
        setLettersLoaded(true);
        return;
      }

      // Incremental delta check when snapshot-hydrated letters exist and we haven't delta-checked this session
      if (!force && lettersSyncedAtRef.current && lettersRef.current.length > 0) {
        if (deltaCheckedSessionRef.current === household.id && lettersLoaded) {
          return;
        }
        deltaCheckedSessionRef.current = household.id;
        setLettersLoading(true);
        const path = `${householdRoot}/${household.id}/letters`;
        const sinceTs = Timestamp.fromMillis(Math.max(0, lettersSyncedAtRef.current - 10_000));
        const deltaQ = query(
          collection(db, path),
          where('updatedAt', '>', sinceTs),
          limit(LETTERS_PAGE_SIZE)
        );
        try {
          const snap = await getDocs(deltaQ);
          if (!snap.empty) {
            const incoming = snap.docs.map((d) =>
              mapLetterDoc(d.id, d.data() as Record<string, unknown>, household.id)
            );
            const merged = new Map<string, AppointmentLetter>();
            for (const existing of lettersRef.current) {
              merged.set(existing.id, existing);
            }
            for (const fresh of incoming) {
              merged.set(fresh.id, fresh);
              letterCacheRef.current.set(fresh.id, fresh);
            }
            const nextList = sortLettersByDate(Array.from(merged.values()));
            lettersRef.current = nextList;
            setLetters(nextList);
            persistLetterOfflineStats(household.id, nextList);
          }
          const syncedAt = Date.now();
          lettersSyncedAtRef.current = syncedAt;
          setLettersLoaded(true);
          persistSnapshotNow({ lettersSyncedAt: syncedAt });
        } catch (error) {
          if (isFirestoreQuotaError(error)) {
            enterQuotaCachedMode();
          }
          setLettersLoaded(true);
        } finally {
          setLettersLoading(false);
        }
        return;
      }

      if (lettersLoaded && !force && deltaCheckedSessionRef.current === household.id) return;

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
        lettersRef.current = list;
        setLetters(list);
        setLettersLoaded(true);
        deltaCheckedSessionRef.current = household.id;
        const syncedAt = Date.now();
        lettersSyncedAtRef.current = syncedAt;
        persistLetterOfflineStats(household.id, list);
        persistSnapshotNow({ letterMetadata: list, lettersSyncedAt: syncedAt });
      } catch (error) {
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          setLettersLoaded(true);
          return;
        }
        if (isClientCurrentlyOffline()) {
          setLettersLoaded(true);
          return;
        }
        handleFirestoreError(error, OperationType.LIST, path);
      } finally {
        setLettersLoading(false);
      }
    },
    [
      household,
      householdRoot,
      lettersLoaded,
      mapLetterDoc,
      persistLetterOfflineStats,
      persistSnapshotNow,
      enterQuotaCachedMode,
    ]
  );

  const loadMoreLetters = useCallback(async () => {
    if (!household || !lettersHasMore || lettersLoadingMore || !lastLetterDocRef.current) return;
    if (quotaExceededRef.current) {
      showToastRef.current('Loading older scans is paused until daily cloud sync resumes.', 'default');
      return;
    }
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
        lettersRef.current = sorted;
        persistLetterOfflineStats(household.id, sorted);
        return sorted;
      });
    } catch (error) {
      if (isFirestoreQuotaError(error)) {
        enterQuotaCachedMode();
        return;
      }
      if (!isClientCurrentlyOffline()) {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    } finally {
      setLettersLoadingMore(false);
    }
  }, [
    household,
    householdRoot,
    lettersHasMore,
    lettersLoadingMore,
    mapLetterDoc,
    persistLetterOfflineStats,
    enterQuotaCachedMode,
  ]);

  const getLetterById = useCallback(
    async (letterId: string): Promise<AppointmentLetter | null> => {
      if (!household || !letterId || !PATTERNS.ID.test(letterId)) return null;
      const cached =
        letterCacheRef.current.get(letterId) ||
        lettersRef.current.find((l) => l.id === letterId) ||
        null;
      const hasFullScan = Boolean(cached && isSafeJpegDataUrl(cached.imageDataUrl));
      if (
        cached &&
        cached.householdId === household.id &&
        (hasFullScan || quotaExceededRef.current || isClientCurrentlyOffline())
      ) {
        return cached;
      }
      const path = `${householdRoot}/${household.id}/letters/${letterId}`;
      const ref = doc(db, path);
      try {
        const snap = isClientCurrentlyOffline()
          ? await getDocFromCache(ref).catch(() => getDoc(ref))
          : await getDoc(ref).catch(() => getDocFromCache(ref));
        if (!snap.exists()) return cached;
        const mapped = mapLetterDoc(snap.id, snap.data() as Record<string, unknown>, household.id);
        letterCacheRef.current.set(mapped.id, mapped);
        return mapped;
      } catch (error) {
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          return cached;
        }
        if (isClientCurrentlyOffline()) return cached;
        handleFirestoreError(error, OperationType.GET, path);
        return cached;
      }
    },
    [household, householdRoot, mapLetterDoc, enterQuotaCachedMode]
  );

  const getLetterPages = useCallback(
    async (letterId: string, force = false): Promise<AppointmentLetterPage[]> => {
      if (!household || !letterId || !PATTERNS.ID.test(letterId)) return [];
      const cached = letterPagesCacheRef.current.get(letterId);
      if (
        cached &&
        cached.every((p) => p.householdId === household.id) &&
        (!force || quotaExceededRef.current || isClientCurrentlyOffline())
      ) {
        return cached;
      }
      if (quotaExceededRef.current) {
        return cached ?? [];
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
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          return cached ?? [];
        }
        if (isClientCurrentlyOffline()) return cached ?? [];
        handleFirestoreError(error, OperationType.LIST, path);
        return [];
      }
    },
    [household, householdRoot, mapLetterPageDoc, letters, persistLetterOfflineStats, enterQuotaCachedMode]
  );

  const downloadAllLettersForOffline: FamilyContextValue['downloadAllLettersForOffline'] = useCallback(
    async (opts) => {
      if (!household) {
        return { total: 0, completed: 0, pagesCached: 0, cancelled: false, failed: 0 };
      }
      if (isClientCurrentlyOffline() || quotaExceededRef.current) {
        throw new Error(
          quotaExceededRef.current
            ? 'Downloading full letter scans is paused until daily cloud sync resumes.'
            : 'Connect to the internet first to download letters for offline viewing.'
        );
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
        lettersRef.current = list;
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
            if (isFirestoreQuotaError(err)) {
              enterQuotaCachedMode();
              persistLetterOfflineStats(household.id, list);
              throw new Error('Daily cloud sync limit reached — try downloading remaining scans after sync resumes.');
            }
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
    [
      household,
      householdRoot,
      letters,
      lettersLoaded,
      lettersHasMore,
      mapLetterDoc,
      getLetterPages,
      persistLetterOfflineStats,
      enterQuotaCachedMode,
    ]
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
      if (quotaExceededRef.current) {
        throw new Error('Uploading scanned letter images is paused while daily cloud sync limit is reached.');
      }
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
        recurrence: isBirthdayCategory(eventInput.category) ? 'yearly' : eventInput.recurrence,
        recurrenceConfig:
          isBirthdayCategory(eventInput.category)
            ? null
            : sanitizeRecurrenceForFirestore(eventInput.recurrence, eventInput.recurrenceConfig).recurrenceConfig,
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
        isPrivate: Boolean(eventInput.isPrivate),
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
          onQuotaExceeded: () => enterQuotaCachedMode(),
        });
        if (res.queuedQuota) {
          throw new Error('Daily cloud sync limit reached — please retry saving this scanned letter once sync resumes.');
        }
        const savedLetter: AppointmentLetter = { id: lid, ...letterCore };
        letterCacheRef.current.set(lid, savedLetter);
        letterPagesCacheRef.current.set(lid, savedExtraPages);
        setLetters((prev) => {
          const next = sortLettersByDate([savedLetter, ...prev.filter((x) => x.id !== lid)]);
          lettersRef.current = next;
          persistLetterOfflineStats(household.id, next);
          return next;
        });
        showToast(
          res.queuedOffline ? OFFLINE_SAVED_TOAST : `Saved "${title}" with scanned letter`,
          res.queuedOffline ? 'default' : 'success'
        );
        return { eventId: eid, letterId: lid };
      } catch (error) {
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          throw new Error(
            formatFirestoreUserError(error, 'Daily cloud sync limit reached — cannot upload new scan images right now.')
          );
        }
        handleFirestoreError(error, OperationType.CREATE, `${householdRoot}/${household.id}/letters/${lid}`);
      }
    },
    [user, household, householdRoot, queueExtraLetterPages, persistLetterOfflineStats, enterQuotaCachedMode, showToast]
  );

  const attachLetterToEvent = useCallback(
    async (eventId: string, letterInput: LetterDraftInput) => {
      if (!user || !household) throw new Error('Sign in required.');
      if (quotaExceededRef.current) {
        throw new Error('Uploading scanned letter images is paused while daily cloud sync limit is reached.');
      }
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
          onQuotaExceeded: () => enterQuotaCachedMode(),
        });
        if (res.queuedQuota) {
          throw new Error('Daily cloud sync limit reached — please retry attaching this scanned letter once sync resumes.');
        }
        const savedLetter: AppointmentLetter = { id: lid, ...letterCore };
        letterCacheRef.current.set(lid, savedLetter);
        letterPagesCacheRef.current.set(lid, savedExtraPages);
        setLetters((prev) => {
          const next = sortLettersByDate([savedLetter, ...prev.filter((x) => x.id !== lid)]);
          lettersRef.current = next;
          persistLetterOfflineStats(household.id, next);
          return next;
        });
        showToast(
          res.queuedOffline ? OFFLINE_SAVED_TOAST : 'Attached scanned letter to appointment',
          res.queuedOffline ? 'default' : 'success'
        );
        return lid;
      } catch (error) {
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          throw new Error(
            formatFirestoreUserError(error, 'Daily cloud sync limit reached — cannot upload new scan images right now.')
          );
        }
        handleFirestoreError(error, OperationType.CREATE, `${householdRoot}/${household.id}/letters/${lid}`);
      }
    },
    [user, household, householdRoot, queueExtraLetterPages, persistLetterOfflineStats, enterQuotaCachedMode, showToast]
  );

  const saveLetterOnly = useCallback(
    async (letterInput: LetterDraftInput) => {
      if (!user || !household) throw new Error('Sign in required.');
      if (quotaExceededRef.current) {
        throw new Error('Uploading scanned letter images is paused while daily cloud sync limit is reached.');
      }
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
          onQuotaExceeded: () => enterQuotaCachedMode(),
        });
        if (res.queuedQuota) {
          throw new Error('Daily cloud sync limit reached — please retry archiving this scanned letter once sync resumes.');
        }
        const savedLetter: AppointmentLetter = { id: lid, ...letterCore };
        letterCacheRef.current.set(lid, savedLetter);
        letterPagesCacheRef.current.set(lid, savedExtraPages);
        setLetters((prev) => {
          const next = sortLettersByDate([savedLetter, ...prev.filter((x) => x.id !== lid)]);
          lettersRef.current = next;
          persistLetterOfflineStats(household.id, next);
          return next;
        });
        showToast(
          res.queuedOffline ? OFFLINE_SAVED_TOAST : 'Saved letter copy to archive',
          res.queuedOffline ? 'default' : 'success'
        );
        return lid;
      } catch (error) {
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          throw new Error(
            formatFirestoreUserError(error, 'Daily cloud sync limit reached — cannot upload new scan images right now.')
          );
        }
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [user, household, householdRoot, queueExtraLetterPages, persistLetterOfflineStats, enterQuotaCachedMode, showToast]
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
      if (quotaExceededRef.current) {
        throw new Error('Adding new scan pages is paused while daily cloud sync limit is reached.');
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
          onQuotaExceeded: () => enterQuotaCachedMode(),
        });
        if (res.queuedQuota) {
          throw new Error('Daily cloud sync limit reached — try adding pages again after sync resumes.');
        }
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
          lettersRef.current = next;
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
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          throw new Error(formatFirestoreUserError(error, 'Daily cloud sync limit reached.'));
        }
        handleFirestoreError(error, OperationType.UPDATE, parentPath);
        return null;
      }
    },
    [
      user,
      household,
      householdRoot,
      letters,
      getLetterById,
      getLetterPages,
      queueExtraLetterPages,
      persistLetterOfflineStats,
      enterQuotaCachedMode,
      showToast,
    ]
  );

  const removeLetterPage = useCallback(
    async (
      letterId: string,
      pageId: string
    ): Promise<{ pages: AppointmentLetterPage[]; letter: AppointmentLetter } | null> => {
      if (!user || !household || !PATTERNS.ID.test(letterId) || !PATTERNS.ID.test(pageId)) {
        return null;
      }
      if (quotaExceededRef.current) {
        showToastRef.current('Removing scan pages is paused while daily cloud sync limit is reached.', 'default');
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
          onQuotaExceeded: () => enterQuotaCachedMode(),
        });
        if (res.queuedQuota) {
          showToastRef.current('Removing scan pages is paused while daily cloud sync limit is reached.', 'default');
          return null;
        }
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
          lettersRef.current = next;
          persistLetterOfflineStats(household.id, next);
          return next;
        });
        showToast(res.queuedOffline ? OFFLINE_SAVED_TOAST : 'Removed page from letter');
        return { pages: remaining, letter: updatedLetter };
      } catch (error) {
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          return null;
        }
        handleFirestoreError(error, OperationType.DELETE, parentPath);
        return null;
      }
    },
    [
      user,
      household,
      householdRoot,
      letters,
      getLetterById,
      getLetterPages,
      persistLetterOfflineStats,
      enterQuotaCachedMode,
      showToast,
    ]
  );

  const updateLetter = useCallback(
    async (letterId: string, patch: LetterMetadataPatch): Promise<AppointmentLetter | null> => {
      if (!user || !household || !PATTERNS.ID.test(letterId)) return null;
      const existing =
        letters.find((l) => l.id === letterId) ||
        letterCacheRef.current.get(letterId) ||
        lettersRef.current.find((l) => l.id === letterId) ||
        null;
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

      const cleanPatient = patch.patientName.trim().slice(0, LIMITS.LETTER_PATIENT_MAX);
      const cleanHospital = patch.hospital.trim().slice(0, LIMITS.LETTER_HOSPITAL_MAX);
      const cleanDept = patch.department.trim().slice(0, LIMITS.LETTER_DEPARTMENT_MAX);
      const cleanRef = patch.referenceNumber.trim().slice(0, LIMITS.LETTER_REFERENCE_MAX);
      const cleanPhone = patch.contactPhone.trim().slice(0, LIMITS.LETTER_PHONE_MAX);
      const cleanSummary = patch.extractedSummary.trim().slice(0, LIMITS.LETTER_SUMMARY_MAX);

      const updated: AppointmentLetter = {
        ...existing,
        title: cleanTitle,
        patientName: cleanPatient,
        hospital: cleanHospital,
        department: cleanDept,
        appointmentDate: cleanApptDate,
        letterDate: cleanLetterDate,
        letterCategory: cleanCategory,
        referenceNumber: cleanRef,
        contactPhone: cleanPhone,
        extractedSummary: cleanSummary,
      };
      const path = `${householdRoot}/${household.id}/letters/${letterId}`;

      await runResilientMutation({
        label: `Update "${cleanTitle}"`,
        ops: [
          {
            kind: 'update',
            path,
            data: {
              title: cleanTitle,
              patientName: cleanPatient,
              hospital: cleanHospital,
              department: cleanDept,
              appointmentDate: cleanApptDate,
              letterDate: cleanLetterDate,
              letterCategory: cleanCategory,
              referenceNumber: cleanRef,
              contactPhone: cleanPhone,
              extractedSummary: cleanSummary,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          },
        ],
        applyOptimistic: () => {
          letterCacheRef.current.set(letterId, updated);
          const nextLetters = sortLettersByDate(
            lettersRef.current.some((x) => x.id === letterId)
              ? lettersRef.current.map((x) => (x.id === letterId ? updated : x))
              : [updated, ...lettersRef.current]
          );
          lettersRef.current = nextLetters;
          setLetters(nextLetters);
          return { letterMetadata: nextLetters };
        },
        onlineSuccessToast: { message: 'Letter details updated', tone: 'success' },
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
      return updated;
    },
    [user, household, householdRoot, letters, runResilientMutation]
  );

  const deleteLetter = useCallback(
    async (letterId: string, linkedEventId?: string) => {
      if (!household || !PATTERNS.ID.test(letterId)) return;
      const ops: PendingWriteOp[] = [
        { kind: 'delete', path: `${householdRoot}/${household.id}/letters/${letterId}` },
      ];

      const cachedPages = letterPagesCacheRef.current.get(letterId);
      if (cachedPages && cachedPages.length > 0) {
        for (const p of cachedPages) {
          ops.push({
            kind: 'delete',
            path: `${householdRoot}/${household.id}/letterPages/${p.id}`,
          });
        }
      } else if (!quotaExceededRef.current && !isClientCurrentlyOffline()) {
        try {
          const pagesQuery = query(
            collection(db, `${householdRoot}/${household.id}/letterPages`),
            where('householdId', '==', household.id),
            where('letterId', '==', letterId),
            limit(LIMITS.LETTER_STORED_PAGES_MAX)
          );
          const pagesSnap = await getDocs(pagesQuery);
          for (const pDoc of pagesSnap.docs) {
            ops.push({
              kind: 'delete',
              path: `${householdRoot}/${household.id}/letterPages/${pDoc.id}`,
            });
          }
        } catch {
          // Ignore page query failure so parent letter deletion still completes
        }
      }

      const targetEventId =
        linkedEventId ||
        events.find((e) => e.letterId === letterId)?.id ||
        '';
      const hasLinkedEvent = Boolean(targetEventId && events.some((e) => e.id === targetEventId));
      if (hasLinkedEvent) {
        ops.push({
          kind: 'update',
          path: `${householdRoot}/${household.id}/events/${targetEventId}`,
          data: {
            letterId: '',
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        });
      }

      const letterPath = `${householdRoot}/${household.id}/letters/${letterId}`;
      await runResilientMutation({
        label: 'Delete scanned letter',
        ops,
        applyOptimistic: () => {
          letterCacheRef.current.delete(letterId);
          letterPagesCacheRef.current.delete(letterId);
          const nextLetters = lettersRef.current.filter((l) => l.id !== letterId);
          lettersRef.current = nextLetters;
          setLetters(nextLetters);
          persistLetterOfflineStats(household.id, nextLetters);

          const overrides: Partial<HouseholdSnapshot> = { letterMetadata: nextLetters };
          if (hasLinkedEvent) {
            const nextEvents = eventsRef.current.map((ev) =>
              ev.id === targetEventId ? { ...ev, letterId: '' } : ev
            );
            eventsRef.current = nextEvents;
            setEvents(nextEvents);
            overrides.events = nextEvents;
          }
          return overrides;
        },
        onlineSuccessToast: { message: 'Scanned letter deleted', tone: 'default' },
        errorFallbackPath: letterPath,
        errorOperationType: OperationType.DELETE,
      });
    },
    [household, householdRoot, events, persistLetterOfflineStats, runResilientMutation]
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
      const path = `${householdRoot}/${household.id}/timetables/${tid}`;
      const ops: PendingWriteOp[] = [
        {
          kind: 'set',
          path,
          data: {
            householdId: household.id,
            ...core,
            createdBy: user.uid,
            createdAt: SERVER_TIMESTAMP_SENTINEL,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        },
      ];
      const nextItem: SchoolTimetable = {
        id: tid,
        householdId: household.id,
        ...core,
        createdBy: user.uid,
      };
      await runResilientMutation({
        label: `Save timetable "${core.label || 'Timetable'}"`,
        ops,
        applyOptimistic: () => {
          const nextTimetables = [...timetablesRef.current, nextItem];
          timetablesRef.current = nextTimetables;
          setTimetables(nextTimetables);
          return { timetables: nextTimetables };
        },
        onlineSuccessToast: { message: input.toastMessage || 'Timetable saved', tone: 'success' },
        errorFallbackPath: path,
        errorOperationType: OperationType.CREATE,
      });
      return tid;
    },
    [user, household, householdRoot, buildSanitizedTimetableCore, runResilientMutation]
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
      const existing = timetablesRef.current.find((t) => t.id === timetableId);
      const hasActiveShare = Boolean(
        existing?.shareToken && PATTERNS.SHARE_TOKEN.test(existing.shareToken)
      );

      const applyOptimistic = () => {
        const nextTimetables = timetablesRef.current.map((t) =>
          t.id === timetableId ? { ...t, ...core } : t
        );
        timetablesRef.current = nextTimetables;
        setTimetables(nextTimetables);
        return { timetables: nextTimetables };
      };

      const ttUpdateOp: PendingWriteOp = {
        kind: 'update',
        path,
        data: { ...core, updatedAt: SERVER_TIMESTAMP_SENTINEL },
      };

      if (hasActiveShare && existing?.shareToken && !quotaExceededRef.current && !isClientCurrentlyOffline()) {
        const shareFields = buildShareSnapshotFields(core, {
          hideTeachers: Boolean(existing.shareHideTeachers),
          hideSchool: Boolean(existing.shareHideSchool),
        });
        const opsWithShare: PendingWriteOp[] = [
          ttUpdateOp,
          {
            kind: 'update',
            path: `timetableShares/${existing.shareToken}`,
            data: { ...shareFields, updatedAt: SERVER_TIMESTAMP_SENTINEL },
          },
        ];
        try {
          await runResilientMutation({
            label: `Update timetable "${core.label || 'Timetable'}"`,
            ops: opsWithShare,
            applyOptimistic,
            onlineSuccessToast: { message: input.toastMessage || 'Timetable updated', tone: 'success' },
          });
          return;
        } catch {
          // Fall back to timetable-only update if the share doc was deleted externally
        }
      }

      await runResilientMutation({
        label: `Update timetable "${core.label || 'Timetable'}"`,
        ops: [ttUpdateOp],
        applyOptimistic,
        onlineSuccessToast: { message: input.toastMessage || 'Timetable updated', tone: 'success' },
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
    },
    [household, householdRoot, buildSanitizedTimetableCore, buildShareSnapshotFields, runResilientMutation]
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
      const showOnMyDay = Boolean(patch.showOnMyDay);
      const path = `${householdRoot}/${household.id}/timetables/${timetableId}`;
      const existing = timetablesRef.current.find((t) => t.id === timetableId);

      const applyOptimistic = () => {
        const nextTimetables = timetablesRef.current.map((t) =>
          t.id === timetableId
            ? { ...t, anchorMonday, anchorWeek, skipHolidayWeeks, showOnMyDay }
            : t
        );
        timetablesRef.current = nextTimetables;
        setTimetables(nextTimetables);
        return { timetables: nextTimetables };
      };

      const ttUpdateOp: PendingWriteOp = {
        kind: 'update',
        path,
        data: {
          anchorMonday,
          anchorWeek,
          skipHolidayWeeks,
          showOnMyDay,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
      };

      if (
        existing?.shareToken &&
        PATTERNS.SHARE_TOKEN.test(existing.shareToken) &&
        !quotaExceededRef.current &&
        !isClientCurrentlyOffline()
      ) {
        const holidayMondays = skipHolidayWeeks
          ? extractFullHolidayMondays(events, existing.childId, getTodayISO())
          : [];
        const opsWithShare: PendingWriteOp[] = [
          ttUpdateOp,
          {
            kind: 'update',
            path: `timetableShares/${existing.shareToken}`,
            data: {
              anchorMonday,
              anchorWeek,
              skipHolidayWeeks,
              holidayMondays,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
          },
        ];
        try {
          await runResilientMutation({
            label: 'Update timetable schedule',
            ops: opsWithShare,
            applyOptimistic,
            onlineSuccessToast: toastMessage ? { message: toastMessage, tone: 'success' } : undefined,
          });
          return;
        } catch {
          // Fall back to timetable-only update if share doc was removed externally
        }
      }

      await runResilientMutation({
        label: 'Update timetable schedule',
        ops: [ttUpdateOp],
        applyOptimistic,
        onlineSuccessToast: toastMessage ? { message: toastMessage, tone: 'success' } : undefined,
        errorFallbackPath: path,
        errorOperationType: OperationType.UPDATE,
      });
    },
    [household, householdRoot, events, runResilientMutation]
  );

  const deleteTimetable = useCallback(
    async (timetableId: string, childName?: string): Promise<void> => {
      if (!household || !PATTERNS.ID.test(timetableId)) return;
      const path = `${householdRoot}/${household.id}/timetables/${timetableId}`;
      const existing = timetablesRef.current.find((t) => t.id === timetableId);
      const ops: PendingWriteOp[] = [{ kind: 'delete', path }];

      if (existing?.shareToken && PATTERNS.SHARE_TOKEN.test(existing.shareToken)) {
        const shareRef = doc(db, `timetableShares/${existing.shareToken}`);
        const shareSnap =
          isClientCurrentlyOffline() || quotaExceededRef.current
            ? await getDocFromCache(shareRef).catch(() => null)
            : await getDoc(shareRef).catch(() => getDocFromCache(shareRef).catch(() => null));
        if (shareSnap?.exists()) {
          ops.push({ kind: 'delete', path: `timetableShares/${existing.shareToken}` });
        }
      }

      await runResilientMutation({
        label: childName ? `Remove ${childName}'s timetable` : 'Remove timetable',
        ops,
        applyOptimistic: () => {
          const nextTimetables = timetablesRef.current.filter((t) => t.id !== timetableId);
          timetablesRef.current = nextTimetables;
          setTimetables(nextTimetables);
          return { timetables: nextTimetables };
        },
        onlineSuccessToast: {
          message: childName ? `Removed ${childName}'s timetable` : 'Timetable removed',
          tone: 'default',
        },
        errorFallbackPath: path,
        errorOperationType: OperationType.DELETE,
      });
    },
    [household, householdRoot, runResilientMutation]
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
      if (quotaExceededRef.current) {
        throw new Error('Creating a share link is paused while daily cloud sync limit is reached.');
      }
      const existing = timetablesRef.current.find((t) => t.id === timetableId);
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
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          throw new Error('Daily cloud sync limit reached — try creating a share link once sync resumes.');
        }
        handleFirestoreError(error, OperationType.CREATE, `timetableShares/${token}`);
        throw error;
      }
    },
    [user, household, householdRoot, buildShareSnapshotFields, showToast, enterQuotaCachedMode]
  );

  const rotateTimetableShare = useCallback(
    async (timetableId: string): Promise<string> => {
      if (!user || !household || !PATTERNS.ID.test(timetableId)) {
        throw new Error('Sign in before updating a share link.');
      }
      if (isClientCurrentlyOffline()) {
        throw new Error('Internet connection is required to rotate a timetable share link.');
      }
      if (quotaExceededRef.current) {
        throw new Error('Updating share links is paused while daily cloud sync limit is reached.');
      }
      const existing = timetablesRef.current.find((t) => t.id === timetableId);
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
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          throw new Error('Daily cloud sync limit reached — try rotating the share link once sync resumes.');
        }
        handleFirestoreError(error, OperationType.WRITE, `timetableShares/${newToken}`);
        throw error;
      }
    },
    [user, household, householdRoot, buildShareSnapshotFields, showToast, enterQuotaCachedMode]
  );

  const updateTimetableShareOptions = useCallback(
    async (
      timetableId: string,
      opts: { hideTeachers: boolean; hideSchool: boolean }
    ): Promise<void> => {
      if (!household || !PATTERNS.ID.test(timetableId)) return;
      if (isClientCurrentlyOffline()) {
        throw new Error('Internet connection is required to update share privacy settings.');
      }
      if (quotaExceededRef.current) {
        throw new Error('Updating share privacy settings is paused while daily cloud sync limit is reached.');
      }
      const existing = timetablesRef.current.find((t) => t.id === timetableId);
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
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          throw new Error('Daily cloud sync limit reached — try again once cloud sync resumes.');
        }
        handleFirestoreError(
          error,
          OperationType.UPDATE,
          token ? `timetableShares/${token}` : `${householdRoot}/${household.id}/timetables/${timetableId}`
        );
        throw error;
      }
    },
    [household, householdRoot, buildShareSnapshotFields, showToast, enterQuotaCachedMode]
  );

  const revokeTimetableShare = useCallback(
    async (timetableId: string, childName?: string): Promise<void> => {
      if (!household || !PATTERNS.ID.test(timetableId)) return;
      if (isClientCurrentlyOffline()) {
        throw new Error('Internet connection is required to turn off a share link.');
      }
      if (quotaExceededRef.current) {
        throw new Error('Turning off a share link is paused while daily cloud sync limit is reached.');
      }
      const existing = timetablesRef.current.find((t) => t.id === timetableId);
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
        if (isFirestoreQuotaError(error)) {
          enterQuotaCachedMode();
          throw new Error('Daily cloud sync limit reached — try again once cloud sync resumes.');
        }
        handleFirestoreError(error, OperationType.UPDATE, ttPath);
        throw error;
      }
    },
    [household, householdRoot, showToast, enterQuotaCachedMode]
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
      if (targetRoot !== 'families' && !quotaExceededRef.current && !isClientCurrentlyOffline()) {
        const famDoc = await getDoc(doc(db, 'families', household.id)).catch(() => null);
        if (famDoc?.exists()) targetRoot = 'families';
      }
      const listColPath = `${targetRoot}/${household.id}/familyLists`;
      const ops: PendingWriteOp[] = cleanedItems.map((item) => {
        const itemId = makeSafeId('ing');
        return {
          kind: 'set',
          path: `${listColPath}/${itemId}`,
          data: {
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
            createdAt: SERVER_TIMESTAMP_SENTINEL,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
        };
      });

      if (quotaExceededRef.current) {
        await recordQueuedMutation('Send ingredients to shopping list', ops);
        if (shouldShowOfflineSaveToast()) {
          showToastRef.current(QUOTA_SAVED_TOAST, 'default');
        }
        return cleanedItems.length;
      }

      try {
        const res = await commitFirestoreWrite(executePendingWriteOps(ops), {
          label: 'Send ingredients to shopping list',
          onQuotaExceeded: async () => {
            enterQuotaCachedMode(true);
            await recordQueuedMutation('Send ingredients to shopping list', ops);
          },
        });
        if (res.queuedQuota && shouldShowOfflineSaveToast()) {
          showToastRef.current(QUOTA_SAVED_TOAST, 'default');
        } else if (res.queuedOffline && shouldShowOfflineSaveToast()) {
          showToastRef.current(OFFLINE_SAVED_TOAST, 'default');
        }
        return cleanedItems.length;
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, listColPath);
        throw error;
      }
    },
    [user, household, householdRoot, executePendingWriteOps, recordQueuedMutation, enterQuotaCachedMode]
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
      reminders: scheduledReminders,
      todoLists,
      todoCards,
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
      quotaExceeded,
      usingCachedData,
      pendingMutationCount: pendingMutations.length,
      syncingRetry,
      lastSnapshotAt,
      retryCloudSync,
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
      saveTodoList,
      deleteTodoList,
      saveTodoCard,
      toggleTodoCardPin,
      deleteTodoCard,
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
      scheduledReminders,
      todoLists,
      todoCards,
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
      quotaExceeded,
      usingCachedData,
      pendingMutations.length,
      syncingRetry,
      lastSnapshotAt,
      retryCloudSync,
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
      saveTodoList,
      deleteTodoList,
      saveTodoCard,
      toggleTodoCardPin,
      deleteTodoCard,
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
