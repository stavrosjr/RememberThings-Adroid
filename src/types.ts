export type EventCategory =
  | 'school'
  | 'health'
  | 'sports'
  | 'occasion'
  | 'birthday'
  | 'school_holiday'
  | 'inset'
  | 'bank_holiday'
  | 'work'
  | 'other';

export type RecurrenceRule =
  | 'none'
  | 'daily'
  | 'weekly'
  | 'fortnightly'
  | 'monthly'
  | 'yearly'
  | 'custom';

export type RecurrenceUnit = 'day' | 'week' | 'month' | 'year';

export type WeekdayCode = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';

export type RecurrenceEndType = 'never' | 'date' | 'count';

export interface RecurrenceConfig {
  interval: number; // int 1..365
  unit: RecurrenceUnit; // 'day' | 'week' | 'month' | 'year'
  weekdays: WeekdayCode[]; // 0..7 allowlisted codes (used when unit === 'week')
  endType: RecurrenceEndType; // 'never' | 'date' | 'count'
  endDate: string; // '' or YYYY-MM-DD (required when endType === 'date')
  endCount: number; // 0 when not 'count', int 1..500 when endType === 'count'
}

export type BankHolidayRegion = 'england-and-wales' | 'scotland' | 'northern-ireland';

export type MemberRole = 'parent' | 'child' | 'relative' | 'pet' | 'other';

export type MemberColorPreset = 'blue' | 'emerald' | 'amber' | 'rose' | 'violet' | 'cyan' | 'slate' | 'orange';

export type MemberColor = MemberColorPreset | (string & {});

export type ReminderTopic = 'renewal' | 'school' | 'health' | 'home' | 'pet' | 'shopping' | 'other';

export type AppView =
  | 'planner'
  | 'calendar'
  | 'todo'
  | 'work'
  | 'hospital'
  | 'letter'
  | 'school'
  | 'birthdays'
  | 'notes'
  | 'settings';

export type TodoColorId =
  | 'default'
  | 'blue'
  | 'gold'
  | 'sage'
  | 'rose'
  | 'violet'
  | 'peach'
  | 'teal';

export type TodoCardKind = 'checklist' | 'note';

export interface TodoCheckItem {
  id: string;
  text: string;
  done: boolean;
}

export interface TodoList {
  id: string;
  name: string;
  color: TodoColorId;
  order: number;
  isPrivate?: boolean;
  isVirtualDefault?: boolean;
}

export interface TodoCard {
  id: string;
  listId: string;
  title: string;
  kind: TodoCardKind;
  tint: TodoColorId | '';
  pinned: boolean;
  items: TodoCheckItem[];
  body: string;
}

export interface TodoListDraftInput {
  id?: string;
  name: string;
  color: TodoColorId;
  order?: number;
  isPrivate?: boolean;
}

