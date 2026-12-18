import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Backpack,
  Building2,
  Calculator,
  CalendarOff,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  ExternalLink,
  GraduationCap,
  Loader2,
  Pin,
  Plus,
  Repeat,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  Trophy,
  Upload,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { formatFirestoreUserError } from '../lib/firebase';
import { ACADEMIC_YEARS, CATEGORY_MAP } from '../data/categories';
import {
  MemberAvatar,
  MemberAvatarSelector,
  MemberAvatarStack,
  formatShortMemberName,
} from './MemberAvatar';
import { useLiveTodayISO } from '../hooks/useLiveToday';
import {
  LIMITS,
  type BankHolidayRegion,
  type EventCategory,
  type FamilyEvent,
  type GroundingSource,
  type MemberColor,
  type RecurrenceConfig,
  type RecurrenceRule,
  type ReminderNote,
  type StagedHolidayItem,
} from '../types';
import {
  calculateHolidayFromTermDates,
  countWeekdaysISO,
  deriveHolidaysFromTermBlocks,
  diffDaysISO,
  extractSavedSchoolNames,
  formatCountdown,
  formatDateRange,
  formatShortDate,
  isSafeHttpUrl,
  makeSafeId,
  parseICSFileContent,
  parseSchoolList,
  type TermBlockInput,
} from '../utils/dateUtils';
import { resolveApiUrl } from '../utils/apiClient';
import { describeNetworkError, fetchWithTimeout } from '../utils/fetchUtils';
import { formatRecurrenceSummary } from '../utils/recurrenceUtils';
import {
  findSchoolDayOffReason,
  formatSkippedReasonNote,
  resolveNextTermTimeSchoolDate,
} from '../utils/schoolCalendarUtils';
import { formatWeekLabel, resolveActiveTimetableWeek } from '../utils/timetableUtils';
import { PageHeader } from './PageHeader';
import { RecurrencePicker } from './RecurrencePicker';
import { SchoolTimetableSection } from './SchoolTimetableSection';

interface SchoolViewProps {
  events: FamilyEvent[];
  onEditEvent: (event: FamilyEvent) => void;
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
  onOpenSettings?: () => void;
  focusRequest?: {
    dateISO?: string;
    childId?: string;
    lessonId?: string;
    nonce: number;
  } | null;
}

type SchoolSubTab = 'timetable' | 'events' | 'terms';
type TermsFilter = 'all' | 'school_holiday' | 'inset' | 'childcare';
type EventsCategoryFilter = 'all' | 'school' | 'sports';
type ActiveTool = 'none' | 'term_calc' | 'inset_batch';
type CalcMode = 'single' | 'full_year';

interface ReviewContext {
  heading: string;
  subtitle: string;
  sourceLabel: string;
  officialUrl?: string;
  summaryNote: string;
  sources: GroundingSource[];
  resolvedCouncil?: string;
  resolvedPostcode?: string;
  suggestedDivision?: BankHolidayRegion;
}

interface ManualAssistState {
  councilName: string;
  officialUrl: string;
  postcode: string;
  academicYear: string;
  message: string;
  suggestedDivision?: BankHolidayRegion;
  sources: GroundingSource[];
}

interface InsetRowDraft {
  id: string;
  date: string;
  label: string;
  note: string;
}

const COLOR_CYCLE: MemberColor[] = [
  'blue',
  'emerald',
  'rose',
  'amber',
  'violet',
  'cyan',
  'orange',
  'slate',
];

const KIT_QUICK_STARTERS: Array<{ title: string; recurrence: RecurrenceRule }> = [
  { title: 'Pack PE kit', recurrence: 'weekly' },
  { title: 'Pack swimming bag', recurrence: 'weekly' },
  { title: 'Return permission slip', recurrence: 'none' },
  { title: 'Non-uniform day', recurrence: 'none' },
  { title: 'Top up dinner money', recurrence: 'none' },
];

function buildDefaultTermBlocks(academicYear: string): TermBlockInput[] {
  const [y1, y2] = academicYear.split('-');
  return [
    { id: 't1', label: `Autumn 1 (${y1})`, startDate: '', endDate: '' },
    { id: 't2', label: `Autumn 2 (${y1})`, startDate: '', endDate: '' },
    { id: 't3', label: `Spring 1 (${y2})`, startDate: '', endDate: '' },
    { id: 't4', label: `Spring 2 (${y2})`, startDate: '', endDate: '' },
    { id: 't5', label: `Summer 1 (${y2})`, startDate: '', endDate: '' },
    { id: 't6', label: `Summer 2 (${y2})`, startDate: '', endDate: '' },
  ];
}

function makeDuplicateKey(
  category: string,
  startDate: string,
  endDate: string,
  location: string,
  memberIds: string[]
): string {
  const normLoc = location.trim().toLowerCase();
  const normMembers = [...memberIds].sort().join(',');
  return `${category}:${startDate}:${endDate}:${normLoc}:${normMembers}`;
}

export function SchoolView({
  events,
  onEditEvent,
  onAddEvent,
  onOpenSettings,
  focusRequest,
}: SchoolViewProps) {
  const {
    household,
    profiles,
    reminders,
    timetables,
    publicBankHolidays,
    addProfile,
    batchImportHolidays,
    updateHouseholdSettings,
    toggleEventChecklistItem,
    addReminder,
    updateReminder,
    toggleReminderComplete,
    toggleReminderPin,
    deleteReminder,
    showToast,
  } = useFamily();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pasteBoxRef = useRef<HTMLTextAreaElement | null>(null);
  const kitFormRef = useRef<HTMLFormElement | null>(null);
  const pasteFocusTimerRef = useRef<number | null>(null);
  const todayISO = useLiveTodayISO();

  useEffect(() => {
    return () => {
      if (pasteFocusTimerRef.current !== null) {
        window.clearTimeout(pasteFocusTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!focusRequest) return;
    setSubTab('timetable');
  }, [focusRequest]);

  const [subTab, setSubTab] = useState<SchoolSubTab>(() => {
    try {
      const target = sessionStorage.getItem('rt_school_subtab');
      if (target) {
        sessionStorage.removeItem('rt_school_subtab');
        if (target === 'timetable' || target === 'events' || target === 'terms') {
          return target;
        }
        if (target === 'kit') return 'events';
        if (target === 'overview') return 'timetable';
      }
    } catch {
      // ignore storage errors
    }
    return 'timetable';
  });
  const [setupOpen, setSetupOpen] = useState(false);

  // Only list children (role === 'child') for school assignment & filtering
  const childProfiles = useMemo(() => {
    return profiles
      .filter((p) => p.role === 'child')
      .sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
  }, [profiles]);

  const allChildIds = useMemo(() => childProfiles.map((p) => p.id), [childProfiles]);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const savedSchools = useMemo(() => extractSavedSchoolNames(events), [events]);

  // Council lookup & setup state (tucked behind School setup button)
  const [councilQuery, setCouncilQuery] = useState(
    household?.councilPostcode || household?.councilName || ''
  );
  const [academicYear, setAcademicYear] = useState<string>('2026-2027');

  useEffect(() => {
    if (!councilQuery && (household?.councilPostcode || household?.councilName)) {
      setCouncilQuery(household.councilPostcode || household.councilName);
    }
  }, [household?.councilName, household?.councilPostcode, councilQuery]);

  const [lookingUpCouncil, setLookingUpCouncil] = useState(false);
  const [parsingText, setParsingText] = useState(false);
  const [importing, setImporting] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [lookupRetryAction, setLookupRetryAction] = useState<
    null | 'council' | 'paste-text' | 'paste-ai'
  >(null);
  const [errorSources, setErrorSources] = useState<GroundingSource[]>([]);
  const [manualAssist, setManualAssist] = useState<ManualAssistState | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const [canTryAiPaste, setCanTryAiPaste] = useState(false);

  // Active school tool panel (Term-date calculator OR Multi-school inset days)
  const [activeTool, setActiveTool] = useState<ActiveTool>('none');

  // Inline "+ Add child" quick input shared state
  const [quickChildTarget, setQuickChildTarget] = useState<'calc' | 'inset' | 'bulk' | 'kit' | null>(
    null
  );
  const [quickChildName, setQuickChildName] = useState('');
  const [addingQuickChild, setAddingQuickChild] = useState(false);

  // Term-Date -> School Holiday Calculator (weekdays only, Mon-Fri)
  const [calcMode, setCalcMode] = useState<CalcMode>('single');
  const [calcSchool, setCalcSchool] = useState('');
  const [calcMemberIds, setCalcMemberIds] = useState<string[]>([]);
  const [calcTitle, setCalcTitle] = useState('');
  const [calcTermEnds, setCalcTermEnds] = useState(
    todayISO <= '2026-12-18' ? '2026-12-18' : todayISO
  );
  const [calcBackDate, setCalcBackDate] = useState(
    todayISO <= '2026-12-18' ? '2027-01-04' : ''
  );
  const [calcChildcare, setCalcChildcare] = useState(false);
  const [calcAddMarkers, setCalcAddMarkers] = useState(true);
  const [termBlocks, setTermBlocks] = useState<TermBlockInput[]>(() =>
    buildDefaultTermBlocks('2026-2027')
  );
  const [summerBackDate, setSummerBackDate] = useState('');
  const [savingCalc, setSavingCalc] = useState(false);

  // Multi-school Inset Days quick-add state
  const [insetSchools, setInsetSchools] = useState<string[]>([]);
  const [customSchool, setCustomSchool] = useState('');
  const [insetMemberIds, setInsetMemberIds] = useState<string[]>([]);
  const [insetChildcare, setInsetChildcare] = useState(true);
  const [insetRows, setInsetRows] = useState<InsetRowDraft[]>([
    { id: makeSafeId('ins'), date: '', label: 'Inset Day', note: '' },
  ]);
  const [savingInsets, setSavingInsets] = useState(false);

  // Review & import staging state + bulk school/child assignment
  const [stagedItems, setStagedItems] = useState<StagedHolidayItem[]>([]);
  const [reviewContext, setReviewContext] = useState<ReviewContext | null>(null);
  const [bulkSchool, setBulkSchool] = useState('');
  const [bulkMemberIds, setBulkMemberIds] = useState<string[]>([]);

  // Shared filters across Events & Term dates
  const [schoolFilter, setSchoolFilter] = useState<string>('all');
  const [childFilter, setChildFilter] = useState<string>('all');
  const [termsFilter, setTermsFilter] = useState<TermsFilter>('all');
  const [showPastTerms, setShowPastTerms] = useState(false);

  // Events & clubs filters
  const [eventsScope, setEventsScope] = useState<'upcoming' | 'past'>('upcoming');
  const [eventsCatFilter, setEventsCatFilter] = useState<EventsCategoryFilter>('all');
  const [eventsQuery, setEventsQuery] = useState('');

  // Reset child filter if a previously selected profile is removed or not a child
  useEffect(() => {
    if (
      childFilter !== 'all' &&
      childFilter !== '__everyone__' &&
      !childProfiles.some((p) => p.id === childFilter)
    ) {
      setChildFilter('all');
    }
  }, [childFilter, childProfiles]);

  // Kit, uniform & school reminders checklist state (reuses Firestore reminders with topic === 'school')
  const [editingKitId, setEditingKitId] = useState<string | null>(null);
  const [editingKitCompleted, setEditingKitCompleted] = useState(0);
  const [kitTitle, setKitTitle] = useState('');
  const [kitDueDate, setKitDueDate] = useState('');
  const [kitNotes, setKitNotes] = useState('');
  const [kitMemberIds, setKitMemberIds] = useState<string[]>([]);
  const [kitPinned, setKitPinned] = useState(false);
  const [kitAutoSkipHolidays, setKitAutoSkipHolidays] = useState(true);
  const [kitRecurrence, setKitRecurrence] = useState<RecurrenceRule>('none');
  const [kitRecurrenceConfig, setKitRecurrenceConfig] = useState<RecurrenceConfig | null>(null);
  const [savingKit, setSavingKit] = useState(false);
  const [kitComposerOpen, setKitComposerOpen] = useState(false);
  const [showCompletedKit, setShowCompletedKit] = useState(false);
  const [confirmDeleteKitId, setConfirmDeleteKitId] = useState<string | null>(null);

  // Duplicate detection accounts for school name & assigned children
  const existingSignatures = useMemo(() => {
    const tags = new Set<string>();
    const detailed = new Set<string>();
    for (const e of events) {
      if (e.sourceTag) tags.add(e.sourceTag);
      detailed.add(makeDuplicateKey(e.category, e.startDate, e.endDate, e.location, e.memberIds));
    }
    return { tags, detailed };
  }, [events]);

  const isAlreadyInCalendar = (
    category: string,
    startDate: string,
    endDate: string,
    sourceTag: string,
    location = '',
    memberIds: string[] = []
  ) => {
    const hasSpecificScope = location.trim().length > 0 || memberIds.length > 0;
    if (!hasSpecificScope && sourceTag && existingSignatures.tags.has(sourceTag)) return true;
    return existingSignatures.detailed.has(
      makeDuplicateKey(category, startDate, endDate, location, memberIds)
    );
  };

  const toggleIdInList = (list: string[], id: string): string[] =>
    list.includes(id)
      ? list.filter((x) => x !== id)
      : list.length < LIMITS.MEMBER_IDS_MAX
        ? [...list, id]
        : list;

  const handleQuickAddChild = async (target: 'calc' | 'inset' | 'bulk' | 'kit') => {
    const clean = quickChildName.trim().slice(0, LIMITS.PROFILE_NAME_MAX);
    if (!clean) return;
    setAddingQuickChild(true);
    try {
      const nextColor = COLOR_CYCLE[profiles.length % COLOR_CYCLE.length];
      const newId = await addProfile({
        name: clean,
        role: 'child',
        color: nextColor,
        birthYear: null,
      });
      if (newId) {
        if (target === 'calc') setCalcMemberIds((prev) => toggleIdInList(prev, newId));
        else if (target === 'inset') setInsetMemberIds((prev) => toggleIdInList(prev, newId));
        else if (target === 'bulk') setBulkMemberIds((prev) => toggleIdInList(prev, newId));
        else if (target === 'kit') setKitMemberIds((prev) => toggleIdInList(prev, newId));
      }
      setQuickChildName('');
      setQuickChildTarget(null);
    } catch {
      showToast('Could not add child profile. Please try again.', 'error');
    } finally {
      setAddingQuickChild(false);
    }
  };

  const renderChildSelector = (
    target: 'calc' | 'inset' | 'bulk' | 'kit',
    selectedIds: string[],
    onChange: (next: string[]) => void,
    label = 'Child / who is off?'
  ) => (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-stone-700 dark:text-stone-300">{label}</span>
        <span className="text-[11px] text-stone-500 dark:text-stone-400">
          {selectedIds.length === 0 ? 'All children' : `${selectedIds.length} selected`}
        </span>
      </div>
      <MemberAvatarSelector
        profiles={childProfiles}
        selectedIds={selectedIds}
        onToggle={(id) => onChange(toggleIdInList(selectedIds, id))}
        size="lg"
        ringOffsetClass="ring-offset-white dark:ring-offset-[#152036]"
        allOption={{
          active: selectedIds.length === 0,
          label: 'All',
          onClick: () => onChange([]),
        }}
        addButton={
          quickChildTarget === target
            ? undefined
            : {
                label: 'Add child',
                onClick: () => {
                  setQuickChildTarget(target);
                  setQuickChildName('');
                },
              }
        }
      />
      {quickChildTarget === target && (
        <div className="flex items-center gap-1.5 pt-0.5">
          <input
            type="text"
            autoFocus
            maxLength={LIMITS.PROFILE_NAME_MAX}
            value={quickChildName}
            onChange={(e) => setQuickChildName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleQuickAddChild(target);
              } else if (e.key === 'Escape') {
                setQuickChildTarget(null);
                setQuickChildName('');
              }
            }}
            placeholder="Child’s name"
            aria-label="New child’s name"
            className="w-36 px-2.5 py-1.5 text-xs bg-white dark:bg-[#111A2B] border border-brand-600 rounded-lg text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
          />
          <button
            type="button"
            disabled={addingQuickChild || !quickChildName.trim()}
            onClick={() => void handleQuickAddChild(target)}
            className="px-2.5 py-1.5 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 disabled:opacity-50 rounded-lg"
          >
            {addingQuickChild ? '...' : 'Add'}
          </button>
          <button
            type="button"
            onClick={() => {
              setQuickChildTarget(null);
              setQuickChildName('');
            }}
            aria-label="Cancel adding child"
            className="p-1 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );

  // Live preview calculations for Term-Date Calculator (weekdays only)
  const singleBreakPreview = useMemo(
    () => calculateHolidayFromTermDates(calcTermEnds, calcBackDate, calcTitle),
    [calcTermEnds, calcBackDate, calcTitle]
  );

  const fullYearPreview = useMemo(
    () => deriveHolidaysFromTermBlocks(termBlocks, summerBackDate || undefined),
    [termBlocks, summerBackDate]
  );

  const stageCouncilHolidays = (
    rawHolidays: Array<{
      title: string;
      startDate: string;
      endDate: string;
      category: 'school_holiday' | 'inset';
      note?: string;
    }>,
    councilLabel: string,
    yearLabel: string,
    primarySourceUrl: string
  ): StagedHolidayItem[] => {
    const councilSlug = councilLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40);

    return rawHolidays.map((h) => {
      const cat = h.category === 'inset' ? 'inset' : 'school_holiday';
      const sourceTag = `council:${councilSlug}:${yearLabel}:${cat}:${h.startDate}`.slice(0, 120);
      const duplicate = isAlreadyInCalendar(cat, h.startDate, h.endDate, sourceTag, '', []);
      return {
        id: makeSafeId('stg'),
        selected: !duplicate,
        isDuplicate: duplicate,
        title: h.title,
        startDate: h.startDate,
        endDate: h.endDate,
        category: cat,
        childcareNeeded: cat === 'inset',
        location: '',
        memberIds: [],
        note: h.note || `${councilLabel} (${yearLabel})`,
        sourceTag,
        sourceUrl: primarySourceUrl,
      };
    });
  };

  const handleSaveSingleBreak = async (stageOnly = false) => {
    if (!singleBreakPreview) return;
    const cleanSchool = calcSchool.trim().slice(0, LIMITS.EVENT_LOCATION_MAX);
    const items: StagedHolidayItem[] = [
      {
        id: makeSafeId('trm'),
        selected: true,
        isDuplicate: isAlreadyInCalendar(
          'school_holiday',
          singleBreakPreview.startDate,
          singleBreakPreview.endDate,
          '',
          cleanSchool,
          calcMemberIds
        ),
        title: singleBreakPreview.title,
        startDate: singleBreakPreview.startDate,
        endDate: singleBreakPreview.endDate,
        category: 'school_holiday',
        childcareNeeded: calcChildcare,
        location: cleanSchool,
        memberIds: [...calcMemberIds],
        note: `${singleBreakPreview.termNote} · ${singleBreakPreview.weekdayCount} weekdays off (Mon–Fri)`,
        sourceTag: '',
        sourceUrl: '',
      },
    ];

    if (calcAddMarkers) {
      items.push(
        {
          id: makeSafeId('mrk'),
          selected: true,
          isDuplicate: isAlreadyInCalendar(
            'school',
            singleBreakPreview.lastDayOfTerm,
            singleBreakPreview.lastDayOfTerm,
            '',
            cleanSchool,
            calcMemberIds
          ),
          title: 'Last day of term',
          startDate: singleBreakPreview.lastDayOfTerm,
          endDate: singleBreakPreview.lastDayOfTerm,
          category: 'school',
          childcareNeeded: false,
          location: cleanSchool,
          memberIds: [...calcMemberIds],
          note: `Break starts ${formatShortDate(singleBreakPreview.startDate)}`,
          sourceTag: '',
          sourceUrl: '',
        },
        {
          id: makeSafeId('mrk'),
          selected: true,
          isDuplicate: isAlreadyInCalendar(
            'school',
            singleBreakPreview.firstDayBack,
            singleBreakPreview.firstDayBack,
            '',
            cleanSchool,
            calcMemberIds
          ),
          title: 'Back to school',
          startDate: singleBreakPreview.firstDayBack,
          endDate: singleBreakPreview.firstDayBack,
          category: 'school',
          childcareNeeded: false,
          location: cleanSchool,
          memberIds: [...calcMemberIds],
          note: `First day back after ${singleBreakPreview.title}`,
          sourceTag: '',
          sourceUrl: '',
        }
      );
    }

    if (stageOnly) {
      setBulkSchool(cleanSchool);
      setBulkMemberIds([...calcMemberIds]);
      setStagedItems(items);
      setReviewContext({
        heading: cleanSchool || 'Calculated from term dates',
        subtitle: `Weekdays only (Mon–Fri) · ${items.length} ${items.length === 1 ? 'item' : 'items'} ready`,
        sourceLabel: 'Term-date calculator',
        summaryNote: 'Double-check dates, school name, and children before importing.',
        sources: [],
      });
      setActiveTool('none');
      return;
    }

    setSavingCalc(true);
    try {
      await batchImportHolidays(items);
      setCalcTitle('');
      setActiveTool('none');
    } catch {
      showToast('Could not save holiday dates. Please try again.', 'error');
    } finally {
      setSavingCalc(false);
    }
  };

  const handleStageFullYearBreaks = () => {
    if (fullYearPreview.length === 0) return;
    const cleanSchool = calcSchool.trim().slice(0, LIMITS.EVENT_LOCATION_MAX);
    const items: StagedHolidayItem[] = [];

    for (const brk of fullYearPreview) {
      const dup = isAlreadyInCalendar(
        'school_holiday',
        brk.startDate,
        brk.endDate,
        '',
        cleanSchool,
        calcMemberIds
      );
      items.push({
        id: makeSafeId('trm'),
        selected: !dup,
        isDuplicate: dup,
        title: brk.title,
        startDate: brk.startDate,
        endDate: brk.endDate,
        category: 'school_holiday',
        childcareNeeded: calcChildcare,
        location: cleanSchool,
        memberIds: [...calcMemberIds],
        note: `${brk.termNote} · ${brk.weekdayCount} weekdays off (Mon–Fri)`,
        sourceTag: '',
        sourceUrl: '',
      });

      if (calcAddMarkers) {
        items.push(
          {
            id: makeSafeId('mrk'),
            selected: true,
            isDuplicate: isAlreadyInCalendar(
              'school',
              brk.lastDayOfTerm,
              brk.lastDayOfTerm,
              '',
              cleanSchool,
              calcMemberIds
            ),
            title: 'Last day of term',
            startDate: brk.lastDayOfTerm,
            endDate: brk.lastDayOfTerm,
            category: 'school',
            childcareNeeded: false,
            location: cleanSchool,
            memberIds: [...calcMemberIds],
            note: `Before ${brk.title}`,
            sourceTag: '',
            sourceUrl: '',
          },
          {
            id: makeSafeId('mrk'),
            selected: true,
            isDuplicate: isAlreadyInCalendar(
              'school',
              brk.firstDayBack,
              brk.firstDayBack,
              '',
              cleanSchool,
              calcMemberIds
            ),
            title: 'Back to school',
            startDate: brk.firstDayBack,
            endDate: brk.firstDayBack,
            category: 'school',
            childcareNeeded: false,
            location: cleanSchool,
            memberIds: [...calcMemberIds],
            note: `After ${brk.title}`,
            sourceTag: '',
            sourceUrl: '',
          }
        );
      }
    }

    items.sort((a, b) => a.startDate.localeCompare(b.startDate));
    setBulkSchool(cleanSchool);
    setBulkMemberIds([...calcMemberIds]);
    setStagedItems(items);
    setReviewContext({
      heading: cleanSchool || `Term-date breaks (${academicYear.replace('-', '–')})`,
      subtitle: `Weekdays only (Mon–Fri) · ${fullYearPreview.length} ${fullYearPreview.length === 1 ? 'holiday' : 'holidays'} calculated`,
      sourceLabel: 'Term-date calculator',
      summaryNote: 'Every break is worked out strictly from your term end and return dates (Mon–Fri).',
      sources: [],
    });
    setActiveTool('none');
  };

  const validInsetRows = useMemo(() => insetRows.filter((r) => Boolean(r.date)), [insetRows]);

  const handleSaveInsetBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validInsetRows.length === 0) return;
    const allSchools = parseSchoolList([...insetSchools, customSchool].join(', '));
    const cleanSchool = allSchools.join(', ').slice(0, LIMITS.EVENT_LOCATION_MAX);
    const items: StagedHolidayItem[] = validInsetRows.map((row) => ({
      id: makeSafeId('ins'),
      selected: true,
      isDuplicate: false,
      title: (row.label.trim() || 'Inset Day').slice(0, LIMITS.EVENT_TITLE_MAX),
      startDate: row.date,
      endDate: row.date,
      category: 'inset',
      childcareNeeded: insetChildcare,
      location: cleanSchool,
      memberIds: [...insetMemberIds],
      note:
        row.note.trim() ||
        (cleanSchool
          ? `${cleanSchool} inset / staff training day`
          : 'School inset / staff training day'),
      sourceTag: '',
      sourceUrl: '',
    }));

    setSavingInsets(true);
    try {
      await batchImportHolidays(items);
      setInsetRows([{ id: makeSafeId('ins'), date: '', label: 'Inset Day', note: '' }]);
      setInsetSchools([]);
      setCustomSchool('');
      setInsetMemberIds([]);
      setActiveTool('none');
    } catch {
      showToast('Could not save inset days. Please try again.', 'error');
    } finally {
      setSavingInsets(false);
    }
  };

  const executeCouncilLookup = async () => {
    const trimmed = councilQuery.trim();
    if (trimmed.length < 2) {
      setLookupRetryAction(null);
      setLookupError('Enter a UK postcode (e.g. ME14 1XQ) or council name (e.g. Leeds, Surrey, Kent).');
      return;
    }

    setLookupError('');
    setLookupRetryAction(null);
    setErrorSources([]);
    setManualAssist(null);
    setLookingUpCouncil(true);
    const cacheKey = `${academicYear}:${trimmed.toLowerCase()}`;
    const COUNCIL_CACHE_STORAGE_KEY = 'rememberthings_council_cache_v1';
    const readCouncilCache = (): Record<string, unknown> | null => {
      try {
        const raw = window.localStorage.getItem(COUNCIL_CACHE_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Record<string, { savedAt?: number; payload?: Record<string, unknown> }>;
        const entry = parsed?.[cacheKey];
        if (!entry?.payload) return null;
        return entry.payload;
      } catch {
        return null;
      }
    };
    const writeCouncilCache = (payload: Record<string, unknown>) => {
      try {
        const raw = window.localStorage.getItem(COUNCIL_CACHE_STORAGE_KEY);
        const parsed = raw
          ? (JSON.parse(raw) as Record<string, { savedAt: number; payload: Record<string, unknown> }>)
          : {};
        const nextEntries = Object.entries(parsed)
          .filter(([k]) => k !== cacheKey)
          .slice(-14);
        nextEntries.push([cacheKey, { savedAt: Date.now(), payload }]);
        window.localStorage.setItem(
          COUNCIL_CACHE_STORAGE_KEY,
          JSON.stringify(Object.fromEntries(nextEntries))
        );
      } catch {
        // ignore storage errors
      }
    };

    try {
      let data: Record<string, any> = {};
      let usedOfflineCache = false;
      try {
        const resp = await fetchWithTimeout(
          resolveApiUrl('/api/council-holidays'),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: trimmed, academicYear }),
          },
          25_000
        );
        const rawText = await resp.text();
        if (rawText.trim()) {
          try {
            data = JSON.parse(rawText) as Record<string, unknown>;
          } catch {
            data = {};
          }
        }
        if (!resp.ok) {
          setLookupError(
            typeof data.error === 'string' && data.error
              ? data.error
              : 'Could not retrieve school holiday dates for that council.'
          );
          if (Array.isArray(data.sources)) setErrorSources(data.sources);
          return;
        }
        if (Array.isArray(data.holidays) && data.holidays.length > 0) {
          writeCouncilCache(data);
        }
      } catch (networkErr) {
        const cachedPayload = readCouncilCache();
        if (!cachedPayload) {
          throw networkErr;
        }
        data = cachedPayload;
        usedOfflineCache = true;
      }

      if (data.status === 'manual_assist' || !Array.isArray(data.holidays) || data.holidays.length === 0) {
        setStagedItems([]);
        setReviewContext(null);
        setManualAssist({
          councilName: String(data.councilName || trimmed),
          officialUrl: typeof data.officialUrl === 'string' ? data.officialUrl : '',
          postcode: typeof data.postcode === 'string' ? data.postcode : '',
          academicYear,
          message:
            data.message ||
            data.summaryNote ||
            'Open the official council link below, copy the term dates text, and paste it straight into the extractor.',
          suggestedDivision: data.suggestedDivision,
          sources: Array.isArray(data.sources) ? data.sources : [],
        });
        setPasteOpen(true);
        return;
      }

      const officialUrl =
        typeof data.officialUrl === 'string' && isSafeHttpUrl(data.officialUrl)
          ? data.officialUrl
          : Array.isArray(data.sources) && data.sources[0]?.url
            ? String(data.sources[0].url)
            : '';

      const mapped = stageCouncilHolidays(
        data.holidays,
        String(data.councilName || trimmed),
        academicYear,
        officialUrl
      );

      const sourceLabel =
        data.sourceMode === 'official-page' || data.sourceMode === 'official-page-parsed'
          ? 'Official council page'
          : 'Web search';

      const subtitleParts = [
        sourceLabel,
        `${academicYear.replace('-', '–')} academic year`,
        `${mapped.length} ${mapped.length === 1 ? 'date' : 'dates'} found`,
      ];
      if (data.resolvedViaPostcode && data.postcode) {
        subtitleParts.unshift(`Matched from ${data.postcode}`);
      }
      if (usedOfflineCache) {
        subtitleParts.push('Offline saved copy');
      } else if (data.cached) {
        subtitleParts.push('Cached');
      }

      setBulkSchool('');
      setBulkMemberIds([]);
      setStagedItems(mapped);
      setReviewContext({
        heading: data.councilName || trimmed,
        subtitle: subtitleParts.join(' · '),
        sourceLabel,
        officialUrl,
        summaryNote:
          data.summaryNote ||
          'Review and assign a school or child if needed before importing. Individual schools may set their own inset days.',
        sources: Array.isArray(data.sources) ? data.sources : [],
        resolvedCouncil: data.councilName,
        resolvedPostcode: data.postcode || '',
        suggestedDivision: data.suggestedDivision,
      });
    } catch (err) {
      setLookupRetryAction('council');
      setLookupError(
        describeNetworkError(err, 'Network error while looking up council dates. Please try again.')
      );
    } finally {
      setLookingUpCouncil(false);
    }
  };

  const handleCouncilLookup = (e: React.FormEvent) => {
    e.preventDefault();
    void executeCouncilLookup();
  };

  const parsePastedTextRequest = async (allowAi: boolean) => {
    const text = pastedText.trim();
    if (text.length < 12) {
      setLookupRetryAction(null);
      setLookupError('Paste at least a line or two of your school or council term dates first.');
      return;
    }

    setLookupError('');
    setLookupRetryAction(null);
    setCanTryAiPaste(false);
    setParsingText(true);
    try {
      const label =
        manualAssist?.councilName ||
        councilQuery.trim() ||
        household?.councilName ||
        'School term dates';

      const resp = await fetchWithTimeout(
        resolveApiUrl('/api/parse-holiday-text'),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            councilName: label,
            academicYear,
            allowAi,
          }),
        },
        25_000
      );
      const rawText = await resp.text();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let data: Record<string, any> = {};
      if (rawText.trim()) {
        try {
          data = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          data = {};
        }
      }
      if (!resp.ok || !Array.isArray(data.holidays) || data.holidays.length === 0) {
        setLookupError(
          typeof data.error === 'string' && data.error
            ? data.error
            : 'No holiday dates could be read from that text.'
        );
        if (data?.canTryAi) setCanTryAiPaste(true);
        return;
      }

      const officialUrl =
        manualAssist?.officialUrl && isSafeHttpUrl(manualAssist.officialUrl)
          ? manualAssist.officialUrl
          : '';
      const mapped = stageCouncilHolidays(
        data.holidays,
        String(data.councilName || label),
        academicYear,
        officialUrl
      );

      setBulkSchool('');
      setBulkMemberIds([]);
      setStagedItems(mapped);
      setReviewContext({
        heading: String(data.councilName || label),
        subtitle: `Pasted text · ${academicYear.replace('-', '–')} academic year · ${mapped.length} ${mapped.length === 1 ? 'date' : 'dates'} extracted`,
        sourceLabel: 'Pasted text',
        officialUrl,
        summaryNote:
          data.summaryNote ||
          'Review each row carefully before importing to your shared household calendar.',
        sources: manualAssist?.sources || [],
        resolvedCouncil: manualAssist?.councilName || undefined,
        resolvedPostcode: manualAssist?.postcode || undefined,
        suggestedDivision: manualAssist?.suggestedDivision,
      });
      setPasteOpen(false);
      setPastedText('');
      setCanTryAiPaste(false);
      setManualAssist(null);
    } catch (err) {
      setLookupRetryAction(allowAi ? 'paste-ai' : 'paste-text');
      setLookupError(
        describeNetworkError(err, 'Network error while parsing pasted text. Please try again.')
      );
    } finally {
      setParsingText(false);
    }
  };

  const handleParsePastedText = (e: React.FormEvent) => {
    e.preventDefault();
    void parsePastedTextRequest(false);
  };

  const handleICSFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLookupError('');
    setLookupRetryAction(null);
    setErrorSources([]);
    if (file.size === 0) {
      setLookupError('That calendar file is empty. Please export a fresh .ics file and try again.');
      e.target.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setLookupError('Calendar file is too large (maximum 2 MB).');
      e.target.value = '';
      return;
    }
    const lowerName = file.name.toLowerCase();
    const looksLikeIcsMime =
      !file.type ||
      file.type === 'text/calendar' ||
      file.type === 'application/ics' ||
      file.type.startsWith('text/');
    if (!lowerName.endsWith('.ics') && !lowerName.endsWith('.ical') && !looksLikeIcsMime) {
      setLookupError('Please select a valid .ics iCalendar file.');
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      if (!text.includes('BEGIN:VCALENDAR') && !text.includes('BEGIN:VEVENT')) {
        setLookupError('That file does not look like a standard iCalendar (.ics) export.');
        return;
      }
      const parsed = parseICSFileContent(text, existingSignatures.tags).map((item) => {
        const dup =
          item.isDuplicate ||
          isAlreadyInCalendar(item.category, item.startDate, item.endDate, item.sourceTag, '', []);
        return { ...item, location: '', memberIds: [], isDuplicate: dup, selected: !dup };
      });
      if (parsed.length === 0) {
        setLookupError('No valid calendar events were found inside that .ics file.');
      } else {
        setBulkSchool('');
        setBulkMemberIds([]);
        setStagedItems(parsed);
        setReviewContext({
          heading: `Calendar file: ${file.name}`,
          subtitle: `${parsed.length} events parsed locally in your browser`,
          sourceLabel: 'Local .ics file',
          summaryNote: 'Assign a school name or child below if this file is for one specific school.',
          sources: [],
        });
      }
    } catch {
      setLookupError('Unable to read that .ics file. Ensure it is a standard iCalendar export.');
    } finally {
      e.target.value = '';
    }
  };

  const updateStagedRow = (id: string, patch: Partial<StagedHolidayItem>) => {
    setStagedItems((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next = { ...row, ...patch };
        if (next.endDate < next.startDate) next.endDate = next.startDate;
        const dup = isAlreadyInCalendar(
          next.category,
          next.startDate,
          next.endDate,
          next.sourceTag,
          next.location || '',
          next.memberIds || []
        );
        return { ...next, isDuplicate: dup };
      })
    );
  };

  const applyBulkAssignment = () => {
    const schoolVal = bulkSchool.trim().slice(0, LIMITS.EVENT_LOCATION_MAX);
    const membersVal = bulkMemberIds;
    setStagedItems((prev) =>
      prev.map((row) => {
        if (row.category === 'bank_holiday') return row;
        const dup = isAlreadyInCalendar(
          row.category,
          row.startDate,
          row.endDate,
          row.sourceTag,
          schoolVal,
          membersVal
        );
        return {
          ...row,
          location: schoolVal,
          memberIds: [...membersVal],
          isDuplicate: dup,
          selected: row.isDuplicate && !dup ? true : row.selected,
        };
      })
    );
    showToast('Applied school & child assignment to staged rows');
  };

  const selectedCount = stagedItems.filter((i) => i.selected).length;

  const handleImportSelected = async () => {
    if (selectedCount === 0) return;
    setImporting(true);
    try {
      const imported = await batchImportHolidays(stagedItems);
      if (imported > 0) {
        if (
          reviewContext?.resolvedCouncil &&
          household &&
          (household.councilName !== reviewContext.resolvedCouncil ||
            (reviewContext.resolvedPostcode &&
              household.councilPostcode !== reviewContext.resolvedPostcode))
        ) {
          await updateHouseholdSettings({
            councilName: reviewContext.resolvedCouncil,
            councilPostcode: reviewContext.resolvedPostcode || household.councilPostcode,
          });
        }
        setStagedItems([]);
        setReviewContext(null);
        setSetupOpen(false);
      }
    } catch {
      showToast('Failed to import selected dates. Please try again.', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleSaveDefaultCouncil = async () => {
    if (!reviewContext?.resolvedCouncil) return;
    try {
      await updateHouseholdSettings({
        councilName: reviewContext.resolvedCouncil,
        councilPostcode: reviewContext.resolvedPostcode || household?.councilPostcode || '',
        bankHolidayRegion: reviewContext.suggestedDivision || household?.bankHolidayRegion,
      });
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not save default council.'), 'error');
    }
  };

  // School & clubs events (school + sports)
  const matchesSchoolAndChild = (ev: FamilyEvent) => {
    if (schoolFilter !== 'all') {
      if (schoolFilter === '__none__') {
        if (ev.location.trim()) return false;
      } else if (
        !parseSchoolList(ev.location).some((s) => s.toLowerCase() === schoolFilter.toLowerCase())
      ) {
        return false;
      }
    }
    if (childFilter !== 'all') {
      if (childFilter === '__everyone__') {
        if (ev.memberIds.length !== 0) return false;
      } else if (ev.memberIds.length > 0 && !ev.memberIds.includes(childFilter)) {
        return false;
      }
    }
    return true;
  };

  const schoolAndClubEvents = useMemo(() => {
    const q = eventsQuery.trim().toLowerCase();
    return events
      .filter((e) => e.category === 'school' || e.category === 'sports')
      .filter((e) => (eventsCatFilter === 'all' ? true : e.category === eventsCatFilter))
      .filter(matchesSchoolAndChild)
      .filter((e) => {
        if (!q) return true;
        return (
          e.title.toLowerCase().includes(q) ||
          e.location.toLowerCase().includes(q) ||
          e.notes.toLowerCase().includes(q)
        );
      });
  }, [events, eventsCatFilter, schoolFilter, childFilter, eventsQuery]);

  const upcomingSchoolEvents = useMemo(
    () =>
      schoolAndClubEvents
        .filter((e) => e.endDate >= todayISO)
        .sort((a, b) => {
          if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
          return (a.startTime || '').localeCompare(b.startTime || '');
        }),
    [schoolAndClubEvents, todayISO]
  );

  const pastSchoolEvents = useMemo(
    () =>
      schoolAndClubEvents
        .filter((e) => e.endDate < todayISO)
        .sort((a, b) => b.startDate.localeCompare(a.startDate)),
    [schoolAndClubEvents, todayISO]
  );

  // Term dates & inset days ONLY (UK bank holidays have moved to Family & settings)
  const savedSchoolBreaks = useMemo(() => {
    return events
      .filter((e) => e.category === 'school_holiday' || e.category === 'inset')
      .filter((e) => (showPastTerms ? true : e.endDate >= todayISO))
      .filter((e) => {
        if (termsFilter === 'all') return true;
        if (termsFilter === 'childcare') return e.childcareNeeded;
        return e.category === termsFilter;
      })
      .filter(matchesSchoolAndChild)
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
  }, [events, termsFilter, schoolFilter, childFilter, showPastTerms, todayISO]);

  const allUpcomingBreaks = useMemo(
    () =>
      events
        .filter(
          (e) =>
            (e.category === 'school_holiday' || e.category === 'inset') && e.endDate >= todayISO
        )
        .sort((a, b) => a.startDate.localeCompare(b.startDate)),
    [events, todayISO]
  );

  const nextBreak = allUpcomingBreaks[0] || null;
  const totalUpcomingEventsCount = useMemo(
    () =>
      events.filter(
        (e) => (e.category === 'school' || e.category === 'sports') && e.endDate >= todayISO
      ).length,
    [events, todayISO]
  );

  // School kit, uniform & quick reminders (reuses existing Firestore reminders with topic === 'school')
  const schoolReminders = useMemo(() => {
    return reminders
      .filter((r) => r.topic === 'school')
      .filter((r) => {
        if (childFilter === 'all') return true;
        if (childFilter === '__everyone__') return r.memberIds.length === 0;
        return r.memberIds.length === 0 || r.memberIds.includes(childFilter);
      })
      .sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.dueDate) return -1;
        if (b.dueDate) return 1;
        return a.title.localeCompare(b.title);
      });
  }, [reminders, childFilter]);

  const activeKitReminders = useMemo(
    () => schoolReminders.filter((r) => !r.completed),
    [schoolReminders]
  );
  const completedKitReminders = useMemo(
    () => schoolReminders.filter((r) => r.completed),
    [schoolReminders]
  );

  const kitCandidateDate = kitDueDate || (kitRecurrence !== 'none' ? todayISO : '');

  const kitDayOffResolution = useMemo(() => {
    if (!kitCandidateDate) return null;
    const reason = findSchoolDayOffReason(
      kitCandidateDate,
      kitMemberIds,
      events,
      publicBankHolidays,
      allChildIds
    );
    if (!reason) return null;
    const resolved = resolveNextTermTimeSchoolDate(
      kitCandidateDate,
      kitRecurrence,
      kitRecurrenceConfig,
      kitMemberIds,
      events,
      publicBankHolidays,
      { includeAnchor: true, allChildIds }
    );
    return { date: kitCandidateDate, reason, resolved };
  }, [
    kitCandidateDate,
    kitMemberIds,
    kitRecurrence,
    kitRecurrenceConfig,
    events,
    publicBankHolidays,
    allChildIds,
  ]);

  const resetKitForm = () => {
    setEditingKitId(null);
    setEditingKitCompleted(0);
    setKitTitle('');
    setKitDueDate('');
    setKitNotes('');
    setKitMemberIds([]);
    setKitPinned(false);
    setKitAutoSkipHolidays(true);
    setKitRecurrence('none');
    setKitRecurrenceConfig(null);
    setKitComposerOpen(false);
  };

  const startEditKit = (rem: ReminderNote) => {
    const childIdSet = new Set(childProfiles.map((p) => p.id));
    setEditingKitId(rem.id);
    setEditingKitCompleted(rem.recurrenceCompleted ?? 0);
    setKitTitle(rem.title);
    setKitDueDate(rem.dueDate);
    setKitNotes(rem.notes);
    setKitMemberIds(rem.memberIds.filter((id) => childIdSet.has(id)));
    setKitPinned(rem.pinned);
    setKitAutoSkipHolidays(true);
    setKitRecurrence(rem.recurrence ?? 'none');
    setKitRecurrenceConfig(rem.recurrenceConfig ?? null);
    setConfirmDeleteKitId(null);
    setKitComposerOpen(true);
    setSubTab('events');
    requestAnimationFrame(() => {
      kitFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const handleSubmitKitReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = kitTitle.trim().slice(0, LIMITS.REMINDER_TITLE_MAX);
    if (!cleanTitle) return;

    const effectiveDueDate = kitDueDate || (kitRecurrence !== 'none' ? todayISO : '');
    if (
      kitRecurrence !== 'none' &&
      kitRecurrenceConfig?.endType === 'date' &&
      kitRecurrenceConfig.endDate &&
      effectiveDueDate &&
      kitRecurrenceConfig.endDate < effectiveDueDate
    ) {
      showToast('Repeat end date must be on or after the due date.', 'error');
      return;
    }

    const childIdSet = new Set(childProfiles.map((p) => p.id));
    const cleanMemberIds = kitMemberIds.filter((id) => childIdSet.has(id));

    let finalDueDate = effectiveDueDate;
    let toastMessage: string | undefined;

    if (kitAutoSkipHolidays && effectiveDueDate) {
      const res = resolveNextTermTimeSchoolDate(
        effectiveDueDate,
        kitRecurrence,
        kitRecurrenceConfig,
        cleanMemberIds,
        events,
        publicBankHolidays,
        { includeAnchor: true, allChildIds }
      );
      if (res.exceededEndDate) {
        showToast(
          'All repeat dates fall on holidays or inset days before the repeat end date.',
          'error'
        );
        return;
      }
      if (res.wasAdjusted) {
        finalDueDate = res.nextDate;
        const note = formatSkippedReasonNote(res.skippedCount, res.uniqueTitles);
        toastMessage = `${editingKitId ? 'Updated' : 'Saved'} for ${formatShortDate(res.nextDate)}${
          note ? ` (${note})` : ''
        }`;
      }
    }

    const payload = {
      title: cleanTitle,
      topic: 'school' as const,
      dueDate: finalDueDate,
      pinned: kitPinned,
      memberIds: cleanMemberIds,
      notes: kitNotes.trim().slice(0, LIMITS.REMINDER_NOTES_MAX),
      recurrence: kitRecurrence,
      recurrenceConfig: kitRecurrence !== 'none' ? kitRecurrenceConfig : null,
      recurrenceCompleted: editingKitId && kitRecurrence !== 'none' ? editingKitCompleted : 0,
      ...(toastMessage ? { toastMessage } : {}),
    };

    setSavingKit(true);
    try {
      if (editingKitId) {
        await updateReminder(editingKitId, payload);
      } else {
        await addReminder(payload);
      }
      resetKitForm();
    } finally {
      setSavingKit(false);
    }
  };

  const handleSkipKitDayOff = async (
    rem: ReminderNote,
    nextDate: string,
    reasonTitle: string
  ) => {
    const isRec = Boolean(rem.recurrence && rem.recurrence !== 'none');
    await updateReminder(rem.id, {
      title: rem.title,
      topic: rem.topic,
      dueDate: nextDate,
      pinned: rem.pinned,
      memberIds: rem.memberIds,
      notes: rem.notes,
      recurrence: isRec ? rem.recurrence : 'none',
      recurrenceConfig: isRec ? rem.recurrenceConfig ?? null : null,
      recurrenceCompleted: isRec ? rem.recurrenceCompleted ?? 0 : 0,
      toastMessage: `Moved to ${formatShortDate(nextDate)} (skipped ${reasonTitle})`,
    });
  };

  const handleDeleteKit = async (id: string) => {
    if (confirmDeleteKitId !== id) {
      setConfirmDeleteKitId(id);
      return;
    }
    await deleteReminder(id);
    if (editingKitId === id) {
      resetKitForm();
    }
    setConfirmDeleteKitId(null);
  };

  const renderEventRow = (ev: FamilyEvent, showCountdown = true) => {
    const cat = CATEGORY_MAP[ev.category] || CATEGORY_MAP.school;
    const daysAway = diffDaysISO(todayISO, ev.startDate);
    const repeatSummary =
      ev.recurrence && ev.recurrence !== 'none'
        ? formatRecurrenceSummary(ev.recurrence, ev.recurrenceConfig)
        : '';
    return (
      <div key={ev.id} className="px-4 sm:px-5 py-3.5 space-y-2">
        <button
          type="button"
          onClick={() => onEditEvent(ev)}
          className="w-full text-left flex items-center justify-between gap-3.5 group"
        >
          <div className="min-w-0 flex items-center gap-3 flex-1">
            {ev.memberIds.length > 0 ? (
              <MemberAvatarStack
                memberIds={ev.memberIds}
                profileMap={profileMap}
                size="lg"
                className="shrink-0"
              />
            ) : (
              <span
                className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${cat.tintClass}`}
                aria-hidden="true"
              >
                <span className={`w-2.5 h-2.5 rounded-full ${cat.dotClass}`} />
              </span>
            )}
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 transition-colors">
                  {ev.title}
                </p>
                {ev.location && (
                  <span className="text-xs text-stone-500 dark:text-stone-400">· {ev.location}</span>
                )}
              </div>
              <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className={`font-medium ${cat.textClass}`}>{cat.shortLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{formatDateRange(ev.startDate, ev.endDate)}</span>
                {!ev.allDay && ev.startTime && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {ev.startTime}
                      {ev.endTime ? `–${ev.endTime}` : ''}
                    </span>
                  </>
                )}
                {repeatSummary && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-stone-600 dark:text-stone-300">
                      <Repeat className="w-3 h-3 shrink-0" />
                      {repeatSummary}
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>
          {showCountdown && (
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-medium text-stone-700 dark:text-stone-300 tabular-nums whitespace-nowrap">
                {formatCountdown(daysAway)}
              </span>
              <span className={`w-2 h-2 rounded-full shrink-0 ${cat.dotClass}`} aria-hidden="true" />
            </div>
          )}
        </button>

        {ev.checklist.length > 0 && (
          <ul className="space-y-1 pl-[52px]">
            {ev.checklist.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => void toggleEventChecklistItem(ev, item.id)}
                  className="inline-flex items-center gap-2 text-xs text-stone-700 dark:text-stone-300 hover:text-stone-950 dark:hover:text-white text-left"
                >
                  {item.done ? (
                    <CheckSquare className="w-3.5 h-3.5 text-brand-700 dark:text-gold-400 shrink-0" />
                  ) : (
                    <Square className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                  )}
                  <span className={item.done ? 'line-through text-stone-400' : ''}>{item.text}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  const renderBreakRow = (ev: FamilyEvent) => {
    const cat = CATEGORY_MAP[ev.category] || CATEGORY_MAP.school_holiday;
    const isHolidaySpan = ev.category === 'school_holiday';
    const weekdaysOff = countWeekdaysISO(ev.startDate, ev.endDate);
    const spanDays = diffDaysISO(ev.startDate, ev.endDate) + 1;
    const daysAway = diffDaysISO(todayISO, ev.startDate);
    const isActiveNow = ev.startDate <= todayISO && ev.endDate >= todayISO;

    return (
      <button
        key={ev.id}
        type="button"
        onClick={() => onEditEvent(ev)}
        className="w-full px-4 sm:px-5 py-3.5 text-left flex items-center justify-between gap-3.5 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] transition-colors"
      >
        <div className="min-w-0 flex items-center gap-3 flex-1">
          {ev.memberIds.length > 0 ? (
            <MemberAvatarStack
              memberIds={ev.memberIds}
              profileMap={profileMap}
              size="lg"
              className="shrink-0"
            />
          ) : (
            <span
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${cat.tintClass}`}
              aria-hidden="true"
            >
              <span className={`w-2.5 h-2.5 rounded-full ${cat.dotClass}`} />
            </span>
          )}
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">{ev.title}</p>
              {ev.location && (
                <span className="text-xs font-medium text-stone-600 dark:text-stone-300">
                  · {ev.location}
                </span>
              )}
            </div>
            <p className="text-xs text-stone-500 dark:text-stone-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
              <span className={`font-medium ${cat.textClass}`}>{cat.label}</span>
              <span aria-hidden="true">·</span>
              <span>{formatDateRange(ev.startDate, ev.endDate)}</span>
              <span aria-hidden="true">·</span>
              <span>
                {isHolidaySpan && weekdaysOff > 0
                  ? `${weekdaysOff} ${weekdaysOff === 1 ? 'weekday' : 'weekdays'}`
                  : `${spanDays} ${spanDays === 1 ? 'day' : 'days'}`}
              </span>
              {ev.childcareNeeded && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-orange-800 dark:text-orange-300 font-medium">
                    Childcare needed
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="text-right text-xs tabular-nums whitespace-nowrap shrink-0">
          <span
            className={
              isActiveNow
                ? 'text-brand-700 dark:text-gold-400 font-semibold'
                : 'text-stone-700 dark:text-stone-300 font-medium'
            }
          >
            {isActiveNow ? 'Happening now' : formatCountdown(daysAway)}
          </span>
          <span className="block text-[11px] text-stone-400 dark:text-stone-500">
            {ev.startDate.slice(0, 4)}
          </span>
        </div>
      </button>
    );
  };

  const renderKitRow = (rem: ReminderNote) => {
    const overdue = !rem.completed && rem.dueDate && rem.dueDate < todayISO;
    const isRecurring = Boolean(rem.recurrence && rem.recurrence !== 'none');
    const repeatSummary = isRecurring
      ? formatRecurrenceSummary(rem.recurrence, rem.recurrenceConfig, rem.recurrenceCompleted)
      : '';
    const isEditingThis = editingKitId === rem.id;
    const dayOff =
      !rem.completed && rem.dueDate
        ? findSchoolDayOffReason(
            rem.dueDate,
            rem.memberIds,
            events,
            publicBankHolidays,
            allChildIds
          )
        : null;
    const dayOffNext =
      dayOff && rem.dueDate
        ? resolveNextTermTimeSchoolDate(
            rem.dueDate,
            rem.recurrence,
            rem.recurrenceConfig,
            rem.memberIds,
            events,
            publicBankHolidays,
            { includeAnchor: true, allChildIds }
          )
        : null;
    const canQuickSkip = Boolean(dayOff && dayOffNext?.wasAdjusted && !dayOffNext.exceededEndDate);
    const hasMeta = Boolean(rem.dueDate || repeatSummary || dayOff || rem.pinned);
    return (
      <div
        key={rem.id}
        className={`px-5 py-3 flex items-start justify-between gap-3 transition-colors ${
          isEditingThis
            ? 'bg-brand-50/60 dark:bg-brand-950/30'
            : 'hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45]'
        }`}
      >
        <div className="flex items-start gap-3 flex-1 min-w-0">
          <button
            type="button"
            onClick={() => void toggleReminderComplete(rem)}
            title={
              rem.completed
                ? `Mark ${rem.title} incomplete`
                : isRecurring
                  ? 'Tick off to move due date to the next cycle'
                  : `Mark ${rem.title} complete`
            }
            aria-label={
              rem.completed
                ? `Mark ${rem.title} incomplete`
                : isRecurring
                  ? `Tick off ${rem.title} and move due date to the next cycle`
                  : `Mark ${rem.title} complete`
            }
            className="mt-0.5 p-0.5 -m-0.5 rounded text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0 transition-colors"
          >
            {rem.completed ? (
              <CheckSquare className="w-4 h-4 text-brand-700 dark:text-gold-400" />
            ) : (
              <Square className="w-4 h-4" />
            )}
          </button>

          <div className="flex-1 min-w-0 space-y-1.5">
            <button
              type="button"
              onClick={() => startEditKit(rem)}
              className="text-left w-full min-w-0 flex items-start gap-2.5 group"
            >
              {rem.memberIds.length > 0 && (
                <MemberAvatarStack
                  memberIds={rem.memberIds}
                  profileMap={profileMap}
                  size="md"
                  muted={rem.completed}
                  className="mt-0.5 shrink-0"
                />
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <div
                  className={`text-sm font-medium transition-colors ${
                    rem.completed
                      ? 'line-through text-stone-400 dark:text-stone-500'
                      : 'text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400'
                  }`}
                >
                  {rem.title}
                </div>
              {hasMeta && (
                <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  {rem.dueDate && (
                    <span className={overdue ? 'text-rose-700 dark:text-rose-400 font-medium' : ''}>
                      {overdue ? 'Overdue · ' : 'Due '}
                      {formatShortDate(rem.dueDate)}
                    </span>
                  )}
                  {repeatSummary && (
                    <>
                      {rem.dueDate && <span aria-hidden="true">·</span>}
                      <span className="inline-flex items-center gap-1 text-stone-600 dark:text-stone-300">
                        <Repeat className="w-3 h-3 shrink-0" />
                        {repeatSummary}
                      </span>
                    </>
                  )}
                  {dayOff && (
                    <>
                      {(rem.dueDate || repeatSummary) && <span aria-hidden="true">·</span>}
                      <span className="text-amber-800 dark:text-amber-300 font-medium">
                        Off school ({dayOff.title})
                      </span>
                    </>
                  )}
                  {rem.pinned && (
                    <>
                      {(rem.dueDate || repeatSummary || dayOff) && <span aria-hidden="true">·</span>}
                      <span className="text-gold-700 dark:text-gold-400 font-medium">Pinned</span>
                    </>
                  )}
                </p>
              )}
              {rem.notes && (
                <p className="text-xs text-stone-500 dark:text-stone-400 leading-relaxed">
                  {rem.notes}
                </p>
              )}
              </div>
            </button>

            {canQuickSkip && dayOff && dayOffNext && (
              <div>
                <button
                  type="button"
                  onClick={() => void handleSkipKitDayOff(rem, dayOffNext.nextDate, dayOff.title)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-brand-800 dark:text-gold-300 bg-gold-100/90 dark:bg-gold-400/15 hover:bg-gold-200/80 dark:hover:bg-gold-400/25 border border-gold-300/80 dark:border-gold-400/30 rounded-lg transition-colors"
                >
                  <CalendarOff className="w-3 h-3 shrink-0" aria-hidden="true" />
                  Skip to {formatShortDate(dayOffNext.nextDate)}
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!rem.completed && (
            <button
              type="button"
              onClick={() => void toggleReminderPin(rem)}
              title={rem.pinned ? 'Unpin item' : 'Pin item'}
              aria-label={rem.pinned ? 'Unpin item' : 'Pin item'}
              className={`p-1.5 rounded-lg transition-colors ${
                rem.pinned
                  ? 'text-gold-600 dark:text-gold-400 bg-amber-50 dark:bg-amber-950/35'
                  : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-[#ECE6D6] dark:hover:bg-[#223250]'
              }`}
            >
              <Pin className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDeleteKit(rem.id)}
            aria-label={`Delete ${rem.title}`}
            className={`px-2 py-1.5 text-xs rounded-lg transition-colors inline-flex items-center gap-1 ${
              confirmDeleteKitId === rem.id
                ? 'bg-rose-600 text-white'
                : 'text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-[#ECE6D6] dark:hover:bg-[#223250]'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {confirmDeleteKitId === rem.id && <span>Delete</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3 sm:space-y-3.5">
      {/* Shared datalist for saved school name suggestions */}
      <datalist id="rememberthings-saved-schools">
        {savedSchools.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      <PageHeader
        title="School"
        subtitle={`${totalUpcomingEventsCount} events · ${allUpcomingBreaks.length} breaks · ${activeKitReminders.length} kit${household?.councilName ? ` · ${household.councilName}` : ''}`}
        actions={
          <button
            type="button"
            onClick={() => onAddEvent({ category: 'school' })}
            className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[38px] text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 rounded-xl transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add school event
          </button>
        }
      />

      {/* TUCKED-AWAY SCHOOL SETUP DRAWER (Council import, paste extractor, school .ics, tool shortcuts) */}
      {setupOpen && (
        <section className="bg-white dark:bg-[#152036] border border-[#D9D1C3] dark:border-[#3E372F] rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
                School setup &amp; yearly term-date imports
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Import your local council’s term dates once a year, paste dates from a school letter, or upload a school .ics calendar.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSetupOpen(false)}
              aria-label="Close school setup"
              className="p-1.5 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Council lookup */}
            <div className="lg:col-span-7 space-y-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                  Find local council term dates
                </h3>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Enter a UK postcode (resolves via GOV.UK to your local education authority) or council name.
                </p>
              </div>

              <form onSubmit={handleCouncilLookup} className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={councilQuery}
                    onChange={(e) => setCouncilQuery(e.target.value)}
                    placeholder="Postcode or local council"
                    aria-label="UK postcode or local council name"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                  />
                </div>

                <select
                  aria-label="Academic year"
                  value={academicYear}
                  onChange={(e) => setAcademicYear(e.target.value)}
                  className="px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                >
                  {ACADEMIC_YEARS.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr.replace('-', '–')}
                    </option>
                  ))}
                </select>

                <button
                  type="submit"
                  disabled={lookingUpCouncil || councilQuery.trim().length < 2}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap shrink-0"
                >
                  {lookingUpCouncil ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Looking up...
                    </>
                  ) : (
                    'Find dates'
                  )}
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#ECE6D6] dark:border-[#223250] text-xs">
                <span className="text-stone-500 dark:text-stone-400">
                  {household?.councilName ? (
                    <>
                      Saved council:{' '}
                      <strong className="font-medium text-stone-700 dark:text-stone-200">
                        {household.councilName}
                      </strong>
                      {household.councilPostcode ? ` · ${household.councilPostcode}` : ''}
                    </>
                  ) : (
                    'Checks official .gov.uk council pages first'
                  )}
                </span>

                <button
                  type="button"
                  onClick={() => {
                    setPasteOpen((o) => !o);
                    if (!pasteOpen) {
                      if (pasteFocusTimerRef.current !== null) {
                        window.clearTimeout(pasteFocusTimerRef.current);
                      }
                      pasteFocusTimerRef.current = window.setTimeout(() => {
                        pasteFocusTimerRef.current = null;
                        pasteBoxRef.current?.focus();
                      }, 60);
                    }
                  }}
                  className="inline-flex items-center gap-1 font-medium text-brand-800 dark:text-gold-400 hover:underline whitespace-nowrap"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  Paste term dates text
                  {pasteOpen ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Right column: .ics upload + calculator / inset shortcuts + bank holidays link */}
            <div className="lg:col-span-5 lg:pl-5 lg:border-l border-[#ECE6D6] dark:border-[#223250] space-y-3 flex flex-col justify-between">
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                  Other import &amp; entry tools
                </h3>
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".ics,text/calendar"
                    onChange={handleICSFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload school .ics
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTool('term_calc');
                      setSetupOpen(false);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
                  >
                    <Calculator className="w-3.5 h-3.5" />
                    Term-date calculator
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTool('inset_batch');
                      setSetupOpen(false);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    Batch inset days
                  </button>
                </div>
              </div>

              {onOpenSettings && (
                <p className="text-[11px] text-stone-500 dark:text-stone-400 pt-2 border-t border-[#ECE6D6] dark:border-[#223250]">
                  Looking for UK bank holidays?{' '}
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="font-medium text-brand-700 dark:text-gold-400 hover:underline"
                  >
                    Manage in Family &amp; settings
                  </button>
                  .
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Inline lookup error feedback */}
      {lookupError && (
        <div className="bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900 rounded-2xl px-4 py-3.5 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm text-rose-800 dark:text-rose-200">{lookupError}</p>
            <div className="flex items-center gap-2 shrink-0">
              {lookupRetryAction && (
                <button
                  type="button"
                  disabled={lookingUpCouncil || parsingText}
                  onClick={() => {
                    if (lookupRetryAction === 'council') void executeCouncilLookup();
                    else if (lookupRetryAction === 'paste-ai') void parsePastedTextRequest(true);
                    else void parsePastedTextRequest(false);
                  }}
                  className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-100 hover:bg-rose-200 dark:bg-rose-900/60 dark:hover:bg-rose-900 text-rose-900 dark:text-rose-100 disabled:opacity-50 whitespace-nowrap"
                >
                  Try again
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setLookupError('');
                  setLookupRetryAction(null);
                  setErrorSources([]);
                }}
                aria-label="Dismiss error"
                className="p-1 text-rose-500 hover:text-rose-800 dark:hover:text-rose-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          {errorSources.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {errorSources
                .filter((s) => isSafeHttpUrl(s.url))
                .map((s) => (
                  <a
                    key={s.url}
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 underline"
                  >
                    {s.title}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Official Council Manual Assist + Paste Term Dates Panel */}
      {(manualAssist || pasteOpen) && (
        <section className="bg-white dark:bg-[#152036] border border-amber-300/80 dark:border-amber-800/80 rounded-2xl overflow-hidden">
          {manualAssist && (
            <div className="px-5 py-4 bg-amber-50/70 dark:bg-amber-950/25 border-b border-[#ECE6D6] dark:border-[#223250] flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <h3 className="font-display text-sm font-bold text-stone-900 dark:text-stone-100">
                  {manualAssist.councilName} · {manualAssist.academicYear.replace('-', '–')}
                  {manualAssist.postcode ? ` (${manualAssist.postcode})` : ''}
                </h3>
                <p className="text-xs text-stone-700 dark:text-stone-300 leading-relaxed">
                  {manualAssist.message}
                </p>
              </div>
              {manualAssist.officialUrl && isSafeHttpUrl(manualAssist.officialUrl) && (
                <a
                  href={manualAssist.officialUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 rounded-xl transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
                >
                  Open official .gov.uk page
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          <form onSubmit={handleParsePastedText} className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="font-display text-sm font-bold text-stone-900 dark:text-stone-100">
                  Paste term dates text
                </h4>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Paste holiday tables or term end/return sentences (e.g. &ldquo;term ends 18 December 2026, back 4 January 2027&rdquo;) for{' '}
                  <span className="tabular-nums font-medium">{academicYear.replace('-', '–')}</span> — weekday holidays are calculated automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPasteOpen(false);
                  setManualAssist(null);
                }}
                aria-label="Close paste panel"
                className="p-1.5 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <textarea
              ref={pasteBoxRef}
              rows={4}
              value={pastedText}
              onChange={(e) => {
                setPastedText(e.target.value);
                if (canTryAiPaste) setCanTryAiPaste(false);
              }}
              placeholder="Paste term dates or school holiday text"
              className="w-full px-3.5 py-2.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 resize-y"
            />

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setPastedText('');
                  setCanTryAiPaste(false);
                  setPasteOpen(false);
                  setManualAssist(null);
                }}
                className="px-3.5 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
              >
                Cancel
              </button>
              {canTryAiPaste && (
                <button
                  type="button"
                  disabled={parsingText || pastedText.trim().length < 12}
                  onClick={() => void parsePastedTextRequest(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-brand-800 dark:text-gold-400 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-55 rounded-xl transition-colors whitespace-nowrap"
                >
                  Try AI text reader (uses quota)
                </button>
              )}
              <button
                type="submit"
                disabled={parsingText || pastedText.trim().length < 12}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-55 rounded-xl transition-colors whitespace-nowrap"
              >
                {parsingText ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Extracting...
                  </>
                ) : (
                  <>
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    Extract dates to review
                  </>
                )}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* PANEL A: TERM-DATE -> WEEKDAY SCHOOL HOLIDAY CALCULATOR */}
      {activeTool === 'term_calc' && (
        <section className="bg-white dark:bg-[#152036] border border-brand-500/60 dark:border-brand-700 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#ECE6D6] dark:border-[#223250] bg-brand-50/55 dark:bg-brand-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
                Calculate school holidays from term dates
              </h3>
              <p className="text-xs text-stone-600 dark:text-stone-300">
                Weekdays only (Mon–Fri). For example, term ending Fri 18 Dec and back Mon 4 Jan gives Mon 21 Dec – Fri 1 Jan (10 weekdays).
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex p-0.5 bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-xs">
                <button
                  type="button"
                  onClick={() => setCalcMode('single')}
                  className={`px-3 py-1 rounded-lg font-medium transition-colors whitespace-nowrap ${
                    calcMode === 'single'
                      ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-950'
                      : 'text-stone-600 dark:text-stone-400'
                  }`}
                >
                  Single break
                </button>
                <button
                  type="button"
                  onClick={() => setCalcMode('full_year')}
                  className={`px-3 py-1 rounded-lg font-medium transition-colors whitespace-nowrap ${
                    calcMode === 'full_year'
                      ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-950'
                      : 'text-stone-600 dark:text-stone-400'
                  }`}
                >
                  Full year terms
                </button>
              </div>
              <button
                type="button"
                onClick={() => setActiveTool('none')}
                aria-label="Close term-date calculator"
                className="p-1.5 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="p-5 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="calc-school"
                  className="block text-xs font-medium text-stone-700 dark:text-stone-300"
                >
                  School name <span className="text-stone-400 font-normal">(optional)</span>
                </label>
                <input
                  id="calc-school"
                  type="text"
                  list="rememberthings-saved-schools"
                  maxLength={LIMITS.EVENT_LOCATION_MAX}
                  value={calcSchool}
                  onChange={(e) => setCalcSchool(e.target.value)}
                  placeholder="School name"
                  className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                />
                {savedSchools.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {savedSchools.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setCalcSchool(s)}
                        className={`px-2 py-0.5 text-[11px] rounded-lg border transition-colors ${
                          calcSchool.trim().toLowerCase() === s.toLowerCase()
                            ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-950 border-stone-900 dark:border-stone-100'
                            : 'text-stone-600 dark:text-stone-300 border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {renderChildSelector('calc', calcMemberIds, setCalcMemberIds, 'Child(ren) at this school')}
            </div>

            {calcMode === 'single' ? (
              <div className="space-y-4 pt-3 border-t border-[#ECE6D6] dark:border-[#223250]">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="calc-term-ends"
                      className="block text-xs font-medium text-stone-700 dark:text-stone-300"
                    >
                      Last day of term
                    </label>
                    <input
                      id="calc-term-ends"
                      type="date"
                      value={calcTermEnds}
                      onChange={(e) => setCalcTermEnds(e.target.value)}
                      className="w-full px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="calc-back-date"
                      className="block text-xs font-medium text-stone-700 dark:text-stone-300"
                    >
                      First day back
                    </label>
                    <input
                      id="calc-back-date"
                      type="date"
                      min={calcTermEnds || undefined}
                      value={calcBackDate}
                      onChange={(e) => setCalcBackDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="calc-break-title"
                      className="block text-xs font-medium text-stone-700 dark:text-stone-300"
                    >
                      Holiday name <span className="text-stone-400 font-normal">(auto)</span>
                    </label>
                    <input
                      id="calc-break-title"
                      type="text"
                      maxLength={LIMITS.EVENT_TITLE_MAX}
                      value={calcTitle}
                      onChange={(e) => setCalcTitle(e.target.value)}
                      placeholder={singleBreakPreview?.title || 'Holiday name'}
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                    />
                  </div>
                </div>

                {singleBreakPreview ? (
                  <div className="px-4 py-3 bg-amber-50/75 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/70 rounded-xl">
                    <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                      {singleBreakPreview.title}:{' '}
                      <span className="tabular-nums text-amber-900 dark:text-amber-200">
                        {formatDateRange(singleBreakPreview.startDate, singleBreakPreview.endDate)}
                      </span>
                    </p>
                    <p className="text-xs text-stone-600 dark:text-stone-300 tabular-nums">
                      {singleBreakPreview.weekdayCount}{' '}
                      {singleBreakPreview.weekdayCount === 1 ? 'weekday' : 'weekdays'} off (Mon–Fri) ·{' '}
                      {singleBreakPreview.termNote}
                    </p>
                  </div>
                ) : calcTermEnds && calcBackDate ? (
                  <p className="text-xs text-rose-700 dark:text-rose-300">
                    Pick a &ldquo;First day back&rdquo; with at least one weekday gap after the last day of term.
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-stone-700 dark:text-stone-300">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={calcAddMarkers}
                      onChange={(e) => setCalcAddMarkers(e.target.checked)}
                      className="w-3.5 h-3.5 rounded accent-brand-700"
                    />
                    Also add &ldquo;Last day of term&rdquo; &amp; &ldquo;Back to school&rdquo; markers
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={calcChildcare}
                      onChange={(e) => setCalcChildcare(e.target.checked)}
                      className="w-3.5 h-3.5 rounded accent-brand-700"
                    />
                    Flag childcare needed
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={!singleBreakPreview || savingCalc}
                    onClick={() => void handleSaveSingleBreak(true)}
                    className="px-3.5 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-45 rounded-xl transition-colors"
                  >
                    Stage to review
                  </button>
                  <button
                    type="button"
                    disabled={!singleBreakPreview || savingCalc}
                    onClick={() => void handleSaveSingleBreak(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-45 rounded-xl transition-colors"
                  >
                    {savingCalc ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Save holiday to calendar
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 pt-3 border-t border-[#ECE6D6] dark:border-[#223250]">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-stone-600 dark:text-stone-400">
                    Enter the first and last school day for each half-term (or full term). Every weekday holiday gap between them is worked out automatically.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setTermBlocks((prev) => [
                        ...prev,
                        { id: makeSafeId('tb'), label: `Term ${prev.length + 1}`, startDate: '', endDate: '' },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-brand-800 dark:text-gold-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add term row
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {termBlocks.map((block) => (
                    <div
                      key={block.id}
                      className="p-3 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="text"
                          value={block.label}
                          onChange={(e) =>
                            setTermBlocks((prev) =>
                              prev.map((b) => (b.id === block.id ? { ...b, label: e.target.value } : b))
                            )
                          }
                          aria-label="Term label"
                          className="text-xs font-semibold text-stone-800 dark:text-stone-200 bg-transparent focus:outline-none flex-1 min-w-0"
                        />
                        {termBlocks.length > 2 && (
                          <button
                            type="button"
                            onClick={() => setTermBlocks((prev) => prev.filter((b) => b.id !== block.id))}
                            aria-label={`Remove ${block.label}`}
                            className="p-0.5 text-stone-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-[11px] text-stone-500 dark:text-stone-400 space-y-0.5">
                          <span>Starts</span>
                          <input
                            type="date"
                            value={block.startDate}
                            onChange={(e) =>
                              setTermBlocks((prev) =>
                                prev.map((b) =>
                                  b.id === block.id ? { ...b, startDate: e.target.value } : b
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-xs tabular-nums bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                          />
                        </label>
                        <label className="text-[11px] text-stone-500 dark:text-stone-400 space-y-0.5">
                          <span>Ends</span>
                          <input
                            type="date"
                            min={block.startDate || undefined}
                            value={block.endDate}
                            onChange={(e) =>
                              setTermBlocks((prev) =>
                                prev.map((b) =>
                                  b.id === block.id ? { ...b, endDate: e.target.value } : b
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-xs tabular-nums bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
                  <label className="text-xs text-stone-600 dark:text-stone-400 space-y-1">
                    <span>Next year back-to-school date (optional, calculates Summer Holiday)</span>
                    <input
                      type="date"
                      value={summerBackDate}
                      onChange={(e) => setSummerBackDate(e.target.value)}
                      className="block px-2.5 py-1.5 text-xs tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                    />
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs text-stone-700 dark:text-stone-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={calcAddMarkers}
                      onChange={(e) => setCalcAddMarkers(e.target.checked)}
                      className="w-3.5 h-3.5 rounded accent-brand-700"
                    />
                    Also stage term end / return markers
                  </label>
                </div>

                {fullYearPreview.length > 0 && (
                  <div className="p-3.5 bg-amber-50/65 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60 rounded-xl space-y-1.5">
                    <p className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                      Calculated weekday holidays ({fullYearPreview.length}):
                    </p>
                    <div className="flex flex-wrap gap-2 text-xs tabular-nums">
                      {fullYearPreview.map((brk) => (
                        <span
                          key={brk.startDate}
                          className="px-2.5 py-1 bg-white dark:bg-[#152036] border border-amber-200/90 dark:border-amber-900 rounded-lg text-stone-800 dark:text-stone-200"
                        >
                          <strong>{brk.title}:</strong> {formatDateRange(brk.startDate, brk.endDate)} ({brk.weekdayCount}d)
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTermBlocks(buildDefaultTermBlocks(academicYear));
                      setSummerBackDate('');
                    }}
                    className="px-3 py-2 text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl"
                  >
                    Clear rows
                  </button>
                  <button
                    type="button"
                    disabled={fullYearPreview.length === 0}
                    onClick={handleStageFullYearBreaks}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-45 rounded-xl transition-colors"
                  >
                    <Calculator className="w-3.5 h-3.5" />
                    Review {fullYearPreview.length} calculated {fullYearPreview.length === 1 ? 'holiday' : 'holidays'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* PANEL B: MULTI-SCHOOL INSET DAYS QUICK-ADD */}
      {activeTool === 'inset_batch' && (
        <section className="bg-white dark:bg-[#152036] border border-orange-400/70 dark:border-orange-700 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#ECE6D6] dark:border-[#223250] bg-orange-50/60 dark:bg-orange-950/25 flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
                Add inset days by school
              </h3>
              <p className="text-xs text-stone-600 dark:text-stone-300">
                Log inset / teacher training days for one or more schools together and assign the child(ren) off.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTool('none')}
              aria-label="Close inset days panel"
              className="p-1.5 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSaveInsetBatch} className="p-5 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                  School(s) (pick multiple if off the same day)
                </label>
                {savedSchools.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {savedSchools.map((s) => {
                      const selected = insetSchools.includes(s);
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() =>
                            setInsetSchools((prev) =>
                              prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]
                            )
                          }
                          className={`px-2.5 py-1 text-xs rounded-xl border transition-colors flex items-center gap-1.5 ${
                            selected
                              ? 'bg-amber-600 text-white border-amber-600 font-medium'
                              : 'text-stone-700 dark:text-stone-300 border-[#DAD1BA] dark:border-[#33486E] bg-[#FFFDF8] dark:bg-[#111A2B] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                          }`}
                        >
                          <span>{s}</span>
                          {selected && <Check className="w-3 h-3" />}
                        </button>
                      );
                    })}
                  </div>
                )}
                <input
                  type="text"
                  maxLength={LIMITS.EVENT_LOCATION_MAX}
                  value={customSchool}
                  onChange={(e) => setCustomSchool(e.target.value)}
                  placeholder="Or enter additional school name(s)..."
                  className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                />
              </div>

              {renderChildSelector('inset', insetMemberIds, setInsetMemberIds, 'Child(ren) off school')}
            </div>

            <div className="space-y-2.5 pt-3 border-t border-[#ECE6D6] dark:border-[#223250]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-stone-700 dark:text-stone-300">
                  Inset dates
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setInsetRows((prev) => [
                      ...prev,
                      { id: makeSafeId('ins'), date: '', label: 'Inset Day', note: '' },
                    ])
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-brand-800 dark:text-gold-400 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add another date
                </button>
              </div>

              <div className="space-y-2">
                {insetRows.map((row, idx) => (
                  <div key={row.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <input
                      type="date"
                      aria-label={`Inset date ${idx + 1}`}
                      value={row.date}
                      onChange={(e) =>
                        setInsetRows((prev) =>
                          prev.map((r) => (r.id === row.id ? { ...r, date: e.target.value } : r))
                        )
                      }
                      className="sm:col-span-4 px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                    <input
                      type="text"
                      maxLength={LIMITS.EVENT_TITLE_MAX}
                      aria-label={`Inset title ${idx + 1}`}
                      value={row.label}
                      onChange={(e) =>
                        setInsetRows((prev) =>
                          prev.map((r) => (r.id === row.id ? { ...r, label: e.target.value } : r))
                        )
                      }
                      placeholder="Inset Day"
                      className="sm:col-span-3 px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                    />
                    <input
                      type="text"
                      maxLength={200}
                      aria-label={`Inset note ${idx + 1}`}
                      value={row.note}
                      onChange={(e) =>
                        setInsetRows((prev) =>
                          prev.map((r) => (r.id === row.id ? { ...r, note: e.target.value } : r))
                        )
                      }
                      placeholder="Optional note"
                      className="sm:col-span-4 px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                    />
                    <div className="sm:col-span-1 flex justify-end">
                      {insetRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setInsetRows((prev) => prev.filter((r) => r.id !== row.id))}
                          aria-label={`Remove row ${idx + 1}`}
                          className="p-2 text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-stone-700 dark:text-stone-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={insetChildcare}
                  onChange={(e) => setInsetChildcare(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-brand-700"
                />
                Flag all as &ldquo;Childcare needed&rdquo;
              </label>

              <div className="flex items-center gap-2 self-end sm:self-auto">
                <button
                  type="button"
                  onClick={() => setActiveTool('none')}
                  className="px-3.5 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingInsets || validInsetRows.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-45 rounded-xl transition-colors whitespace-nowrap"
                >
                  {savingInsets ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Save {validInsetRows.length} inset {validInsetRows.length === 1 ? 'day' : 'days'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

      {/* REVIEW & IMPORT STAGING PANEL */}
      {reviewContext && stagedItems.length > 0 && (
        <section className="bg-white dark:bg-[#152036] border border-brand-500/60 dark:border-brand-700 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#ECE6D6] dark:border-[#223250] bg-brand-50/55 dark:bg-brand-950/30 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
                Review before importing · {reviewContext.heading}
              </h3>
              <p className="text-xs text-stone-600 dark:text-stone-300">
                {reviewContext.subtitle} — {reviewContext.summaryNote}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {reviewContext.officialUrl && isSafeHttpUrl(reviewContext.officialUrl) && (
                <a
                  href={reviewContext.officialUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-brand-900 dark:text-brand-200 bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg transition-colors whitespace-nowrap"
                >
                  Open official page
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {reviewContext.resolvedCouncil &&
                reviewContext.resolvedCouncil !== household?.councilName && (
                  <button
                    type="button"
                    onClick={() => void handleSaveDefaultCouncil()}
                    className="px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg transition-colors whitespace-nowrap"
                  >
                    Save as default council
                  </button>
                )}
              <button
                type="button"
                onClick={() => {
                  setStagedItems([]);
                  setReviewContext(null);
                }}
                aria-label="Discard staged dates"
                className="p-1.5 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="px-5 py-3.5 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
            <div className="lg:col-span-4 space-y-1">
              <label
                htmlFor="bulk-school-input"
                className="block text-xs font-medium text-stone-700 dark:text-stone-300"
              >
                Apply school to all rows
              </label>
              <input
                id="bulk-school-input"
                type="text"
                list="rememberthings-saved-schools"
                maxLength={LIMITS.EVENT_LOCATION_MAX}
                value={bulkSchool}
                onChange={(e) => setBulkSchool(e.target.value)}
                placeholder="School name (optional)"
                className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
              />
            </div>

            <div className="lg:col-span-6">
              {renderChildSelector('bulk', bulkMemberIds, setBulkMemberIds, 'Apply child(ren) to all rows')}
            </div>

            <div className="lg:col-span-2 flex lg:justify-end">
              <button
                type="button"
                onClick={applyBulkAssignment}
                className="px-3 py-1.5 text-xs font-medium text-brand-900 dark:text-brand-100 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 dark:hover:bg-brand-950/80 rounded-xl transition-colors whitespace-nowrap"
              >
                Apply to all
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#ECE6D6] dark:border-[#223250] bg-[#F9F5E8] dark:bg-[#1C2A45] text-xs font-medium text-stone-500 dark:text-stone-400">
                  <th className="py-2.5 px-4 w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all dates"
                      checked={selectedCount === stagedItems.length && stagedItems.length > 0}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setStagedItems((prev) => prev.map((r) => ({ ...r, selected: checked })));
                      }}
                      className="w-4 h-4 rounded border-stone-300 dark:border-stone-600 accent-brand-700"
                    />
                  </th>
                  <th className="py-2.5 px-3 min-w-[170px]">Title</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Type</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Start</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">End</th>
                  <th className="py-2.5 px-3 min-w-[140px]">School</th>
                  <th className="py-2.5 px-3 min-w-[140px]">Child(ren)</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Childcare</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                {stagedItems.map((row) => {
                  const rowMembers = row.memberIds || [];
                  const wkDays =
                    row.category === 'school_holiday'
                      ? countWeekdaysISO(row.startDate, row.endDate)
                      : 0;
                  return (
                    <tr
                      key={row.id}
                      className={
                        row.selected
                          ? 'bg-white dark:bg-[#152036]'
                          : 'bg-[#FDFBF5] dark:bg-[#111A2B] opacity-60'
                      }
                    >
                      <td className="py-2.5 px-4 align-middle">
                        <input
                          type="checkbox"
                          aria-label={`Include ${row.title}`}
                          checked={row.selected}
                          onChange={(e) => updateStagedRow(row.id, { selected: e.target.checked })}
                          className="w-4 h-4 rounded border-stone-300 dark:border-stone-600 accent-brand-700"
                        />
                      </td>
                      <td className="py-2 px-3 align-middle">
                        <input
                          type="text"
                          value={row.title}
                          onChange={(e) => updateStagedRow(row.id, { title: e.target.value })}
                          className="w-full px-2 py-1 text-sm bg-transparent border border-transparent hover:border-[#DAD1BA] dark:hover:border-[#33486E] focus:border-brand-600 focus:bg-white dark:focus:bg-[#111A2B] rounded-lg text-stone-900 dark:text-stone-100"
                        />
                        {row.isDuplicate ? (
                          <span className="px-2 text-[11px] text-amber-800 dark:text-amber-300 block">
                            Already saved for this school/child
                          </span>
                        ) : (
                          <span className="px-2 text-[11px] text-stone-400 dark:text-stone-500 block truncate max-w-[260px] tabular-nums">
                            {row.category === 'school_holiday' && wkDays > 0
                              ? `${wkDays} ${wkDays === 1 ? 'weekday' : 'weekdays'}${row.note ? ` · ${row.note}` : ''}`
                              : row.note}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 align-middle whitespace-nowrap">
                        <select
                          value={row.category}
                          onChange={(e) =>
                            updateStagedRow(row.id, {
                              category: e.target.value as StagedHolidayItem['category'],
                            })
                          }
                          className="px-2 py-1 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-800 dark:text-stone-200"
                        >
                          <option value="school_holiday">School holiday</option>
                          <option value="inset">Inset day</option>
                          <option value="school">School event</option>
                          {row.category === 'bank_holiday' && (
                            <option value="bank_holiday">Bank holiday</option>
                          )}
                        </select>
                      </td>
                      <td className="py-2 px-3 align-middle whitespace-nowrap">
                        <input
                          type="date"
                          value={row.startDate}
                          onChange={(e) => updateStagedRow(row.id, { startDate: e.target.value })}
                          className="px-2 py-1 text-xs tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-800 dark:text-stone-200"
                        />
                      </td>
                      <td className="py-2 px-3 align-middle whitespace-nowrap">
                        <input
                          type="date"
                          min={row.startDate}
                          value={row.endDate}
                          onChange={(e) => updateStagedRow(row.id, { endDate: e.target.value })}
                          className="px-2 py-1 text-xs tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-800 dark:text-stone-200"
                        />
                      </td>
                      <td className="py-2 px-3 align-middle">
                        {row.category === 'bank_holiday' ? (
                          <span className="text-xs text-stone-400">—</span>
                        ) : (
                          <input
                            type="text"
                            list="rememberthings-saved-schools"
                            maxLength={LIMITS.EVENT_LOCATION_MAX}
                            value={row.location || ''}
                            onChange={(e) => updateStagedRow(row.id, { location: e.target.value })}
                            placeholder="Any school"
                            aria-label={`School for ${row.title}`}
                            className="w-full px-2 py-1 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-800 dark:text-stone-200 placeholder:text-stone-400"
                          />
                        )}
                      </td>
                      <td className="py-2 px-3 align-middle">
                        {row.category === 'bank_holiday' || childProfiles.length === 0 ? (
                          <span className="text-xs text-stone-400">
                            {row.category === 'bank_holiday' ? 'Everyone' : 'All children'}
                          </span>
                        ) : (
                          <div className="flex flex-wrap items-start gap-2">
                            {childProfiles.map((p) => {
                              const active = rowMembers.includes(p.id);
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() =>
                                    updateStagedRow(row.id, {
                                      memberIds: toggleIdInList(rowMembers, p.id),
                                    })
                                  }
                                  title={p.name}
                                  aria-pressed={active}
                                  className="group flex flex-col items-center gap-0.5 focus:outline-none"
                                >
                                  <MemberAvatar
                                    profile={p}
                                    size="sm"
                                    showRing
                                    selected={active}
                                    showCheckBadge={active}
                                    ringOffsetClass="ring-offset-white dark:ring-offset-[#152036]"
                                    className="transition-transform group-active:scale-95"
                                    ariaHidden
                                  />
                                  <span
                                    className={`text-[10px] leading-tight max-w-[44px] truncate ${
                                      active
                                        ? 'font-semibold text-stone-900 dark:text-stone-100'
                                        : 'font-medium text-stone-500 dark:text-stone-400'
                                    }`}
                                  >
                                    {formatShortMemberName(p.name)}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 align-middle whitespace-nowrap">
                        <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 dark:text-stone-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={row.childcareNeeded}
                            onChange={(e) =>
                              updateStagedRow(row.id, { childcareNeeded: e.target.checked })
                            }
                            className="w-3.5 h-3.5 rounded border-stone-300 dark:border-stone-600 accent-brand-700"
                          />
                          Needed
                        </label>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-3.5 border-t border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500 dark:text-stone-400 min-w-0">
              {reviewContext.sources.filter((s) => isSafeHttpUrl(s.url)).length > 0 && (
                <>
                  <span>Sources:</span>
                  {reviewContext.sources
                    .filter((s) => isSafeHttpUrl(s.url))
                    .slice(0, 3)
                    .map((s) => (
                      <a
                        key={s.url}
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-brand-800 dark:text-gold-400 hover:underline max-w-[220px] truncate"
                      >
                        <span className="truncate">{s.title}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ))}
                </>
              )}
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setStagedItems([]);
                  setReviewContext(null);
                }}
                className="px-3.5 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-white dark:hover:bg-[#1C2A45] rounded-xl transition-colors whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleImportSelected()}
                disabled={importing || selectedCount === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
              >
                {importing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Importing...
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Import {selectedCount} selected {selectedCount === 1 ? 'date' : 'dates'}
                  </>
                )}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 3 calm segmented sub-tabs + optional School / Child filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="School sections"
          className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs self-start max-w-full overflow-x-auto scrollbar-none"
        >
          {(
            [
              {
                id: 'timetable',
                label: timetables.length > 0 ? `Timetable (${timetables.length})` : 'Timetable',
              },
              {
                id: 'events',
                label: `Events & Kit (${upcomingSchoolEvents.length + activeKitReminders.length})`,
              },
              {
                id: 'terms',
                label: `Term Dates (${allUpcomingBreaks.length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={subTab === tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[34px] px-3 sm:px-3.5 py-1.5 rounded-[10px] font-medium transition-colors whitespace-nowrap tabular-nums ${
                subTab === tab.id
                  ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                  : 'text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {subTab !== 'timetable' && (savedSchools.length > 0 || childProfiles.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {savedSchools.length > 0 && (
              <select
                aria-label="Filter by school"
                value={schoolFilter}
                onChange={(e) => setSchoolFilter(e.target.value)}
                className="min-h-[34px] px-3 py-1 text-xs bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-stone-700 dark:text-stone-200"
              >
                <option value="all">All schools</option>
                {savedSchools.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
                <option value="__none__">No school set</option>
              </select>
            )}

            {childProfiles.length > 0 && (
              <div
                role="group"
                aria-label="Filter by child"
                className="flex items-start gap-3 overflow-x-auto scrollbar-none py-1 pl-0.5"
              >
                <button
                  type="button"
                  aria-pressed={childFilter === 'all'}
                  onClick={() => setChildFilter('all')}
                  title="All children"
                  className="group flex flex-col items-center gap-1 focus:outline-none shrink-0"
                >
                  <span
                    className={`w-10 h-10 rounded-full flex items-center justify-center transition-transform group-active:scale-95 text-[11px] font-bold ${
                      childFilter === 'all'
                        ? 'bg-[#141E30] text-white dark:bg-gold-400 dark:text-stone-950 ring-2 ring-offset-2 ring-offset-[#FAF7EE] dark:ring-offset-[#0D1526] ring-[#141E30] dark:ring-gold-400'
                        : 'bg-[#ECE6D6] dark:bg-[#223250] text-stone-700 dark:text-stone-200'
                    }`}
                  >
                    All
                  </span>
                  <span
                    className={`text-[11px] leading-tight max-w-[56px] truncate ${
                      childFilter === 'all'
                        ? 'font-semibold text-stone-900 dark:text-stone-100'
                        : 'font-medium text-stone-500 dark:text-stone-400'
                    }`}
                  >
                    Everyone
                  </span>
                </button>

                {childProfiles.map((p) => {
                  const active = childFilter === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setChildFilter(active ? 'all' : p.id)}
                      title={p.name}
                      className="group flex flex-col items-center gap-1 focus:outline-none shrink-0"
                    >
                      <MemberAvatar
                        profile={p}
                        size="lg"
                        showRing
                        selected={active}
                        showCheckBadge={false}
                        ringOffsetClass="ring-offset-[#FAF7EE] dark:ring-offset-[#0D1526]"
                        className="transition-transform group-active:scale-95"
                        ariaHidden
                      />
                      <span
                        className={`text-[11px] leading-tight max-w-[56px] truncate ${
                          active
                            ? 'font-semibold text-stone-900 dark:text-stone-100'
                            : 'font-medium text-stone-500 dark:text-stone-400'
                        }`}
                      >
                        {formatShortMemberName(p.name)}
                      </span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  aria-pressed={childFilter === '__everyone__'}
                  onClick={() =>
                    setChildFilter(childFilter === '__everyone__' ? 'all' : '__everyone__')
                  }
                  title="Shared (all children)"
                  className="group flex flex-col items-center gap-1 focus:outline-none shrink-0"
                >
                  <span
                    className={`w-10 h-10 rounded-full flex items-center justify-center transition-transform group-active:scale-95 ${
                      childFilter === '__everyone__'
                        ? 'bg-[#141E30] text-white dark:bg-gold-400 dark:text-stone-950 ring-2 ring-offset-2 ring-offset-[#FAF7EE] dark:ring-offset-[#0D1526] ring-[#141E30] dark:ring-gold-400'
                        : 'bg-[#ECE6D6] dark:bg-[#223250] text-stone-700 dark:text-stone-200'
                    }`}
                  >
                    <Building2 className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span
                    className={`text-[11px] leading-tight max-w-[56px] truncate ${
                      childFilter === '__everyone__'
                        ? 'font-semibold text-stone-900 dark:text-stone-100'
                        : 'font-medium text-stone-500 dark:text-stone-400'
                    }`}
                  >
                    Shared
                  </span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* TIMETABLE TAB (with compact Next Break + Active Week context bar) */}
      {subTab === 'timetable' && (
        <div className="space-y-3">
          <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl px-3.5 sm:px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-stone-700 dark:text-stone-200 min-w-0 tabular-nums">
              {timetables.some((tt) => tt.rotation === 'two_week') && (
                <>
                  <span className="inline-flex items-center gap-1.5 font-semibold text-brand-800 dark:text-gold-400">
                    <GraduationCap className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {(() => {
                      const twoWeekTt = timetables.find((tt) => tt.rotation === 'two_week')!;
                      const wk = resolveActiveTimetableWeek(twoWeekTt, todayISO, events);
                      return `Active week: ${formatWeekLabel(wk, twoWeekTt.weekStyle)}`;
                    })()}
                  </span>
                  <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">
                    ·
                  </span>
                </>
              )}
              {nextBreak ? (
                <span className="truncate">
                  <span className="text-stone-500 dark:text-stone-400">
                    {nextBreak.category === 'inset' ? 'Next inset day:' : 'Next break:'}{' '}
                  </span>
                  <button
                    type="button"
                    onClick={() => onEditEvent(nextBreak)}
                    className="font-semibold text-stone-900 dark:text-stone-100 hover:underline"
                  >
                    {nextBreak.title}
                  </button>{' '}
                  <span className="text-stone-500 dark:text-stone-400">
                    ({formatDateRange(nextBreak.startDate, nextBreak.endDate)} ·{' '}
                    {nextBreak.startDate <= todayISO && nextBreak.endDate >= todayISO
                      ? 'Happening now'
                      : formatCountdown(diffDaysISO(todayISO, nextBreak.startDate))}
                    )
                  </span>
                </span>
              ) : (
                <span className="text-stone-500 dark:text-stone-400">
                  No term breaks saved yet — add term dates so timetables &amp; kit auto-pause on days off.
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 shrink-0 text-xs">
              <button
                type="button"
                onClick={() => setSubTab('terms')}
                className="font-medium text-brand-700 dark:text-gold-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
              >
                {nextBreak ? 'View term dates' : 'Add term dates'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <SchoolTimetableSection events={events} focusRequest={focusRequest} />
        </div>
      )}

      {/* EVENTS & KIT TAB */}
      {subTab === 'events' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left column: School & club events */}
          <div className="lg:col-span-7 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => setEventsScope('upcoming')}
                    className={`px-3 py-1.5 rounded-md font-medium transition-colors tabular-nums ${
                      eventsScope === 'upcoming'
                        ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                        : 'text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    Upcoming ({upcomingSchoolEvents.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setEventsScope('past')}
                    className={`px-3 py-1.5 rounded-md font-medium transition-colors tabular-nums ${
                      eventsScope === 'past'
                        ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                        : 'text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    Past ({pastSchoolEvents.length})
                  </button>
                </div>

                <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-lg text-xs">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'school', label: 'School' },
                      { id: 'sports', label: 'Sports & clubs' },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setEventsCatFilter(c.id)}
                      className={`px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                        eventsCatFilter === c.id
                          ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                          : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:w-48">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={eventsQuery}
                    onChange={(e) => setEventsQuery(e.target.value)}
                    placeholder="Search trips, clubs..."
                    aria-label="Search school events and clubs"
                    className="w-full pl-8 pr-3 py-1.5 min-h-[36px] text-sm bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => onAddEvent({ category: 'sports' })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl whitespace-nowrap"
                >
                  <Trophy className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Add club
                </button>
              </div>
            </div>

            <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
              {(eventsScope === 'upcoming' ? upcomingSchoolEvents : pastSchoolEvents).length === 0 ? (
                <div className="px-6 py-12 text-center space-y-2.5">
                  <p className="text-sm text-stone-500 dark:text-stone-400">
                    {eventsScope === 'upcoming'
                      ? 'No upcoming school events or clubs match your filter.'
                      : 'No past school events or clubs match your filter.'}
                  </p>
                  {eventsScope === 'upcoming' && (
                    <div className="flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => onAddEvent({ category: 'school' })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[38px] text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add school event
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                  {(eventsScope === 'upcoming' ? upcomingSchoolEvents : pastSchoolEvents).map((ev) =>
                    renderEventRow(ev, eventsScope === 'upcoming')
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Right column: Kit, uniform & term-aware checklist */}
          <div className="lg:col-span-5 space-y-3.5">
            {!kitComposerOpen ? (
              <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 inline-flex items-center gap-1.5">
                    <Backpack className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />
                    <span>Kit &amp; school reminders</span>
                  </h2>
                  <p className="text-[11px] sm:text-xs text-stone-500 dark:text-stone-400 truncate">
                    Auto-skips holidays &amp; syncs with My Day
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setKitComposerOpen(true)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add kit reminder
                </button>
              </div>
            ) : (
            <form
              ref={kitFormRef}
              onSubmit={handleSubmitKitReminder}
              className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-4 sm:p-5 space-y-3.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <h2 className="font-display text-base font-bold text-stone-900 dark:text-stone-100 inline-flex items-center gap-1.5">
                    <Backpack className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                    {editingKitId
                      ? 'Edit kit or school reminder'
                      : 'Kit & school reminders'}
                  </h2>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    Synced with Reminders &amp; My Day (term-time dates auto-skip breaks).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={resetKitForm}
                  className="text-xs font-medium text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-100 px-2 py-1 rounded-lg hover:bg-[#ECE6D6] dark:hover:bg-[#223250] shrink-0"
                >
                  {editingKitId ? 'Cancel' : 'Close'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-7 space-y-1">
                  <label
                    htmlFor="kit-reminder-title"
                    className="block text-xs font-medium text-stone-700 dark:text-stone-300"
                  >
                    Reminder
                  </label>
                  <input
                    id="kit-reminder-title"
                    type="text"
                    required
                    maxLength={LIMITS.REMINDER_TITLE_MAX}
                    value={kitTitle}
                    onChange={(e) => setKitTitle(e.target.value)}
                    placeholder="Wash PE kit, wellies, trip slip..."
                    className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                  />
                </div>
                <div className="sm:col-span-5 space-y-1">
                  <label
                    htmlFor="kit-reminder-due"
                    className="block text-xs font-medium text-stone-700 dark:text-stone-300"
                  >
                    {kitRecurrence !== 'none' ? 'First due date' : 'Due date'}
                  </label>
                  <input
                    id="kit-reminder-due"
                    type="date"
                    value={kitDueDate}
                    onChange={(e) => setKitDueDate(e.target.value)}
                    className="w-full px-2.5 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                  />
                </div>
              </div>

              {!editingKitId && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {KIT_QUICK_STARTERS.map((starter) => (
                    <button
                      key={starter.title}
                      type="button"
                      onClick={() => {
                        setKitTitle(starter.title);
                        setKitRecurrence(starter.recurrence);
                        setKitRecurrenceConfig(null);
                        if (starter.recurrence !== 'none' && !kitDueDate) {
                          setKitDueDate(todayISO);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E6DFCC] dark:border-[#283A5C] text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] transition-colors"
                    >
                      <span>{starter.title}</span>
                      {starter.recurrence !== 'none' && (
                        <Repeat className="w-2.5 h-2.5 text-stone-400 dark:text-stone-500" />
                      )}
                    </button>
                  ))}
                </div>
              )}

              <input
                type="text"
                maxLength={LIMITS.REMINDER_NOTES_MAX}
                value={kitNotes}
                onChange={(e) => setKitNotes(e.target.value)}
                placeholder="Optional note"
                aria-label="Optional note"
                className="w-full px-3 py-2 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
              />

              <RecurrencePicker
                mode="compact"
                idPrefix="kit-rec"
                rule={kitRecurrence}
                config={kitRecurrenceConfig}
                anchorDate={kitDueDate || todayISO}
                completedCount={editingKitId ? editingKitCompleted : undefined}
                helperHint="Ticking off moves to next due date"
                onChange={(nextRule, nextConfig) => {
                  setKitRecurrence(nextRule);
                  setKitRecurrenceConfig(nextConfig);
                  if (nextRule !== 'none' && !kitDueDate) {
                    setKitDueDate(todayISO);
                  }
                }}
              />

              {renderChildSelector('kit', kitMemberIds, setKitMemberIds, 'For which child?')}

              {kitDayOffResolution && (
                <div className="px-3.5 py-2.5 rounded-xl bg-gold-50 dark:bg-gold-400/10 border border-gold-300/80 dark:border-gold-400/30 flex flex-wrap items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <CalendarOff
                      className="w-4 h-4 text-gold-700 dark:text-gold-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="text-xs text-stone-800 dark:text-stone-200 leading-relaxed">
                      <p className="font-medium">
                        {formatShortDate(kitDayOffResolution.date)} is{' '}
                        {kitDayOffResolution.reason.title} (
                        {kitDayOffResolution.reason.kindLabel.toLowerCase()}).
                      </p>
                      <p className="text-[11px] text-stone-600 dark:text-stone-300">
                        {kitDayOffResolution.resolved.exceededEndDate
                          ? 'All repeat dates before the end date fall on holidays or inset days.'
                          : kitDayOffResolution.resolved.wasAdjusted
                            ? `Next term-time date: ${formatShortDate(kitDayOffResolution.resolved.nextDate)}${
                                kitAutoSkipHolidays ? ' — will auto-skip when saved.' : '.'
                              }`
                            : 'No alternative term-time date found within range.'}
                      </p>
                    </div>
                  </div>
                  {kitDayOffResolution.resolved.wasAdjusted &&
                    !kitDayOffResolution.resolved.exceededEndDate && (
                      <button
                        type="button"
                        onClick={() => setKitDueDate(kitDayOffResolution.resolved.nextDate)}
                        className="px-2.5 py-1.5 text-[11px] font-semibold text-brand-900 dark:text-brand-950 bg-gold-400 hover:bg-gold-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        Use {formatShortDate(kitDayOffResolution.resolved.nextDate)}
                      </button>
                    )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <label className="inline-flex items-center gap-1.5 text-xs text-stone-700 dark:text-stone-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={kitAutoSkipHolidays}
                      onChange={(e) => setKitAutoSkipHolidays(e.target.checked)}
                      className="w-3.5 h-3.5 rounded accent-brand-700"
                    />
                    Auto-skip holidays
                  </label>

                  <label className="inline-flex items-center gap-1.5 text-xs text-stone-700 dark:text-stone-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={kitPinned}
                      onChange={(e) => setKitPinned(e.target.checked)}
                      className="w-3.5 h-3.5 rounded accent-brand-700"
                    />
                    Pin
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  {editingKitId && (
                    <button
                      type="button"
                      onClick={resetKitForm}
                      className="px-3 py-1.5 min-h-[38px] text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={savingKit || !kitTitle.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
                  >
                    {editingKitId ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        {savingKit ? 'Saving...' : 'Save'}
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        {savingKit ? 'Adding...' : 'Add reminder'}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
            )}

            <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                  Active checklist ({activeKitReminders.length})
                </h3>
                {completedKitReminders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowCompletedKit((v) => !v)}
                    className="text-xs font-medium text-stone-600 dark:text-stone-300 hover:text-brand-700 dark:hover:text-gold-400"
                  >
                    {showCompletedKit
                      ? 'Hide completed'
                      : `Show completed (${completedKitReminders.length})`}
                  </button>
                )}
              </div>

              {activeKitReminders.length === 0 ? (
                <div className="px-6 py-8 text-center text-xs text-stone-500 dark:text-stone-400">
                  All sorted — no active school kit or uniform reminders right now.
                </div>
              ) : (
                <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                  {activeKitReminders.map(renderKitRow)}
                </div>
              )}

              {showCompletedKit && completedKitReminders.length > 0 && (
                <div className="border-t border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                  {completedKitReminders.map(renderKitRow)}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* TERM DATES & INSET TAB */}
      {subTab === 'terms' && (
        <div className="space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl overflow-x-auto scrollbar-none max-w-full">
              {(
                [
                  { id: 'all', label: 'All saved' },
                  { id: 'school_holiday', label: 'Holidays' },
                  { id: 'inset', label: 'Inset days' },
                  { id: 'childcare', label: 'Childcare' },
                ] as Array<{ id: TermsFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTermsFilter(tab.id)}
                  className={`px-3 py-1.5 min-h-[32px] text-xs font-medium rounded-[10px] transition-colors whitespace-nowrap shrink-0 ${
                    termsFilter === tab.id
                      ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                      : 'text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setSetupOpen((o) => !o)}
                aria-expanded={setupOpen}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-xl border transition-colors whitespace-nowrap ${
                  setupOpen
                    ? 'bg-[#1D2939] dark:bg-stone-100 text-white dark:text-stone-950 border-[#1D2939] dark:border-stone-100'
                    : 'text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                Update term dates
              </button>
              <button
                type="button"
                onClick={() => setActiveTool((t) => (t === 'term_calc' ? 'none' : 'term_calc'))}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-xl border transition-colors whitespace-nowrap ${
                  activeTool === 'term_calc'
                    ? 'bg-brand-700 dark:bg-brand-600 text-white border-brand-700 dark:border-brand-600'
                    : 'text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                }`}
              >
                <Calculator className="w-3.5 h-3.5" />
                Term calculator
              </button>
              <button
                type="button"
                onClick={() => setActiveTool((t) => (t === 'inset_batch' ? 'none' : 'inset_batch'))}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-xl border transition-colors whitespace-nowrap ${
                  activeTool === 'inset_batch'
                    ? 'bg-orange-700 dark:bg-orange-600 text-white border-orange-700 dark:border-orange-600'
                    : 'text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                Inset days by school
              </button>
              <button
                type="button"
                onClick={() => onAddEvent({ category: 'inset' })}
                className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#ECE6D6] dark:hover:bg-[#1C2A45] rounded-xl whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Single day
              </button>
              <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 dark:text-stone-400 cursor-pointer ml-1">
                <input
                  type="checkbox"
                  checked={showPastTerms}
                  onChange={(e) => setShowPastTerms(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-stone-300 dark:border-stone-600 accent-brand-700"
                />
                Show past
              </label>
            </div>
          </div>

          <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
            {savedSchoolBreaks.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-2">
                <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                  No{' '}
                  {termsFilter === 'all' && schoolFilter === 'all' && childFilter === 'all'
                    ? 'school holidays or inset days'
                    : 'matching dates'}{' '}
                  saved yet
                </p>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Use &ldquo;Term calculator&rdquo;, &ldquo;Inset days by school&rdquo;, or tap{' '}
                  <button
                    type="button"
                    onClick={() => setSetupOpen(true)}
                    className="font-medium text-brand-700 dark:text-gold-400 hover:underline"
                  >
                    Update term dates
                  </button>{' '}
                  to import council dates.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                {savedSchoolBreaks.map(renderBreakRow)}
              </div>
            )}
          </section>

          {onOpenSettings && (
            <p className="text-xs text-stone-500 dark:text-stone-400">
              UK bank holidays are managed under{' '}
              <button
                type="button"
                onClick={onOpenSettings}
                className="font-medium text-brand-700 dark:text-gold-400 hover:underline"
              >
                Family &amp; settings
              </button>{' '}
              and still appear on your Calendar.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