export interface TodoCardDraftInput {
  id?: string;
  listId: string;
  title: string;
  kind: TodoCardKind;
  tint: TodoColorId | '';
  pinned: boolean;
  items: TodoCheckItem[];
  body: string;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export type BridgendServiceStream = 'recycling' | 'refuse' | 'food' | 'garden' | 'other';

export interface BridgendServiceRecord {
  serviceId: string;
  name: string;
  stream: BridgendServiceStream;
  schedule: string;
  lastServiceDate: string; // YYYY-MM-DD or ''
  nextServiceDate: string; // YYYY-MM-DD or ''
}

export interface BridgendCandidateProperty {
  propertyId: string;
  address: string;
}

export type BridgendLookupStatus =
  | 'ok'
  | 'ambiguous'
  | 'not_found'
  | 'blocked'
  | 'changed'
  | 'error'
  | 'offline_cached';

export interface BridgendLookupResult {
  ok: boolean;
  status: BridgendLookupStatus;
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

export type BinCollectionKind = 'all_bins' | 'recycling';

export interface BinCollectionOccurrence {
  date: string; // YYYY-MM-DD
  kind: BinCollectionKind;
  title: string;
  streams: BridgendServiceStream[];
  isPortalConfirmed: boolean;
  note: string;
}

export interface HouseholdBinSettings {
  provider: 'bridgend';
  propertyId: string;
  postcode: string;
  house: string;
  address: string;
  autoSync: boolean;
  lastSyncedAt: string;
  lastStatus: string;
  lastDiagnosticCode: string;
  lastError: string;
}

export interface BinScheduleCacheDoc {
  id: string;
  householdId: string;
  provider: 'bridgend';
  propertyId: string;
  postcode: string;
  house: string;
  address: string;
  portalUrl: string;
  fetchedAt: string;
  lastStatus: string;
  lastDiagnosticCode: string;
  lastError: string;
  services: BridgendServiceRecord[];
  occurrences: BinCollectionOccurrence[];
  updatedBy: string;
}

export interface Household {
  id: string;
  name: string;
  ownerId: string;
  inviteCode: string;
  bankHolidayRegion: BankHolidayRegion;
  councilName: string;
  councilPostcode: string;
  memberEmails?: string[];
  binSettings?: HouseholdBinSettings;
}

export interface HouseholdAccessMember {
  uid: string;
  householdId: string;
  displayName: string;
  role: 'owner' | 'member';
  joinedViaCode: string;
  linkedProfileId: string;
}

export interface FamilyProfile {
  id: string;
  householdId: string;
  name: string;
  role: MemberRole;
  initials: string;
  color: MemberColor;
  birthYear: number | null;
  birthDate: string; // YYYY-MM-DD or ''
  email?: string;
  createdBy: string;
}

export interface FamilyEvent {
  id: string;
  householdId: string;
  title: string;
  category: EventCategory;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  allDay: boolean;
  startTime: string; // HH:MM or ''
  endTime: string;   // HH:MM or ''
  memberIds: string[];
  location: string;
  clinician: string;
  recurrence: RecurrenceRule;
  recurrenceConfig?: RecurrenceConfig | null;
  birthYear: number | null;
  childcareNeeded: boolean;
  checklist: ChecklistItem[];
  sourceTag: string;
  sourceUrl: string;
  notes: string;
  letterId: string;
  referenceNumber: string;
  isPrivate?: boolean;
  createdBy: string;
}

export type LetterCategory =
  | 'appointment'
  | 'clinical'
  | 'result'
  | 'referral'
  | 'discharge'
  | 'other';

export interface AppointmentLetter {
  id: string;
  householdId: string;
  eventId: string;
  title: string;
  fileName: string;
  mimeType: 'image/jpeg';
  pageCount: number;
  imageDataUrl: string;
  patientName: string;
  hospital: string;
  department: string;
  appointmentDate: string; // YYYY-MM-DD or ''
  letterDate?: string;     // Printed date on the letter (YYYY-MM-DD or '')
  letterCategory?: LetterCategory;
  referenceNumber: string;
  contactPhone: string;
  extractedSummary: string;
  searchableText?: string;
  createdBy: string;
}

export interface AppointmentLetterPage {
  id: string;
  householdId: string;
  letterId: string;
  pageNumber: number;
  mimeType: 'image/jpeg';
  imageDataUrl: string;
  createdBy: string;
}

export interface OCRScanResult {
  title: string;
  startDate: string;
  letterDate?: string;
  letterCategory?: LetterCategory;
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

export interface ExpandedEventOccurrence {
  occurrenceKey: string;
  event: FamilyEvent;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  turningAge: number | null;
}

export interface ReminderNote {
  id: string;
  householdId: string;
  title: string;
  topic: ReminderTopic;
  dueDate: string; // YYYY-MM-DD or ''
  pinned: boolean;
  completed: boolean;
  memberIds: string[];
  notes: string;
  recurrence?: RecurrenceRule;
  recurrenceConfig?: RecurrenceConfig | null;
  recurrenceCompleted?: number;
  createdBy: string;
}

export type TimetableRotation = 'single' | 'two_week';
export type TimetableWeekStyle = 'AB' | '12';
export type TimetableWeekCode = 'A' | 'B';
export type TimetableDayNumber = 1 | 2 | 3 | 4 | 5; // Mon=1 .. Fri=5
export type TimetableLessonKind = 'lesson' | 'registration' | 'break' | 'club';

export interface TimetableLesson {
  id: string;
  week: TimetableWeekCode; // 'A' | 'B' ('A' for single-week timetables)
  day: TimetableDayNumber; // 1=Mon .. 5=Fri
  period: string;          // e.g. 'P1', 'Reg', 'Lunch' (<=20 chars)
  startTime: string;       // HH:MM or ''
  endTime: string;         // HH:MM or ''
  subject: string;         // e.g. 'Maths', 'PE' (1..60 chars)
  room: string;            // e.g. 'B12', 'Sports Hall' (<=32 chars)
  teacher: string;         // e.g. 'Mr Kemp', 'JKE' (<=50 chars)
  kind: TimetableLessonKind;
  ingredientsEnabled?: boolean;
  ingredientsText?: string; // Newline-separated ingredients list (<=800 chars)
  ingredientsDates?: string[]; // Upcoming YYYY-MM-DD cooking dates (<=30 entries)
  ingredientsByDate?: Record<string, string>; // Per-date ingredients (YYYY-MM-DD -> text <=800 chars, <=30 entries)
}

export interface SchoolTimetable {
  id: string;
  householdId: string;
  childId: string;
  label: string;           // Optional year/form label shown beside child's name (<=60 chars)
  schoolName: string;      // Optional school name (<=80 chars)
  rotation: TimetableRotation;
  weekStyle: TimetableWeekStyle;
  anchorMonday: string;    // YYYY-MM-DD reference Monday
  anchorWeek: TimetableWeekCode;
  skipHolidayWeeks: boolean;
  showOnMyDay: boolean;
  lessons: TimetableLesson[];
  sourceNote: string;      // <=120 chars
  shareToken?: string;     // Active 24-40 char secret token or ''
  shareHideTeachers?: boolean;
  shareHideSchool?: boolean;
  createdBy: string;
}

export interface TimetableShare {
  token: string;
  householdId: string;
  timetableId: string;
  active: boolean;
  childName: string;
  childInitials: string;
  childColor: MemberColor;
  label: string;
  schoolName: string;
  hideTeachers: boolean;
  hideSchool: boolean;
  rotation: TimetableRotation;
  weekStyle: TimetableWeekStyle;
  anchorMonday: string;
  anchorWeek: TimetableWeekCode;
  skipHolidayWeeks: boolean;
  holidayMondays: string[]; // Anonymous YYYY-MM-DD Mondays of full school holiday weeks
  lessons: TimetableLesson[];
  createdBy: string;
}

export interface TimetableScannedLesson extends TimetableLesson {
  /** Transient calendar date (YYYY-MM-DD) extracted from a SIMS Parent day banner; never stored in Firestore. */
  sourceDate?: string;
}

export interface TimetableMatchedDate {
  date: string;            // YYYY-MM-DD
  day: TimetableDayNumber; // 1=Mon .. 5=Fri
}

export interface TimetableScanResult {
  detectedRotation: 'single' | 'two_week' | 'unknown';
  detectedWeekStyle: 'AB' | '12' | 'unknown';
  detectedWeek: 'A' | 'B' | 'both' | 'unknown';
  studentNameHint: string;
  labelHint: string;
  schoolNameHint: string;
  confidenceNote: string;
  matchedDates?: TimetableMatchedDate[];
  lessons: TimetableScannedLesson[];
}

export interface StagedHolidayItem {
  id: string;
  selected: boolean;
  isDuplicate: boolean;
  title: string;
  startDate: string;
  endDate: string;
  category: 'school_holiday' | 'inset' | 'bank_holiday' | 'school';
  childcareNeeded: boolean;
  location?: string;
  memberIds?: string[];
  note: string;
  sourceTag: string;
  sourceUrl: string;
}

export interface GroundingSource {
  title: string;
  url: string;
}

export type WorkShiftCode = 'LD' | 'TW' | 'N' | 'D' | 'DO';

export interface WorkShiftWindowDefault {
  label: string;
  startTime: string; // HH:MM
  endTime: string;   // HH:MM
  overnight: boolean;
}

export interface WorkDayShiftDefault {
  label: string;
  defaultStartTime: string; // HH:MM
  durationMinutes: number;  // 30..1440
}

export interface WorkShiftDefaults {
  LD: WorkShiftWindowDefault;
  TW: WorkShiftWindowDefault;
  N: WorkShiftWindowDefault;
  D: WorkDayShiftDefault;
  DO: {
    label: string;
  };
}

export interface WorkRotaConfig {
  id: string; // matches profileId
  householdId: string;
  profileId: string;
  defaultShifts: WorkShiftDefaults;
  lastUpdatedStamp: string;
  lastImportedAt: string;
  updatedBy: string;
}

export interface WorkRotaScanEntry {
  date: string; // YYYY-MM-DD
  code: WorkShiftCode;
  rawLabel: string;
  startTime: string; // HH:MM or ''
  starred: boolean;
  supersededCode: WorkShiftCode | '';
  supersededRawLabel: string;
}

export interface WorkRotaScanResult {
  lastUpdatedStamp: string;
  monthLabel: string;
  confidenceNote: string;
  entries: WorkRotaScanEntry[];
}

export interface WorkRotaImportUndoSnapshot {
  batchId: string;
  profileId: string;
  profileName: string;
  importedAt: string;
  createdEventIds: string[];
  overwrittenEvents: FamilyEvent[];
  previousRotaConfig: WorkRotaConfig | null;
}

// Validation limits synced verbatim with firebase-blueprint.json & firestore.rules
export const LIMITS = {
  HOUSEHOLD_NAME_MAX: 80,
  COUNCIL_NAME_MAX: 100,
  COUNCIL_POSTCODE_MAX: 12,
  INVITE_CODE_MIN: 8,
  INVITE_CODE_MAX: 24,
  DISPLAY_NAME_MAX: 80,
  PROFILE_NAME_MAX: 40,
  PROFILE_EMAIL_MAX: 120,
  PROFILE_INITIALS_MAX: 3,
  EVENT_TITLE_MAX: 140,
  EVENT_LOCATION_MAX: 160,
  EVENT_CLINICIAN_MAX: 120,
  EVENT_NOTES_MAX: 2000,
  EVENT_SOURCE_TAG_MAX: 120,
  EVENT_SOURCE_URL_MAX: 400,
  EVENT_REFERENCE_MAX: 60,
  LETTER_TITLE_MAX: 140,
  LETTER_FILENAME_MAX: 140,
  LETTER_PAGE_COUNT_MAX: 50,
  LETTER_STORED_PAGES_MAX: 15,
  LETTER_DATA_URL_MAX: 450000,
  LETTER_TARGET_DATA_URL_MAX: 320000,
  LETTER_PATIENT_MAX: 80,
  LETTER_HOSPITAL_MAX: 140,
  LETTER_DEPARTMENT_MAX: 120,
  LETTER_REFERENCE_MAX: 60,
  LETTER_PHONE_MAX: 40,
  LETTER_SUMMARY_MAX: 3000,
  LETTER_SEARCH_TEXT_MAX: 40000,
  MEMBER_IDS_MAX: 15,
  CHECKLIST_MAX: 25,
  CHECKLIST_TEXT_MAX: 140,
  REMINDER_TITLE_MAX: 140,
  REMINDER_NOTES_MAX: 1500,
  BIRTH_YEAR_MIN: 1900,
  BIRTH_YEAR_MAX: 2100,
  RECURRENCE_INTERVAL_MIN: 1,
  RECURRENCE_INTERVAL_MAX: 365,
  RECURRENCE_COUNT_MIN: 1,
  RECURRENCE_COUNT_MAX: 500,
  RECURRENCE_COMPLETED_MAX: 10000,
  TIMETABLE_LABEL_MAX: 60,
  TIMETABLE_SCHOOL_MAX: 80,
  TIMETABLE_SOURCE_NOTE_MAX: 120,
  TIMETABLE_LESSONS_MAX: 120,
  TIMETABLE_PERIOD_MAX: 20,
  TIMETABLE_SUBJECT_MAX: 60,
  TIMETABLE_ROOM_MAX: 32,
  TIMETABLE_TEACHER_MAX: 50,
  TIMETABLE_INGREDIENTS_MAX: 800,
  TIMETABLE_INGREDIENTS_DATES_MAX: 30,
  SHARE_TOKEN_MIN: 24,
  SHARE_TOKEN_MAX: 40,
  SHARE_HOLIDAY_MONDAYS_MAX: 30,
  WORK_ROTA_LABEL_MAX: 32,
  WORK_ROTA_STAMP_MAX: 48,
  WORK_ROTA_DURATION_MIN: 30,
  WORK_ROTA_DURATION_MAX: 1440,
  FAMILY_LIST_ITEM_MAX: 160,
  FAMILY_LIST_AMOUNT_MAX: 80,
  FAMILY_LIST_NOTE_MAX: 200,
  FAMILY_LIST_RECIPE_TITLE_MAX: 140,
} as const;

export interface FamilyListItem {
  itemId: string;
  listId: string;
  ownerUid: string;
  name: string;
  amount: string;
  quantityCount: number;
  addedByUid: string;
  addedByName: string;
  addedByColor: string;
  note: string;
  recipeTitle: string;
  checked: boolean;
  checkedByName: string;
  priceQuotes: any[];
  createdAt: any;
  updatedAt: any;
}

export const PATTERNS = {
  ID: /^[a-zA-Z0-9_\-]+$/,
  INVITE_CODE: /^[A-Z0-9]{8,24}$/,
  SHARE_TOKEN: /^[a-zA-Z0-9]{24,40}$/,
  DATE: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  TIME: /^([01][0-9]|2[0-3]):[0-5][0-9]$/,
  HTTP_URL: /^https?:\/\/.+/,
  JPEG_DATA_URL: /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/,
  HEX_COLOR: /^#[0-9a-fA-F]{6}$/,
} as const;

