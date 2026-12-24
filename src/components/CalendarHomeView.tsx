import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatFirestoreUserError } from '../lib/firebase';
import {
  AlertCircle,
  BookmarkCheck,
  Briefcase,
  Cake,
  Calendar,
  Camera,
  Check,
  CheckSquare,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  FileText,
  Hospital,
  Loader2,
  PawPrint,
  Plus,
  Repeat,
  Search,
  Shirt,
  SlidersHorizontal,
  Square,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import {
  CATEGORIES,
  CATEGORY_MAP,
  DEFAULT_WORK_SHIFT_BADGE_CLASS,
  MEMBER_COLORS,
  WORK_DAY_OFF_BADGE_CLASS,
  formatBirthdayDisplayTitle,
  getCustomShiftBadgeStyle,
  getOtherSubtypeDisplay,
  isBirthdayCategory,
  isImmediateHouseholdRole,
  isPresetMemberColor,
  matchesHouseholdFilter,
  resolveMemberColorHex,
} from '../data/categories';
import { useLiveTodayISO } from '../hooks/useLiveToday';
import {
  LIMITS,
  PATTERNS,
  type AppView,
  type EventCategory,
  type ExpandedEventOccurrence,
  type FamilyEvent,
  type ReminderNote,
  type TimetableLesson,
} from '../types';
import {
  BIN_REMINDER_ID,
  getBinCollectionKind,
  isBinCollectionEvent,
} from '../utils/binCollectionUtils';
import {
  buildWeekHolidayLayout,
  isMultiDayHolidayOccurrence,
  type MonthGridCell,
} from '../utils/calendarLayout';
import {
  addDaysISO,
  expandEventsInRange,
  exportEventsToICS,
  formatDateRange,
  formatDayHeading,
  formatShortDate,
  getMondayStartMonthGrid,
  getMonthLabel,
  isWeekendISO,
  parseISODate,
} from '../utils/dateUtils';
import { formatRecurrenceSummary } from '../utils/recurrenceUtils';
import {
  deriveTimetableDayExtrasMap,
  getCateringLessonsForDate,
  groupPeKitForDay,
  type TimetableDayExtras,
} from '../utils/schoolCalendarUtils';
import {
  formatIngredientsText,
  getLessonIngredientsForDate,
  parseIngredientsLines,
  sanitizeIngredientDates,
  sanitizeIngredientsByDate,
  sanitizeTimetableLesson,
} from '../utils/timetableUtils';
import {
  getUKOccasionsForDate,
  getUKOccasionsInRange,
  isUKOccasionEvent,
  type UKOccasion,
} from '../utils/ukOccasions';
import {
  formatWorkRotaDisplayTitle,
  getWorkShiftBadgeCode,
  isWorkRotaDayOff,
  isWorkRotaEvent,
  isWorkRotaStarred,
} from '../utils/workRotaUtils';
import { HouseholdFilterDropdown } from './HouseholdFilterDropdown';
import { MemberAvatar, MemberAvatarStack } from './MemberAvatar';
import { OccasionIcon } from './OccasionIcon';

interface CalendarHomeViewProps {
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
  onEditEvent: (event: FamilyEvent) => void;
  onScanLetter: () => void;
  onImportWorkRota?: () => void;
  onOpenGoogleCalendar?: () => void;
  onViewLetterId: (letterId: string) => void;
  onNavigate: (view: AppView) => void;
  focusRequest?: { dateISO?: string; eventId?: string; nonce: number } | null;
}

type DisplayMode = 'month' | 'week' | 'agenda';
type AgendaRange = '14d' | '30d' | 'upcoming' | 'past';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Static Tailwind grid placement tokens (avoids dynamic class purging)
const COL_START_CLASSES = [
  'col-start-1',
  'col-start-2',
  'col-start-3',
  'col-start-4',
  'col-start-5',
  'col-start-6',
  'col-start-7',
] as const;

const COL_SPAN_CLASSES = [
  '',
  'col-span-1',
  'col-span-2',
  'col-span-3',
  'col-span-4',
  'col-span-5',
  'col-span-6',
  'col-span-7',
] as const;

const BAR_BORDER_CLASSES: Partial<Record<EventCategory, string>> = {
  school_holiday: 'border-amber-300/80 dark:border-amber-700/70',
  inset: 'border-orange-300/80 dark:border-orange-700/70',
  bank_holiday: 'border-teal-300/80 dark:border-teal-700/70',
};

function getMondayOfWeekISO(iso: string): string {
  const d = parseISODate(iso);
  const offset = (d.getDay() + 6) % 7; // Mon=0..Sun=6
  return addDaysISO(iso, -offset);
}

export function CalendarHomeView({
  onAddEvent,
  onEditEvent,
  onScanLetter,
  onImportWorkRota,
  onOpenGoogleCalendar,
  onViewLetterId,
  onNavigate,
  focusRequest,
}: CalendarHomeViewProps) {
  const {
    household,
    events,
    profiles,
    reminders,
    timetables,
    publicBankHolidays,
    theme,
    toggleEventChecklistItem,
    toggleReminderComplete,
    updateTimetable,
    showToast,
  } = useFamily();

  const todayISO = useLiveTodayISO();
  const todayDate = parseISODate(todayISO);
  const prevTodayRef = useRef(todayISO);

  const [displayMode, setDisplayMode] = useState<DisplayMode>('month');
  const [agendaRange, setAgendaRange] = useState<AgendaRange>('30d');

  const [viewYear, setViewYear] = useState(todayDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(todayDate.getMonth());
  const [selectedDay, setSelectedDay] = useState(todayISO);
  const [weekStartISO, setWeekStartISO] = useState(() => getMondayOfWeekISO(todayISO));

  const [highlightedEventId, setHighlightedEventId] = useState<string | null>(null);
  const highlightTimeoutRef = useRef<number | null>(null);

  const clearHighlight = useCallback(() => {
    if (highlightTimeoutRef.current !== null) {
      window.clearTimeout(highlightTimeoutRef.current);
      highlightTimeoutRef.current = null;
    }
    setHighlightedEventId(null);
  }, []);

  useEffect(() => {
    if (!highlightedEventId) return;
    const handleInteraction = () => {
      clearHighlight();
    };
    window.addEventListener('pointerdown', handleInteraction, { once: true });
    window.addEventListener('keydown', handleInteraction, { once: true });
    return () => {
      window.removeEventListener('pointerdown', handleInteraction);
      window.removeEventListener('keydown', handleInteraction);
    };
  }, [highlightedEventId, clearHighlight]);

  useEffect(() => {
    const prevToday = prevTodayRef.current;
    if (prevToday !== todayISO) {
      prevTodayRef.current = todayISO;
      if (selectedDay === prevToday) {
        const d = parseISODate(todayISO);
        setSelectedDay(todayISO);
        setViewYear(d.getFullYear());
        setViewMonth(d.getMonth());
        setWeekStartISO(getMondayOfWeekISO(todayISO));
      }
    }
  }, [todayISO, selectedDay]);

  // Multi-select immediate household member IDs ([] = Everyone)
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<EventCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showPrivate, setShowPrivate] = useState<boolean>(() => {
    try {
      return localStorage.getItem('rememberthings_calendar_show_private') !== '0';
    } catch {
      return true;
    }
  });
  const toggleShowPrivate = useCallback(() => {
    setShowPrivate((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('rememberthings_calendar_show_private', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);
  const [expandedIngredients, setExpandedIngredients] = useState<Record<string, boolean>>({});
  const [expandedAgendaDays, setExpandedAgendaDays] = useState<Record<string, boolean>>({});
  const [calendarIngEditor, setCalendarIngEditor] = useState<{
    dateISO: string;
    targetKey: string;
    draftText: string;
  } | null>(null);
  const [savingCalendarIng, setSavingCalendarIng] = useState(false);

  const toggleIngredientsExpanded = (key: string) => {
    setExpandedIngredients((prev) => ({ ...prev, [key]: !prev[key] }));
  };
  const toggleAgendaDay = (iso: string, defaultOpen: boolean) => {
    setExpandedAgendaDays((prev) => {
      const current = prev[iso] ?? defaultOpen;
      return { ...prev, [iso]: !current };
    });
  };

  useEffect(() => {
    if (calendarIngEditor && calendarIngEditor.dateISO !== selectedDay) {
      setCalendarIngEditor(null);
    }
  }, [selectedDay, calendarIngEditor]);

  const openSchoolTimetables = () => {
    try {
      sessionStorage.setItem('rt_school_subtab', 'timetable');
    } catch {
      // ignore storage errors
    }
    onNavigate('school');
  };

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const activeSelectedMemberIds = useMemo(
    () =>
      selectedMemberIds.filter((id) => {
        const p = profileMap.get(id);
        return p ? isImmediateHouseholdRole(p.role) : false;
      }),
    [selectedMemberIds, profileMap]
  );

  const hasImmediateProfiles = useMemo(
    () => profiles.some((p) => isImmediateHouseholdRole(p.role)),
    [profiles]
  );

  const activeFilterCount =
    (selectedCategory !== 'all' ? 1 : 0) + (searchQuery.trim() ? 1 : 0);

  const filterOccForDay = (occ: ExpandedEventOccurrence, dayISO: string) =>
    !(
      occ.event.category === 'school_holiday' &&
      occ.startDate !== occ.endDate &&
      isWeekendISO(dayISO)
    );

  const getEventTitle = (ev: FamilyEvent) => formatBirthdayDisplayTitle(ev, profileMap);
  const getWorkShiftAppearance = (ev: FamilyEvent) => {
    const isWork = ev.category === 'work' || isWorkRotaEvent(ev);
    const isDayOff = isWorkRotaDayOff(ev);
    const prof = ev.memberIds.length > 0 ? profileMap.get(ev.memberIds[0]) : undefined;
    const colorMeta = prof && isPresetMemberColor(prof.color) ? MEMBER_COLORS[prof.color] : null;
    const customHex = prof && !isPresetMemberColor(prof.color) ? resolveMemberColorHex(prof.color, '') : '';
    const badgeClass = isDayOff
      ? WORK_DAY_OFF_BADGE_CLASS
      : colorMeta
        ? colorMeta.shiftBadgeClass
        : customHex
          ? ''
          : DEFAULT_WORK_SHIFT_BADGE_CLASS;
    const badgeStyle =
      !isDayOff && customHex ? getCustomShiftBadgeStyle(customHex, theme === 'dark') : undefined;
    const dotStyle =
      !isDayOff && isWork && prof
        ? { backgroundColor: resolveMemberColorHex(prof.color) }
        : undefined;
    const dotClass = isDayOff
      ? 'bg-stone-300 dark:bg-stone-600'
      : isWork && prof
        ? ''
        : (CATEGORY_MAP[ev.category] || CATEGORY_MAP.other).dotClass;
    return {
      isWork,
      isDayOff,
      personName: prof?.name,
      shiftCode: isWork ? getWorkShiftBadgeCode(ev) : '',
      badgeClass,
      badgeStyle,
      dotClass,
      dotStyle,
    };
  };

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (isUKOccasionEvent(ev)) {
        return false;
      }
      if (!showPrivate && ev.isPrivate) {
        return false;
      }
      if (!matchesHouseholdFilter(ev.memberIds, activeSelectedMemberIds, profileMap)) {
        return false;
      }
      if (selectedCategory !== 'all' && ev.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      const displayTitle = formatBirthdayDisplayTitle(ev, profileMap).toLowerCase();
      return (
        displayTitle.includes(q) ||
        ev.title.toLowerCase().includes(q) ||
        ev.location.toLowerCase().includes(q) ||
        ev.clinician.toLowerCase().includes(q) ||
        ev.referenceNumber.toLowerCase().includes(q) ||
        ev.notes.toLowerCase().includes(q)
      );
    });
  }, [events, showPrivate, activeSelectedMemberIds, profileMap, selectedCategory, searchQuery]);

  const filteredReminders = useMemo(() => {
    if (selectedCategory !== 'all') return [];
    const q = searchQuery.trim().toLowerCase();
    return reminders.filter((r) => {
      if (r.completed || !r.dueDate) return false;
      if (!matchesHouseholdFilter(r.memberIds, activeSelectedMemberIds, profileMap)) {
        return false;
      }
      if (!q) return true;
      return r.title.toLowerCase().includes(q) || r.notes.toLowerCase().includes(q);
    });
  }, [reminders, activeSelectedMemberIds, profileMap, selectedCategory, searchQuery]);

  const jumpToToday = () => {
    const d = parseISODate(todayISO);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setSelectedDay(todayISO);
    setWeekStartISO(getMondayOfWeekISO(todayISO));
  };

  const stepMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const stepWeek = (delta: number) => {
    setWeekStartISO((prev) => addDaysISO(prev, delta * 7));
  };

  const handleSelectDay = useCallback((iso: string) => {
    setSelectedDay(iso);
    const d = parseISODate(iso);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setWeekStartISO(getMondayOfWeekISO(iso));
  }, []);

  useEffect(() => {
    if (!focusRequest) return;
    const { dateISO, eventId } = focusRequest;
    if (dateISO && PATTERNS.DATE.test(dateISO)) {
      handleSelectDay(dateISO);
    }
    if (eventId) {
      setHighlightedEventId(eventId);
      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
      }
      highlightTimeoutRef.current = window.setTimeout(() => {
        setHighlightedEventId(null);
        highlightTimeoutRef.current = null;
      }, 4500);

      const timer = window.setTimeout(() => {
        const el = document.getElementById(`calendar-event-${eventId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [focusRequest, handleSelectDay]);

  // Month grid cells & week rows with spanning multi-day holiday bars
  const monthCells = useMemo(
    () => getMondayStartMonthGrid(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const remindersByDate = useMemo(() => {
    const map = new Map<string, ReminderNote[]>();
    for (const r of filteredReminders) {
      if (!r.dueDate) continue;
      const list = map.get(r.dueDate);
      if (list) list.push(r);
      else map.set(r.dueDate, [r]);
    }
    return map;
  }, [filteredReminders]);

  const monthWeeksData = useMemo(() => {
    if (monthCells.length === 0) return [];
    const first = monthCells[0].iso;
    const last = monthCells[monthCells.length - 1].iso;
    const allOccs = expandEventsInRange(filteredEvents, first, last);
    const multiDayHolidays = allOccs.filter(isMultiDayHolidayOccurrence);

    const byDay = new Map<string, { occs: ExpandedEventOccurrence[]; rems: ReminderNote[] }>();
    for (const cell of monthCells) {
      const dayOccs = allOccs
        .filter((o) => o.startDate <= cell.iso && o.endDate >= cell.iso && filterOccForDay(o, cell.iso))
        .sort((a, b) => {
          // Put birthdays near the top of single-day items so cake icons are visible immediately
          if (isBirthdayCategory(a.event.category) && !isBirthdayCategory(b.event.category)) return -1;
          if (!isBirthdayCategory(a.event.category) && isBirthdayCategory(b.event.category)) return 1;
          const aOff = isWorkRotaDayOff(a.event);
          const bOff = isWorkRotaDayOff(b.event);
          if (aOff !== bOff) return aOff ? 1 : -1;
          if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
          return (a.event.startTime || '').localeCompare(b.event.startTime || '');
        });
      const hasBinEvt = dayOccs.some((o) => isBinCollectionEvent(o.event));
      const dayRems = (remindersByDate.get(cell.iso) ?? []).filter(
        (r) => !(hasBinEvt && r.id === BIN_REMINDER_ID)
      );
      if (dayOccs.length > 0 || dayRems.length > 0) {
        byDay.set(cell.iso, { occs: dayOccs, rems: dayRems });
      }
    }

    const weeks: Array<{
      key: string;
      cells: MonthGridCell[];
      holidayLayout: ReturnType<typeof buildWeekHolidayLayout>;
      dayBuckets: Map<string, { occs: ExpandedEventOccurrence[]; rems: ReminderNote[] }>;
    }> = [];

    for (let i = 0; i < monthCells.length; i += 7) {
      const cells = monthCells.slice(i, i + 7);
      const holidayLayout = buildWeekHolidayLayout(cells, multiDayHolidays, 3);
      weeks.push({
        key: cells[0].iso,
        cells,
        holidayLayout,
        dayBuckets: byDay,
      });
    }
    return weeks;
  }, [monthCells, filteredEvents, remindersByDate]);

  // Selected day details (works even if selectedDay is outside current month)
  const selectedDayDetails = useMemo(() => {
    const occs = expandEventsInRange(filteredEvents, selectedDay, selectedDay)
      .filter((o) => filterOccForDay(o, selectedDay))
      .sort((a, b) => {
        const aOff = isWorkRotaDayOff(a.event);
        const bOff = isWorkRotaDayOff(b.event);
        if (aOff !== bOff) return aOff ? 1 : -1;
        if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
        return (a.event.startTime || '').localeCompare(b.event.startTime || '');
      });
    const hasBinEvt = occs.some((o) => isBinCollectionEvent(o.event));
    const rems = (remindersByDate.get(selectedDay) ?? []).filter(
      (r) => !(hasBinEvt && r.id === BIN_REMINDER_ID)
    );
    return { occs, rems };
  }, [filteredEvents, remindersByDate, selectedDay]);

  const householdRegion = household?.bankHolidayRegion ?? 'england-and-wales';

  const monthOccasionsByDate = useMemo(() => {
    const map = new Map<string, UKOccasion[]>();
    if (monthCells.length === 0) return map;
    const first = monthCells[0].iso;
    const last = monthCells[monthCells.length - 1].iso;
    for (const occ of getUKOccasionsInRange(first, last, householdRegion)) {
      const existing = map.get(occ.dateISO);
      if (existing) existing.push(occ);
      else map.set(occ.dateISO, [occ]);
    }
    return map;
  }, [monthCells, householdRegion]);

  const weekOccasionsByDate = useMemo(() => {
    const map = new Map<string, UKOccasion[]>();
    const endISO = addDaysISO(weekStartISO, 6);
    for (const occ of getUKOccasionsInRange(weekStartISO, endISO, householdRegion)) {
      const existing = map.get(occ.dateISO);
      if (existing) existing.push(occ);
      else map.set(occ.dateISO, [occ]);
    }
    return map;
  }, [weekStartISO, householdRegion]);

  const selectedDayUkOccasions = useMemo(
    () => getUKOccasionsForDate(selectedDay, householdRegion),
    [selectedDay, householdRegion]
  );

  // Week view data + desktop spanning multi-day holiday strip
  const weekViewData = useMemo(() => {
    const endISO = addDaysISO(weekStartISO, 6);
    const occs = expandEventsInRange(filteredEvents, weekStartISO, endISO);
    const multiDayHolidays = occs.filter(isMultiDayHolidayOccurrence);
    const weekGridCells: MonthGridCell[] = Array.from({ length: 7 }, (_, i) => {
      const iso = addDaysISO(weekStartISO, i);
      return {
        iso,
        dayNumber: parseISODate(iso).getDate(),
        inCurrentMonth: true,
      };
    });
    const holidayLayout = buildWeekHolidayLayout(weekGridCells, multiDayHolidays, 4);

    const days = weekGridCells.map((cell) => {
      const iso = cell.iso;
      const d = parseISODate(iso);
      const dayOccs = occs
        .filter((o) => o.startDate <= iso && o.endDate >= iso && filterOccForDay(o, iso))
        .sort((a, b) => {
          if (isBirthdayCategory(a.event.category) && !isBirthdayCategory(b.event.category)) return -1;
          if (!isBirthdayCategory(a.event.category) && isBirthdayCategory(b.event.category)) return 1;
          const aOff = isWorkRotaDayOff(a.event);
          const bOff = isWorkRotaDayOff(b.event);
          if (aOff !== bOff) return aOff ? 1 : -1;
          if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
          return (a.event.startTime || '').localeCompare(b.event.startTime || '');
        });
      const hasBinEvt = dayOccs.some((o) => isBinCollectionEvent(o.event));
      const dayRems = (remindersByDate.get(iso) ?? []).filter(
        (r) => !(hasBinEvt && r.id === BIN_REMINDER_ID)
      );
      return {
        iso,
        weekday: d.toLocaleDateString('en-GB', { weekday: 'short' }),
        dayNum: d.getDate(),
        monthShort: d.toLocaleDateString('en-GB', { month: 'short' }),
        occs: dayOccs,
        rems: dayRems,
      };
    });

    return { days, holidayLayout };
  }, [weekStartISO, filteredEvents, remindersByDate]);

  const agendaTimetableDates = useMemo(() => {
    if (displayMode !== 'agenda' || agendaRange === 'past') return [];
    const totalDays = agendaRange === '14d' ? 14 : 30;
    return Array.from({ length: totalDays }, (_, i) => addDaysISO(todayISO, i));
  }, [displayMode, agendaRange, todayISO]);

  // Derived combined PE kit & active Hospitality & Catering ingredients across visible dates
  const timetableExtrasByDay = useMemo(() => {
    const empty = new Map<string, TimetableDayExtras>();
    if (selectedCategory !== 'all' && selectedCategory !== 'school') {
      return empty;
    }

    const dateSet = new Set<string>([selectedDay]);
    if (displayMode === 'month') {
      for (const c of monthCells) dateSet.add(c.iso);
    } else if (displayMode === 'week') {
      for (let i = 0; i < 7; i++) dateSet.add(addDaysISO(weekStartISO, i));
    } else if (displayMode === 'agenda') {
      for (const iso of agendaTimetableDates) dateSet.add(iso);
    }

    const rawMap = deriveTimetableDayExtrasMap(Array.from(dateSet), {
      timetables,
      profiles,
      events,
      publicBankHolidays,
      selectedMemberIds: activeSelectedMemberIds,
      todayISO,
    });

    const q = searchQuery.trim().toLowerCase();
    if (!q) return rawMap;

    const filteredMap = new Map<string, TimetableDayExtras>();
    for (const [iso, extras] of rawMap.entries()) {
      const peMatches =
        extras.peKit &&
        ('pe kit'.includes(q) ||
          extras.peKit.label.toLowerCase().includes(q) ||
          extras.peKit.childNames.some((n) => n.toLowerCase().includes(q)));
      const matchingIngredients = extras.ingredients.filter(
        (ing) =>
          'ingredients'.includes(q) ||
          ing.subject.toLowerCase().includes(q) ||
          ing.childName.toLowerCase().includes(q) ||
          ing.rawText.toLowerCase().includes(q)
      );
      filteredMap.set(iso, {
        peKit: peMatches ? extras.peKit : null,
        ingredients: matchingIngredients,
      });
    }
    return filteredMap;
  }, [
    displayMode,
    selectedCategory,
    selectedDay,
    monthCells,
    weekStartISO,
    agendaTimetableDates,
    timetables,
    profiles,
    events,
    publicBankHolidays,
    activeSelectedMemberIds,
    todayISO,
    searchQuery,
  ]);

  // Agenda view data
  const agendaGroups = useMemo(() => {
    if (displayMode !== 'agenda') return [];
    let startISO = todayISO;
    let endISO = addDaysISO(todayISO, 29);
    if (agendaRange === '14d') {
      endISO = addDaysISO(todayISO, 13);
    } else if (agendaRange === 'upcoming') {
      endISO = addDaysISO(todayISO, 365);
    } else if (agendaRange === 'past') {
      startISO = addDaysISO(todayISO, -180);
      endISO = addDaysISO(todayISO, -1);
    }

    const occs = expandEventsInRange(filteredEvents, startISO, endISO);
    const byDate = new Map<
      string,
      {
        occs: ExpandedEventOccurrence[];
        rems: ReminderNote[];
        extras: TimetableDayExtras;
      }
    >();

    for (const o of occs) {
      const bucketKey = o.startDate < startISO ? startISO : o.startDate;
      const existing = byDate.get(bucketKey) || {
        occs: [],
        rems: [],
        extras: { peKit: null, ingredients: [] },
      };
      existing.occs.push(o);
      byDate.set(bucketKey, existing);
    }
    for (const r of filteredReminders) {
      if (r.dueDate >= startISO && r.dueDate <= endISO) {
        const existing = byDate.get(r.dueDate) || {
          occs: [],
          rems: [],
          extras: { peKit: null, ingredients: [] },
        };
        existing.rems.push(r);
        byDate.set(r.dueDate, existing);
      }
    }
    for (const iso of agendaTimetableDates) {
      const extras = timetableExtrasByDay.get(iso);
      if (extras && (extras.peKit || extras.ingredients.length > 0)) {
        const existing = byDate.get(iso) || {
          occs: [],
          rems: [],
          extras: { peKit: null, ingredients: [] },
        };
        existing.extras = extras;
        byDate.set(iso, existing);
      }
    }

    const sortedDates = Array.from(byDate.keys()).sort((a, b) =>
      agendaRange === 'past' ? b.localeCompare(a) : a.localeCompare(b)
    );
    return sortedDates.map((iso) => {
      const bucket = byDate.get(iso)!;
      const hasBinEvt = bucket.occs.some((o) => isBinCollectionEvent(o.event));
      return {
        iso,
        heading: formatDayHeading(iso, todayISO),
        occs: bucket.occs,
        rems: hasBinEvt
          ? bucket.rems.filter((r) => r.id !== BIN_REMINDER_ID)
          : bucket.rems,
        extras: bucket.extras,
      };
    });
  }, [
    displayMode,
    agendaRange,
    todayISO,
    filteredEvents,
    filteredReminders,
    agendaTimetableDates,
    timetableExtrasByDay,
  ]);

  const getAssignedNames = (ids: string[]) => {
    if (!ids.length) return '';
    return ids
      .map((id) => profileMap.get(id)?.name)
      .filter((n): n is string => Boolean(n))
      .join(', ');
  };

  const handleCompletePeGroup = async (peReminders: ReminderNote[]) => {
    for (const rem of peReminders) {
      await toggleReminderComplete(rem);
    }
  };

  const handleExportICS = () => {
    if (filteredEvents.length === 0) {
      showToast('No events to export with the current filters.');
      return;
    }
    exportEventsToICS(filteredEvents, 'rememberthings-family-calendar.ics');
    showToast(`Exported ${filteredEvents.length} events to .ics`, 'success');
  };

  const selectedDayChildcare = selectedDayDetails.occs.filter((o) => o.event.childcareNeeded).length;

  const activeFilterSummary = useMemo(() => {
    if (activeSelectedMemberIds.length === 0) return '';
    const names = activeSelectedMemberIds
      .map((id) => profileMap.get(id)?.name)
      .filter((n): n is string => Boolean(n));
    if (names.length === 0) return '';
    return `Shared items & other birthdays stay visible`;
  }, [activeSelectedMemberIds, profileMap]);

  const dueReminderCount = useMemo(
    () => reminders.filter((r) => !r.completed && Boolean(r.dueDate) && r.dueDate <= todayISO).length,
    [reminders, todayISO]
  );

  return (
    <div className="space-y-2.5 sm:space-y-3.5">
      {/* Streamlined compact toolbar (2 crisp rows on mobile, 1 row on lg+) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center justify-between sm:justify-start gap-2">
          {displayMode === 'month' && (
            <div className="flex flex-wrap items-center justify-between sm:justify-start gap-1.5 w-full sm:w-auto">
              <div className="flex items-center gap-1 min-w-0">
                <button
                  type="button"
                  onClick={() => stepMonth(-1)}
                  aria-label="Previous month"
                  className="p-1.5 sm:p-2 min-w-[36px] min-h-[36px] sm:min-w-[38px] sm:min-h-[38px] flex items-center justify-center text-stone-600 dark:text-stone-300 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors shrink-0"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <h1 className="font-display text-base sm:text-xl font-bold text-stone-900 dark:text-stone-50 min-w-[126px] sm:min-w-[185px] text-center px-1 truncate">
                  {getMonthLabel(viewYear, viewMonth)}
                </h1>
                <button
                  type="button"
                  onClick={() => stepMonth(1)}
                  aria-label="Next month"
                  className="p-1.5 sm:p-2 min-w-[36px] min-h-[36px] sm:min-w-[38px] sm:min-h-[38px] flex items-center justify-center text-stone-600 dark:text-stone-300 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors shrink-0"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={jumpToToday}
                className="sm:ml-1 px-2.5 sm:px-3 py-1.5 sm:py-2 min-h-[36px] sm:min-h-[38px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                Today
              </button>
            </div>
          )}

          {displayMode === 'week' && (
            <div className="flex flex-wrap items-center justify-between sm:justify-start gap-1.5 w-full sm:w-auto">
              <div className="flex items-center gap-1 min-w-0">
                <button
                  type="button"
                  onClick={() => stepWeek(-1)}
                  aria-label="Previous week"
                  className="p-1.5 sm:p-2 min-w-[36px] min-h-[36px] sm:min-w-[38px] sm:min-h-[38px] flex items-center justify-center text-stone-600 dark:text-stone-300 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors shrink-0"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <h1 className="font-display text-sm sm:text-lg font-bold text-stone-900 dark:text-stone-50 min-w-[126px] sm:min-w-[165px] text-center px-1 tabular-nums truncate">
                  {formatDateRange(weekStartISO, addDaysISO(weekStartISO, 6))}
                </h1>
                <button
                  type="button"
                  onClick={() => stepWeek(1)}
                  aria-label="Next week"
                  className="p-1.5 sm:p-2 min-w-[36px] min-h-[36px] sm:min-w-[38px] sm:min-h-[38px] flex items-center justify-center text-stone-600 dark:text-stone-300 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors shrink-0"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={jumpToToday}
                className="sm:ml-1 px-2.5 sm:px-3 py-1.5 sm:py-2 min-h-[36px] sm:min-h-[38px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                This week
              </button>
            </div>
          )}

          {displayMode === 'agenda' && (
            <h1 className="font-display text-xl font-bold text-stone-900 dark:text-stone-50">
              Agenda
            </h1>
          )}

          {/* Desktop segmented control (on mobile moves neatly onto Row 2 alongside filters) */}
          <div className="hidden sm:inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs">
            {(
              [
                { id: 'month', label: 'Month' },
                { id: 'week', label: 'Week' },
                { id: 'agenda', label: 'Agenda' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setDisplayMode(m.id)}
                className={`px-3 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap ${
                  displayMode === m.id
                    ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Row 2 on mobile / Right actions on desktop */}
        <div className="flex items-stretch sm:items-center justify-between sm:justify-start gap-2">
          <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 min-w-0 flex-1 sm:flex-none">
            <div className="inline-flex sm:hidden p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-[11px] self-start shrink-0">
              {(
                [
                  { id: 'month', label: 'Month' },
                  { id: 'week', label: 'Week' },
                  { id: 'agenda', label: 'Agenda' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDisplayMode(m.id)}
                  className={`px-2.5 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap ${
                    displayMode === m.id
                      ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
              {hasImmediateProfiles && (
                <HouseholdFilterDropdown
                  profiles={profiles}
                  selectedIds={activeSelectedMemberIds}
                  onChange={setSelectedMemberIds}
                  align="right"
                  compact
                />
              )}

              <button
                type="button"
                onClick={toggleShowPrivate}
                aria-pressed={!showPrivate}
                aria-label={showPrivate ? 'Hide private events' : 'Show private events'}
                title={showPrivate ? 'Private events shown — tap to hide' : 'Private events hidden — tap to show'}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 min-h-[44px] sm:min-h-[40px] text-xs sm:text-sm font-medium rounded-xl border transition-colors whitespace-nowrap ${
                  !showPrivate
                    ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-300 dark:border-brand-700 text-brand-900 dark:text-gold-400'
                    : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                }`}
              >
                {showPrivate ? (
                  <Eye className="w-4 h-4 shrink-0" />
                ) : (
                  <EyeOff className="w-4 h-4 shrink-0" />
                )}
                <span className="hidden sm:inline">
                  {showPrivate ? 'Private' : 'Private hidden'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setFiltersOpen((o) => !o)}
                aria-expanded={filtersOpen}
                aria-label="Filter and search calendar"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 sm:py-2 min-h-[44px] sm:min-h-[40px] text-xs sm:text-sm font-medium rounded-xl border transition-colors whitespace-nowrap ${
                  filtersOpen || activeFilterCount > 0
                    ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-300 dark:border-brand-700 text-brand-900 dark:text-gold-400'
                    : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4 shrink-0" />
                <span>
                  Filters{activeFilterCount > 0 ? ` · ${activeFilterCount}` : ''}
                </span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('notes')}
            aria-label={dueReminderCount > 0 ? `Open reminders (${dueReminderCount} due)` : 'Open reminders'}
            className="sm:hidden relative flex flex-col items-center justify-center gap-1 min-w-[72px] min-h-[76px] px-2.5 py-2 rounded-2xl border bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] text-brand-900 dark:text-stone-100 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] active:scale-[0.98] transition-all shrink-0"
          >
            <span className="relative w-8 h-8 rounded-xl bg-amber-100/90 dark:bg-gold-400/20 text-amber-800 dark:text-gold-300 flex items-center justify-center">
              <BookmarkCheck className="w-4 h-4" />
              {dueReminderCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-1.5 -right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-brand-700 dark:bg-gold-400 text-white dark:text-brand-950 text-[10px] font-bold leading-none flex items-center justify-center tabular-nums"
                >
                  {dueReminderCount > 9 ? '9+' : dueReminderCount}
                </span>
              )}
            </span>
            <span className="text-[11px] font-semibold tracking-tight leading-none whitespace-nowrap">
              Reminders
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('notes')}
            aria-label={dueReminderCount > 0 ? `Open reminders (${dueReminderCount} due)` : 'Open reminders'}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs sm:text-sm font-medium rounded-xl border bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] transition-colors whitespace-nowrap shrink-0"
          >
            <BookmarkCheck className="w-4 h-4 text-amber-700 dark:text-gold-400 shrink-0" />
            <span>Reminders</span>
            {dueReminderCount > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-brand-700 dark:bg-gold-400 text-white dark:text-brand-950 text-[10px] font-bold leading-none inline-flex items-center justify-center tabular-nums">
                {dueReminderCount > 9 ? '9+' : dueReminderCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onAddEvent({ date: selectedDay })}
            className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs sm:text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 rounded-xl transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Add event</span>
          </button>
        </div>
      </div>

      {/* Quiet contextual line when filtering members or hiding private events */}
      {(activeFilterSummary || !showPrivate) && (
        <p className="text-xs text-stone-500 dark:text-stone-400 flex flex-wrap items-center justify-between gap-2 px-0.5">
          <span>
            {activeFilterSummary && !showPrivate
              ? `${activeFilterSummary} · Private events hidden`
              : activeFilterSummary || 'Private events hidden'}
          </span>
          <span className="flex items-center gap-3 shrink-0">
            {!showPrivate && (
              <button
                type="button"
                onClick={toggleShowPrivate}
                className="text-brand-700 dark:text-gold-400 font-medium hover:underline whitespace-nowrap"
              >
                Show private
              </button>
            )}
            {activeFilterSummary && (
              <button
                type="button"
                onClick={() => setSelectedMemberIds([])}
                className="text-brand-700 dark:text-gold-400 font-medium hover:underline whitespace-nowrap"
              >
                Show everyone
              </button>
            )}
          </span>
        </p>
      )}

      {/* Collapsible Filter, Search & Sync Tools Panel */}
      {filtersOpen && (
        <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search titles, schools, clinics, references..."
                aria-label="Search family calendar"
                className="w-full pl-9 pr-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('all');
                    setSearchQuery('');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-stone-600 dark:text-stone-300 hover:text-stone-950 dark:hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                  Clear filters
                </button>
              )}
              {onImportWorkRota && (
                <button
                  type="button"
                  onClick={onImportWorkRota}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
                >
                  <Briefcase className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  Import work rota
                </button>
              )}
              {onOpenGoogleCalendar && (
                <button
                  type="button"
                  onClick={onOpenGoogleCalendar}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
                >
                  <Calendar className="w-3.5 h-3.5 text-brand-700 dark:text-gold-400" />
                  Google Calendar
                </button>
              )}
              <button
                type="button"
                onClick={onScanLetter}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5 text-gold-600 dark:text-gold-400" />
                Scan letter
              </button>
              <button
                type="button"
                onClick={handleExportICS}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Export .ics
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                selectedCategory === 'all'
                  ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-950'
                  : 'bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
              }`}
            >
              All categories
            </button>
            {CATEGORIES.map((cat) => {
              const active = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(active ? 'all' : cat.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-950'
                      : 'bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] text-stone-700 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                  }`}
                >
                  {isBirthdayCategory(cat.id) ? (
                    <Cake
                      className={`w-3 h-3 shrink-0 ${
                        active ? 'text-current' : 'text-fuchsia-700 dark:text-fuchsia-400'
                      }`}
                      aria-hidden="true"
                    />
                  ) : cat.id === 'health' ? (
                    <Hospital
                      className={`w-3 h-3 shrink-0 ${
                        active ? 'text-current' : 'text-rose-700 dark:text-rose-400'
                      }`}
                      aria-hidden="true"
                    />
                  ) : (
                    <span className={`w-2 h-2 rounded-full shrink-0 ${cat.dotClass}`} />
                  )}
                  {cat.shortLabel || cat.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* MONTH VIEW */}
      {displayMode === 'month' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Calm spacious Month Grid grouped into week rows for continuous multi-day holiday bars */}
          <section className="lg:col-span-8 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
            <div className="grid grid-cols-7 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B]">
              {WEEKDAYS.map((wd, i) => (
                <div
                  key={wd}
                  className={`py-2.5 text-center text-[11px] font-semibold tracking-wide ${
                    i >= 5 ? 'text-stone-400 dark:text-stone-500' : 'text-stone-600 dark:text-stone-400'
                  }`}
                >
                  {wd}
                </div>
              ))}
            </div>

            <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
              {monthWeeksData.map((week) => {
                const { cells, holidayLayout, dayBuckets } = week;
                const desktopLineCap = holidayLayout.laneCount >= 2 ? 2 : 3;

                return (
                  <div key={week.key} className="relative">
                    {/* Interactive 7-column cell background layer */}
                    <div className="grid grid-cols-7 divide-x divide-[#ECE6D6] dark:divide-[#223250] absolute inset-0">
                      {cells.map((cell) => {
                        const isSelected = cell.iso === selectedDay;
                        const weekend = isWeekendISO(cell.iso);
                        return (
                          <button
                            key={cell.iso}
                            type="button"
                            onClick={() => handleSelectDay(cell.iso)}
                            aria-label={formatDayHeading(cell.iso, todayISO)}
                            aria-pressed={isSelected}
                            className={`h-full w-full transition-colors focus-visible:z-20 ${
                              isSelected
                                ? 'bg-brand-50/90 dark:bg-brand-950/50 ring-2 ring-inset ring-brand-700 dark:ring-gold-400'
                                : weekend && cell.inCurrentMonth
                                  ? 'bg-[#FFFDF8] dark:bg-[#111A2B] hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45]'
                                  : cell.inCurrentMonth
                                    ? 'bg-white dark:bg-[#152036] hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45]'
                                    : 'bg-[#FDFBF5]/60 dark:bg-[#0D1422] hover:bg-[#F4EFE0]/70 dark:hover:bg-[#152036]'
                            }`}
                          />
                        );
                      })}
                    </div>

                    {/* Foreground content layer: day numbers -> spanning holiday bars -> single-day items */}
                    <div className="relative z-10 pointer-events-none flex flex-col min-h-[56px] sm:min-h-[104px] compact-landscape-cell pb-1 sm:pb-2">
                      {/* Row A: Day numbers */}
                      <div className="grid grid-cols-7">
                        {cells.map((cell) => {
                          const isToday = cell.iso === todayISO;
                          const isSelected = cell.iso === selectedDay;
                          const dayOccs = dayBuckets.get(cell.iso)?.occs || [];
                          const dayUkOccasions = monthOccasionsByDate.get(cell.iso) || [];
                          return (
                            <div
                              key={cell.iso}
                              className="px-1.5 sm:px-2 pt-1.5 sm:pt-2 pb-0.5 flex items-center justify-between gap-0.5"
                            >
                              <span
                                className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs tabular-nums ${
                                  isToday
                                    ? 'bg-brand-700 dark:bg-gold-500 text-white dark:text-stone-950 font-bold'
                                    : isSelected
                                      ? 'text-brand-900 dark:text-gold-400 font-bold'
                                      : cell.inCurrentMonth
                                        ? 'text-stone-800 dark:text-stone-100 font-medium'
                                        : 'text-stone-400 dark:text-stone-600'
                                }`}
                              >
                                {cell.dayNumber}
                              </span>
                              {(dayUkOccasions.length > 0 ||
                                dayOccs.some((o) => o.event.childcareNeeded)) && (
                                <span className="flex items-center gap-0.5 shrink-0">
                                  {dayUkOccasions.map((ukOcc) => (
                                    <span
                                      key={ukOcc.id}
                                      title={ukOcc.name}
                                      aria-label={ukOcc.name}
                                      className="pointer-events-auto inline-flex items-center justify-center"
                                    >
                                      <OccasionIcon
                                        icon={ukOcc.icon}
                                        className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0"
                                      />
                                    </span>
                                  ))}
                                  {dayOccs.some((o) => o.event.childcareNeeded) && (
                                    <span
                                      title="Childcare cover needed"
                                      className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                                    />
                                  )}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Row B: Continuous spanning bars for multi-day holidays (> 1 day) */}
                      {holidayLayout.laneCount > 0 && (
                        <div className="space-y-0.5 py-0.5">
                          {Array.from({ length: holidayLayout.laneCount }, (_, laneIdx) => {
                            const laneSegs = holidayLayout.segments.filter((s) => s.lane === laneIdx);
                            return (
                              <div key={laneIdx} className="grid grid-cols-7 items-center">
                                {laneSegs.map((seg) => {
                                  const cat = CATEGORY_MAP[seg.occ.event.category] || CATEGORY_MAP.school_holiday;
                                  const borderTone =
                                    BAR_BORDER_CLASSES[seg.occ.event.category] ||
                                    'border-amber-300/80 dark:border-amber-700/70';
                                  const isActiveRange =
                                    selectedDay >= seg.occ.startDate && selectedDay <= seg.occ.endDate;

                                  return (
                                    <button
                                      key={seg.id}
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (isActiveRange) {
                                          onEditEvent(seg.occ.event);
                                        } else {
                                          handleSelectDay(seg.firstVisibleISO);
                                        }
                                      }}
                                      title={`${seg.occ.event.title} (${formatDateRange(seg.occ.startDate, seg.occ.endDate)})`}
                                      className={`pointer-events-auto ${COL_START_CLASSES[seg.startCol]} ${COL_SPAN_CLASSES[seg.spanCols]} row-start-1 h-[17px] sm:h-[20px] flex items-center text-left text-[9px] sm:text-[11px] font-medium leading-none truncate transition-opacity hover:opacity-90 border-y ${borderTone} ${cat.bandClass} ${
                                        seg.continuesLeft
                                          ? 'rounded-l-none pl-1.5 ml-0 border-l-0'
                                          : 'rounded-l-md pl-1.5 ml-1 border-l'
                                      } ${
                                        seg.continuesRight
                                          ? 'rounded-r-none pr-1.5 mr-0 border-r-0'
                                          : 'rounded-r-md pr-1.5 mr-1 border-r'
                                      }`}
                                    >
                                      <span className="truncate">{seg.occ.event.title}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Row C: Remaining single-day events, birthdays (cake icon) & reminders */}
                      <div className="grid grid-cols-7 flex-1">
                        {cells.map((cell) => {
                          const bucket = dayBuckets.get(cell.iso);
                          const covered = holidayLayout.coveredKeysByDay.get(cell.iso);
                          const cellOccs = (bucket?.occs || []).filter(
                            (o) => !covered?.has(o.occurrenceKey)
                          );
                          const cellRems = bucket?.rems || [];
                          const dayExtras = timetableExtrasByDay.get(cell.iso);
                          const { peGroup: dayPeGroup, otherReminders: otherCellRems } =
                            groupPeKitForDay(cellRems, dayExtras?.peKit, profileMap);
                          const dayIngredients = dayExtras?.ingredients ?? [];
                          const extraItemsCount = (dayPeGroup ? 1 : 0) + dayIngredients.length;
                          const totalCellItems =
                            cellOccs.length + otherCellRems.length + extraItemsCount;

                          const remainingAfterOccs = Math.max(0, desktopLineCap - cellOccs.length);
                          const renderedRems = otherCellRems.slice(0, remainingAfterOccs);
                          const remainingAfterRems = Math.max(
                            0,
                            remainingAfterOccs - renderedRems.length
                          );
                          const showDesktopPeKit = Boolean(dayPeGroup && remainingAfterRems > 0);
                          const remainingAfterPe = Math.max(
                            0,
                            remainingAfterRems - (showDesktopPeKit ? 1 : 0)
                          );
                          const renderedIngredients = dayIngredients.slice(0, remainingAfterPe);

                          return (
                            <div
                              key={cell.iso}
                              className="px-1.5 sm:px-2 pt-0.5 min-w-0 flex flex-col gap-0.5"
                            >
                              {/* Mobile compact indicator row: cake for birthdays, hospital for health, shirt/chef-hat for timetable kits, paw for pets */}
                              {totalCellItems > 0 && (
                                <div className="sm:hidden flex flex-wrap items-center gap-1 pt-0.5">
                                  {cellOccs.slice(0, 4).map((o) => {
                                    if (isBirthdayCategory(o.event.category)) {
                                      return (
                                        <Cake
                                          key={o.occurrenceKey}
                                          className="w-3 h-3 text-fuchsia-700 dark:text-fuchsia-400 shrink-0"
                                          aria-label={getEventTitle(o.event)}
                                        />
                                      );
                                    }
                                    if (o.event.category === 'health') {
                                      return (
                                        <Hospital
                                          key={o.occurrenceKey}
                                          className="w-3 h-3 text-rose-700 dark:text-rose-400 shrink-0"
                                          aria-label={getEventTitle(o.event)}
                                        />
                                      );
                                    }
                                    const binKind = getBinCollectionKind(o.event);
                                    if (binKind) {
                                      return (
                                        <Trash2
                                          key={o.occurrenceKey}
                                          className={`w-3 h-3 shrink-0 ${
                                            binKind === 'all_bins'
                                              ? 'text-amber-600 dark:text-amber-400'
                                              : 'text-emerald-700 dark:text-emerald-400'
                                          }`}
                                          aria-label={getEventTitle(o.event)}
                                        />
                                      );
                                    }
                                    const workMeta = getWorkShiftAppearance(o.event);
                                    return (
                                      <span
                                        key={o.occurrenceKey}
                                        style={workMeta.dotStyle}
                                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${workMeta.dotClass}`}
                                      />
                                    );
                                  })}
                                  {cellOccs.length < 4 &&
                                    otherCellRems.slice(0, 4 - cellOccs.length).map((r) =>
                                      r.topic === 'pet' ? (
                                        <PawPrint
                                          key={r.id}
                                          className="w-2.5 h-2.5 text-amber-700 dark:text-amber-400 shrink-0"
                                          aria-label={r.title}
                                        />
                                      ) : (
                                        <span
                                          key={r.id}
                                          className="w-1.5 h-1.5 rounded-full bg-gold-500 shrink-0"
                                        />
                                      )
                                    )}
                                  {dayPeGroup && cellOccs.length + otherCellRems.length < 4 && (
                                    <Shirt
                                      className="w-2.5 h-2.5 text-sky-700 dark:text-sky-400 shrink-0"
                                      aria-label={dayPeGroup.label}
                                    />
                                  )}
                                  {dayIngredients.length > 0 &&
                                    cellOccs.length + otherCellRems.length + (dayPeGroup ? 1 : 0) <
                                      4 && (
                                      <ChefHat
                                        className="w-2.5 h-2.5 text-emerald-700 dark:text-emerald-400 shrink-0"
                                        aria-label={`Ingredients · ${dayIngredients[0].childName}`}
                                      />
                                    )}
                                  {totalCellItems > 4 && (
                                    <span className="text-[9px] text-stone-400 leading-none tabular-nums">
                                      +{totalCellItems - 4}
                                    </span>
                                  )}
                                </div>
                              )}

                              {/* Desktop crisp event lines */}
                              {totalCellItems > 0 && (
                                <div className="hidden sm:flex flex-col gap-0.5 w-full min-w-0">
                                  {cellOccs.slice(0, desktopLineCap).map((o) => {
                                    const isBirthday = isBirthdayCategory(o.event.category);
                                    const isHealth = o.event.category === 'health';
                                    const binKind = getBinCollectionKind(o.event);
                                    const workMeta = getWorkShiftAppearance(o.event);
                                    const isStarred = isWorkRotaStarred(o.event);
                                    const displayTitle = getEventTitle(o.event);
                                    if (workMeta.isWork) {
                                      return (
                                        <div
                                          key={o.occurrenceKey}
                                          title={
                                            workMeta.personName
                                              ? `${workMeta.personName} · ${o.event.title}`
                                              : o.event.title
                                          }
                                          className={`flex items-center gap-1 min-w-0 text-[11px] leading-tight ${
                                            workMeta.isDayOff
                                              ? 'text-stone-400 dark:text-stone-500'
                                              : 'text-stone-800 dark:text-stone-200'
                                          }`}
                                        >
                                          <span
                                            style={workMeta.badgeStyle}
                                            className={`px-1 py-[1px] rounded border text-[10px] font-bold leading-none shrink-0 tabular-nums ${workMeta.badgeClass}`}
                                          >
                                            {workMeta.shiftCode}
                                          </span>
                                          <span className="truncate">
                                            {workMeta.personName || displayTitle}
                                          </span>
                                          {isStarred && (
                                            <Star
                                              className="w-2.5 h-2.5 shrink-0 text-amber-500 fill-amber-400"
                                              aria-label="Updated shift"
                                            />
                                          )}
                                        </div>
                                      );
                                    }
                                    return (
                                      <div
                                        key={o.occurrenceKey}
                                        className="flex items-center gap-1 min-w-0 text-[11px] leading-tight text-stone-800 dark:text-stone-200"
                                      >
                                        {isBirthday ? (
                                          <Cake
                                            className="w-3 h-3 shrink-0 text-fuchsia-700 dark:text-fuchsia-400"
                                            aria-hidden="true"
                                          />
                                        ) : isHealth ? (
                                          <Hospital
                                            className="w-3 h-3 shrink-0 text-rose-700 dark:text-rose-400"
                                            aria-hidden="true"
                                          />
                                        ) : binKind ? (
                                          <Trash2
                                            className={`w-3 h-3 shrink-0 ${
                                              binKind === 'all_bins'
                                                ? 'text-amber-600 dark:text-amber-400'
                                                : 'text-emerald-700 dark:text-emerald-400'
                                            }`}
                                            aria-hidden="true"
                                          />
                                        ) : (
                                          <span
                                            style={workMeta.dotStyle}
                                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${workMeta.dotClass}`}
                                          />
                                        )}
                                        <span className={`truncate ${isBirthday ? 'font-medium' : ''}`}>
                                          {!o.event.allDay && o.event.startTime
                                            ? `${o.event.startTime} `
                                            : ''}
                                          {displayTitle}
                                        </span>
                                      </div>
                                    );
                                  })}
                                  {renderedRems.map((r) => {
                                    const names = getAssignedNames(r.memberIds);
                                    const label = names ? `${r.title} · ${names}` : r.title;
                                    return (
                                      <div
                                        key={r.id}
                                        title={label}
                                        className="flex items-center gap-1 min-w-0 text-[11px] leading-tight text-stone-600 dark:text-stone-400 italic"
                                      >
                                        {r.topic === 'pet' ? (
                                          <PawPrint
                                            className="w-3 h-3 shrink-0 text-amber-700 dark:text-amber-400 not-italic"
                                            aria-hidden="true"
                                          />
                                        ) : (
                                          <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-gold-500" />
                                        )}
                                        <span className="truncate">{label}</span>
                                      </div>
                                    );
                                  })}
                                  {showDesktopPeKit && dayPeGroup && (
                                    <div
                                      title={dayPeGroup.label}
                                      className="flex items-center gap-1 min-w-0 text-[11px] leading-tight text-sky-800 dark:text-sky-300 font-medium"
                                    >
                                      <Shirt
                                        className="w-3 h-3 shrink-0 text-sky-700 dark:text-sky-400"
                                        aria-hidden="true"
                                      />
                                      <span className="truncate">{dayPeGroup.label}</span>
                                    </div>
                                  )}
                                  {renderedIngredients.map((ing) => (
                                    <div
                                      key={`${ing.timetableId}_${ing.lessonId}`}
                                      title={`Ingredients · ${ing.childName} · ${ing.subject}`}
                                      className="flex items-center gap-1 min-w-0 text-[11px] leading-tight text-emerald-800 dark:text-emerald-300 font-medium"
                                    >
                                      <ChefHat
                                        className="w-3 h-3 shrink-0 text-emerald-700 dark:text-emerald-400"
                                        aria-hidden="true"
                                      />
                                      <span className="truncate">
                                        Ingredients · {ing.childName}
                                      </span>
                                    </div>
                                  ))}
                                  {totalCellItems > desktopLineCap && (
                                    <span className="text-[10px] font-medium text-stone-500 dark:text-stone-400 pl-2.5 tabular-nums">
                                      +{totalCellItems - desktopLineCap} more
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Sticky Selected Day Detail Panel (below grid on mobile) */}
          {(() => {
            const selectedDayExtras = timetableExtrasByDay.get(selectedDay) || {
              peKit: null,
              ingredients: [],
            };
            const cateringLessonsOnSelectedDay =
              selectedDay >= todayISO
                ? getCateringLessonsForDate(selectedDay, {
                    timetables,
                    profiles,
                    events,
                    publicBankHolidays,
                    selectedMemberIds: activeSelectedMemberIds,
                  })
                : [];
            const selectedDayGrouped = groupPeKitForDay(
              selectedDayDetails.rems,
              selectedDayExtras.peKit,
              profileMap,
              { dateISO: selectedDay, events, publicBankHolidays }
            );
            const selectedDayTotalCount =
              selectedDayUkOccasions.length +
              selectedDayDetails.occs.length +
              selectedDayGrouped.otherReminders.length +
              (selectedDayGrouped.peGroup ? 1 : 0) +
              selectedDayExtras.ingredients.length;

            const openCalendarIngEditorFor = (targetKey?: string) => {
              if (cateringLessonsOnSelectedDay.length === 0) return;
              const chosen =
                (targetKey &&
                  cateringLessonsOnSelectedDay.find(
                    (c) => `${c.timetable.id}|${c.lesson.id}` === targetKey
                  )) ||
                cateringLessonsOnSelectedDay[0];
              const resolved = getLessonIngredientsForDate(chosen.lesson, selectedDay, todayISO);
              setCalendarIngEditor({
                dateISO: selectedDay,
                targetKey: `${chosen.timetable.id}|${chosen.lesson.id}`,
                draftText: resolved?.rawText || '',
              });
            };

            const handleSaveCalendarIngredients = async (clearForDate = false) => {
              if (!calendarIngEditor || savingCalendarIng) return;
              const [ttId, lsnId] = calendarIngEditor.targetKey.split('|');
              const tt = timetables.find((t) => t.id === ttId);
              if (!tt) return;
              const targetDate = calendarIngEditor.dateISO;
              const cleanedText = clearForDate ? '' : formatIngredientsText(calendarIngEditor.draftText);

              setSavingCalendarIng(true);
              try {
                const nextLessons: TimetableLesson[] = tt.lessons.map((l) => {
                  if (l.id !== lsnId) return l;
                  const nextMap = sanitizeIngredientsByDate(l.ingredientsByDate, todayISO);
                  if (
                    l.ingredientsEnabled === true &&
                    Array.isArray(l.ingredientsDates) &&
                    parseIngredientsLines(l.ingredientsText).length > 0
                  ) {
                    const legacyText = formatIngredientsText(l.ingredientsText || '');
                    for (const legDate of sanitizeIngredientDates(l.ingredientsDates, todayISO)) {
                      if (legDate !== targetDate && !nextMap[legDate] && legacyText) {
                        nextMap[legDate] = legacyText;
                      }
                    }
                  }
                  if (cleanedText) {
                    nextMap[targetDate] = cleanedText;
                  } else {
                    delete nextMap[targetDate];
                  }
                  const sanitized = sanitizeTimetableLesson(
                    {
                      ...l,
                      ingredientsEnabled: false,
                      ingredientsText: '',
                      ingredientsDates: [],
                      ingredientsByDate: nextMap,
                    },
                    l.week
                  );
                  return sanitized || l;
                });

                await updateTimetable(tt.id, {
                  childId: tt.childId,
                  label: tt.label,
                  schoolName: tt.schoolName,
                  rotation: tt.rotation,
                  weekStyle: tt.weekStyle,
                  anchorMonday: tt.anchorMonday,
                  anchorWeek: tt.anchorWeek,
                  skipHolidayWeeks: tt.skipHolidayWeeks,
                  showOnMyDay: tt.showOnMyDay,
                  lessons: nextLessons,
                  sourceNote: tt.sourceNote,
                  toastMessage: cleanedText
                    ? `Saved ingredients for ${formatShortDate(targetDate)}.`
                    : `Removed ingredients for ${formatShortDate(targetDate)}.`,
                });
                setCalendarIngEditor(null);
              } catch (err) {
                showToast(formatFirestoreUserError(err, 'Could not save ingredient. Please try again.'), 'error');
              } finally {
                setSavingCalendarIng(false);
              }
            };

            const editingMatch = calendarIngEditor
              ? cateringLessonsOnSelectedDay.find(
                  (c) => `${c.timetable.id}|${c.lesson.id}` === calendarIngEditor.targetKey
                ) || null
              : null;
            const editingHasExistingForDate = Boolean(
              editingMatch &&
                calendarIngEditor &&
                getLessonIngredientsForDate(editingMatch.lesson, calendarIngEditor.dateISO, todayISO)
            );

            return (
              <aside className="lg:col-span-4 lg:sticky lg:top-20 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
                <div className="px-3.5 sm:px-5 py-3 sm:py-4 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="font-display text-base font-bold text-stone-900 dark:text-stone-100 truncate">
                      {formatDayHeading(selectedDay, todayISO)}
                    </h2>
                    <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                      {selectedDayTotalCount} {selectedDayTotalCount === 1 ? 'item' : 'items'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {cateringLessonsOnSelectedDay.length > 0 && (
                      <button
                        type="button"
                        onClick={() => openCalendarIngEditorFor()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 border border-emerald-200/80 dark:border-emerald-800/70 rounded-xl transition-colors whitespace-nowrap"
                      >
                        <ChefHat className="w-3.5 h-3.5 shrink-0" />
                        <span>Ingredients</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onAddEvent({ date: selectedDay })}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 rounded-xl transition-colors whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                </div>

                {calendarIngEditor && calendarIngEditor.dateISO === selectedDay && cateringLessonsOnSelectedDay.length > 0 && (
                  <div className="px-4 sm:px-5 py-3.5 bg-[#FDFBF5] dark:bg-[#111A2B] border-b border-[#E6DFCC] dark:border-[#283A5C] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-1.5">
                        <ChefHat className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                        <span>Ingredients for {formatShortDate(selectedDay)}</span>
                      </p>
                      <button
                        type="button"
                        onClick={() => setCalendarIngEditor(null)}
                        aria-label="Close ingredients editor"
                        className="p-1 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 rounded-md"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {cateringLessonsOnSelectedDay.length > 1 ? (
                      <select
                        value={calendarIngEditor.targetKey}
                        onChange={(e) => openCalendarIngEditorFor(e.target.value)}
                        aria-label="Choose lesson for ingredients"
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                      >
                        {cateringLessonsOnSelectedDay.map((c) => (
                          <option
                            key={`${c.timetable.id}|${c.lesson.id}`}
                            value={`${c.timetable.id}|${c.lesson.id}`}
                          >
                            {c.childName} · {c.lesson.subject}
                            {c.lesson.startTime ? ` (${c.lesson.startTime})` : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="text-[11px] text-stone-500 dark:text-stone-400">
                        {cateringLessonsOnSelectedDay[0].childName} ·{' '}
                        {cateringLessonsOnSelectedDay[0].lesson.subject}
                        {cateringLessonsOnSelectedDay[0].lesson.startTime
                          ? ` · ${cateringLessonsOnSelectedDay[0].lesson.startTime}`
                          : ''}
                      </p>
                    )}

                    <textarea
                      rows={3}
                      maxLength={LIMITS.TIMETABLE_INGREDIENTS_MAX}
                      value={calendarIngEditor.draftText}
                      onChange={(e) =>
                        setCalendarIngEditor((prev) =>
                          prev ? { ...prev, draftText: e.target.value } : null
                        )
                      }
                      placeholder="Enter one ingredient per line"
                      aria-label={`Ingredients for ${formatShortDate(selectedDay)}`}
                      className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 resize-y"
                    />

                    <div className="flex items-center justify-between gap-2">
                      {editingHasExistingForDate ? (
                        <button
                          type="button"
                          disabled={savingCalendarIng}
                          onClick={() => void handleSaveCalendarIngredients(true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35 disabled:opacity-60"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove date
                        </button>
                      ) : (
                        <span className="text-[11px] text-stone-400 dark:text-stone-500">
                          Only shows on {formatShortDate(selectedDay)}
                        </span>
                      )}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={savingCalendarIng}
                          onClick={() => setCalendarIngEditor(null)}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingCalendarIng}
                          onClick={() => void handleSaveCalendarIngredients(false)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#203151] hover:bg-[#16233B] text-white dark:bg-[#FFCB15] dark:hover:bg-[#f0be0a] dark:text-[#0D1422] disabled:opacity-60"
                        >
                          {savingCalendarIng ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5" />
                          )}
                          Save
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {selectedDayChildcare > 0 && (
                  <div className="px-5 py-2.5 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-900/50 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>Childcare cover flagged on this day.</span>
                  </div>
                )}

                {selectedDayTotalCount === 0 ? (
                  <div className="px-5 py-10 text-center space-y-2">
                    <p className="text-sm text-stone-600 dark:text-stone-400">
                      Nothing planned for {formatShortDate(selectedDay)}.
                    </p>
                    <button
                      type="button"
                      onClick={() => onAddEvent({ date: selectedDay })}
                      className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline"
                    >
                      + Add an event on this date
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                    {selectedDayUkOccasions.map((ukOcc) => (
                      <div
                        key={ukOcc.id}
                        className="px-5 py-3.5 flex items-center gap-3 bg-[#FFFDF8] dark:bg-[#111A2B]"
                      >
                        <span
                          aria-hidden="true"
                          className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${ukOcc.badgeBgClass}`}
                        >
                          <OccasionIcon icon={ukOcc.icon} className="w-5 h-5" />
                        </span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                            {ukOcc.name}
                          </p>
                          <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                            {formatShortDate(ukOcc.dateISO)} · {ukOcc.categoryLabel}
                          </p>
                          <p className="text-xs text-stone-500 dark:text-stone-400">
                            {ukOcc.description}
                          </p>
                        </div>
                      </div>
                    ))}
                    {selectedDayDetails.occs.map((occ) => {
                      const ev = occ.event;
                      const cat = CATEGORY_MAP[ev.category] || CATEGORY_MAP.other;
                      const isBirthday = isBirthdayCategory(ev.category);
                      const isHealth = ev.category === 'health';
                      const binKind = getBinCollectionKind(ev);
                      const workMeta = getWorkShiftAppearance(ev);
                      const isDayOff = workMeta.isDayOff;
                      const isStarred = isWorkRotaStarred(ev);
                      const isWork = workMeta.isWork;
                      const isMultiDay = occ.startDate < occ.endDate;
                      const hasResolvedMembers = ev.memberIds.some((id) => profileMap.has(id));
                      const displayTitle =
                        isWork && isWorkRotaEvent(ev)
                          ? formatWorkRotaDisplayTitle(ev, workMeta.personName, {
                              includePerson: !hasResolvedMembers,
                            })
                          : getEventTitle(ev);
                      return (
                        <div
                          key={occ.occurrenceKey}
                          id={`calendar-event-${ev.id}`}
                          className={`px-5 py-3.5 space-y-2 transition-all duration-300 ${
                            highlightedEventId === ev.id
                              ? 'bg-amber-100/90 dark:bg-amber-950/60 ring-2 ring-inset ring-amber-500 rounded-xl shadow-md'
                              : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <button
                              type="button"
                              onClick={() => onEditEvent(ev)}
                              className="flex items-center gap-3 text-left min-w-0 flex-1 group"
                            >
                              {hasResolvedMembers ? (
                                <MemberAvatarStack
                                  memberIds={ev.memberIds}
                                  profileMap={profileMap}
                                  size="lg"
                                  max={2}
                                />
                              ) : isBirthday ? (
                                <span
                                  aria-hidden="true"
                                  className="w-10 h-10 rounded-full bg-fuchsia-100 dark:bg-fuchsia-950/60 text-fuchsia-700 dark:text-fuchsia-300 flex items-center justify-center shrink-0"
                                >
                                  <Cake className="w-4.5 h-4.5" />
                                </span>
                              ) : isHealth ? (
                                <span
                                  aria-hidden="true"
                                  className="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0"
                                >
                                  <Hospital className="w-4.5 h-4.5" />
                                </span>
                              ) : binKind ? (
                                <span
                                  aria-hidden="true"
                                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                                    binKind === 'all_bins'
                                      ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                                      : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  }`}
                                >
                                  <Trash2 className="w-4.5 h-4.5" />
                                </span>
                              ) : (
                                <span
                                  aria-hidden="true"
                                  className="w-10 h-10 rounded-full bg-[#F4EFE0] dark:bg-[#1E2C47] flex items-center justify-center shrink-0"
                                >
                                  <span
                                    style={workMeta.dotStyle}
                                    className={`w-3 h-3 rounded-full ${workMeta.dotClass}`}
                                  />
                                </span>
                              )}
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div
                              className={`text-sm flex items-center gap-1.5 transition-colors ${
                                isDayOff
                                  ? 'font-medium text-stone-500 dark:text-stone-400 group-hover:text-stone-800 dark:group-hover:text-stone-200'
                                  : 'font-semibold text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400'
                              }`}
                            >
                              {isWork && (
                                <span
                                  style={workMeta.badgeStyle}
                                  className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold leading-none shrink-0 tabular-nums ${workMeta.badgeClass}`}
                                >
                                  {workMeta.shiftCode}
                                </span>
                              )}
                              <span className="truncate">
                                {displayTitle}
                                {occ.turningAge !== null ? ` · Turns ${occ.turningAge}` : ''}
                              </span>
                              {isStarred && (
                                <Star
                                  className="w-3.5 h-3.5 shrink-0 text-amber-500 fill-amber-400"
                                  aria-label="Updated in rota"
                                />
                              )}
                            </div>
                            <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                              {isDayOff
                                ? 'Day off'
                                : isMultiDay
                                  ? formatDateRange(occ.startDate, occ.endDate)
                                  : ev.allDay || !ev.startTime
                                    ? 'All day'
                                    : ev.endTime
                                      ? `${ev.startTime}–${ev.endTime}`
                                      : ev.startTime}
                              {' · '}
                              {cat.shortLabel || cat.label}
                              {ev.category === 'other' && getOtherSubtypeDisplay(ev.sourceTag) ? ` (${getOtherSubtypeDisplay(ev.sourceTag)})` : ''}
                              {!isBirthday && ev.recurrence !== 'none' && (
                                <>
                                  {' · '}
                                  <span className="inline-flex items-center gap-0.5 align-baseline">
                                    <Repeat className="w-3 h-3 shrink-0" aria-hidden="true" />
                                    {formatRecurrenceSummary(ev.recurrence, ev.recurrenceConfig)}
                                  </span>
                                </>
                              )}
                            </p>
                            {isWork && ev.notes && (
                              <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                                {ev.notes}
                              </p>
                            )}
                            {ev.location && (
                              <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                                {ev.location}
                              </p>
                            )}
                            {(ev.clinician || ev.referenceNumber) && (
                              <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums truncate">
                                {[ev.clinician, ev.referenceNumber ? `Ref: ${ev.referenceNumber}` : '']
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            )}
                          </div>
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          {ev.letterId && (
                            <button
                              type="button"
                              onClick={() => onViewLetterId(ev.letterId)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-brand-700 dark:text-gold-400 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg shrink-0"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              Letter
                            </button>
                          )}
                          {hasResolvedMembers && (
                            <span
                              aria-hidden="true"
                              style={workMeta.dotStyle}
                              className={`w-2.5 h-2.5 rounded-full shrink-0 ${workMeta.dotClass}`}
                            />
                          )}
                        </div>
                      </div>

                      {ev.checklist.length > 0 && (
                        <ul className="pl-6 space-y-1">
                          {ev.checklist.map((item) => (
                            <li key={item.id}>
                              <button
                                type="button"
                                onClick={() => void toggleEventChecklistItem(ev, item.id)}
                                className="inline-flex items-center gap-2 text-xs text-stone-700 dark:text-stone-300 text-left"
                              >
                                {item.done ? (
                                  <CheckSquare className="w-3.5 h-3.5 text-brand-700 dark:text-gold-400 shrink-0" />
                                ) : (
                                  <Square className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                                )}
                                <span className={item.done ? 'line-through text-stone-400' : ''}>
                                  {item.text}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}

                {selectedDayGrouped.otherReminders.map((rem) => {
                  const assignedNames = getAssignedNames(rem.memberIds);
                  const hasMembers = rem.memberIds.some((id) => profileMap.has(id));
                  return (
                    <div
                      key={rem.id}
                      className="px-5 py-3 flex items-center justify-between gap-3 bg-[#FFFDF8] dark:bg-[#111A2B]"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {hasMembers ? (
                          <MemberAvatarStack
                            memberIds={rem.memberIds}
                            profileMap={profileMap}
                            size="lg"
                            max={2}
                            ringClassName="ring-2 ring-[#FFFDF8] dark:ring-[#111A2B]"
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0"
                          >
                            <PawPrint className="w-4.5 h-4.5" />
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                            {rem.title}
                          </p>
                          <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                            {rem.topic === 'pet' ? 'Pet reminder due' : 'Reminder due'}
                            {rem.recurrence && rem.recurrence !== 'none' && (
                              <>
                                {' · '}
                                <span className="inline-flex items-center gap-0.5 align-baseline">
                                  <Repeat className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  {formatRecurrenceSummary(
                                    rem.recurrence,
                                    rem.recurrenceConfig,
                                    rem.recurrenceCompleted
                                  )}
                                </span>
                              </>
                            )}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void toggleReminderComplete(rem)}
                        aria-label={`Complete "${rem.title}"${assignedNames ? ` (${assignedNames})` : ''}`}
                        className="text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0"
                      >
                        <Square className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
                {selectedDayGrouped.peGroup && (() => {
                  const peGroup = selectedDayGrouped.peGroup;
                  const hasKids = peGroup.childIds.some((id) => profileMap.has(id));
                  return (
                    <div className="px-5 py-3 flex items-center justify-between gap-3 bg-sky-50/40 dark:bg-sky-950/20">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {hasKids ? (
                          <MemberAvatarStack
                            memberIds={peGroup.childIds}
                            profileMap={profileMap}
                            size="lg"
                            max={2}
                            ringClassName="ring-2 ring-sky-50/40 dark:ring-[#152036]"
                          />
                        ) : (
                          <span
                            aria-hidden="true"
                            className="w-10 h-10 rounded-full bg-sky-100 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0"
                          >
                            <Shirt className="w-4.5 h-4.5" />
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <p
                            className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate"
                            title={peGroup.label}
                          >
                            {peGroup.childIds.length > 0 ? 'PE kit' : peGroup.label}
                          </p>
                          <p className="text-xs text-stone-500 dark:text-stone-400">
                            {peGroup.hasTimetablePe && peGroup.hasReminderPe
                              ? 'Timetable & reminder · pack PE kit'
                              : peGroup.hasTimetablePe
                                ? 'School timetable · pack PE kit'
                                : 'School reminder · pack PE kit'}
                            {peGroup.dayOffTitle ? ` · Off school (${peGroup.dayOffTitle})` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {peGroup.hasTimetablePe && (
                          <button
                            type="button"
                            onClick={openSchoolTimetables}
                            className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline shrink-0"
                          >
                            Timetable
                          </button>
                        )}
                        {peGroup.peReminders.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleCompletePeGroup(peGroup.peReminders)}
                            aria-label={`Complete "${peGroup.label}"`}
                            className="text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0"
                          >
                            <Square className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {selectedDayExtras.ingredients.map((ing) => {
                  const key = `cal_${selectedDay}_${ing.timetableId}_${ing.lessonId}`;
                  const isExpanded = Boolean(expandedIngredients[key]);
                  const childProf = profileMap.get(ing.childId);
                  return (
                    <div
                      key={key}
                      className="px-5 py-3 space-y-2 bg-emerald-50/35 dark:bg-emerald-950/15"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleIngredientsExpanded(key)}
                          aria-expanded={isExpanded}
                          className="flex items-center gap-3 text-left min-w-0 flex-1 group"
                        >
                          {childProf ? (
                            <MemberAvatar profile={childProf} size="lg" ariaHidden />
                          ) : (
                            <span
                              aria-hidden="true"
                              className="w-10 h-10 rounded-full bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0"
                            >
                              <ChefHat className="w-4.5 h-4.5" />
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-1.5">
                              <span className="truncate" title={`Ingredients · ${ing.childName}`}>
                                Ingredients
                              </span>
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                              )}
                            </div>
                            <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                              {ing.subject}
                              {ing.startTime ? ` · ${ing.startTime}` : ''}
                              {` · ${ing.items.length} ${ing.items.length === 1 ? 'item' : 'items'}`}
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => openCalendarIngEditorFor(`${ing.timetableId}|${ing.lessonId}`)}
                          className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline shrink-0"
                        >
                          Edit
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="pl-6.5 pr-1">
                          <ul className="space-y-1 text-xs text-stone-700 dark:text-stone-200 list-disc pl-4">
                            {ing.items.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
            );
          })()}
        </div>
      )}

      {/* WEEK VIEW */}
      {displayMode === 'week' && (
        <div className="space-y-2.5">
          {/* Desktop spanning multi-day holiday strip across the week */}
          {weekViewData.holidayLayout.laneCount > 0 && (
            <div className="hidden lg:block bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-2 space-y-1">
              {Array.from({ length: weekViewData.holidayLayout.laneCount }, (_, laneIdx) => {
                const laneSegs = weekViewData.holidayLayout.segments.filter(
                  (s) => s.lane === laneIdx
                );
                return (
                  <div key={laneIdx} className="grid grid-cols-7 gap-2.5">
                    {laneSegs.map((seg) => {
                      const cat = CATEGORY_MAP[seg.occ.event.category] || CATEGORY_MAP.school_holiday;
                      const borderTone =
                        BAR_BORDER_CLASSES[seg.occ.event.category] ||
                        'border-amber-300/80 dark:border-amber-700/70';
                      return (
                        <button
                          key={seg.id}
                          type="button"
                          onClick={() => onEditEvent(seg.occ.event)}
                          className={`${COL_START_CLASSES[seg.startCol]} ${COL_SPAN_CLASSES[seg.spanCols]} row-start-1 px-2.5 py-1.5 rounded-xl border text-left text-xs font-medium truncate transition-opacity hover:opacity-90 ${borderTone} ${cat.bandClass}`}
                        >
                          {seg.occ.event.title} · {formatDateRange(seg.occ.startDate, seg.occ.endDate)}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}

          <section className="grid grid-cols-1 lg:grid-cols-7 gap-2.5">
            {weekViewData.days.map((day) => {
              const isToday = day.iso === todayISO;
              const coveredDesktop = weekViewData.holidayLayout.coveredKeysByDay.get(day.iso);
              const desktopDayOccs = day.occs.filter((o) => !coveredDesktop?.has(o.occurrenceKey));
              const dayExtras = timetableExtrasByDay.get(day.iso);
              const dayGrouped = groupPeKitForDay(day.rems, dayExtras?.peKit, profileMap, {
                dateISO: day.iso,
                events,
                publicBankHolidays,
              });
              const dayPeGroup = dayGrouped.peGroup;
              const otherWeekRems = dayGrouped.otherReminders;
              const dayIngredients = dayExtras?.ingredients ?? [];
              const extraCount = (dayPeGroup ? 1 : 0) + dayIngredients.length;
              const totalMobile = day.occs.length + otherWeekRems.length + extraCount;
              const totalDesktop = desktopDayOccs.length + otherWeekRems.length + extraCount;

              const dayUkOccasions = weekOccasionsByDate.get(day.iso) || [];
              const weekKey = `week_${day.iso}`;
              const defaultOpenMobile = isToday || day.iso === selectedDay;
              const isWeekDayOpenMobile = expandedAgendaDays[weekKey] ?? defaultOpenMobile;

              return (
                <div
                  key={day.iso}
                  className={`bg-white dark:bg-[#152036] border rounded-2xl flex flex-col overflow-hidden lg:min-h-[380px] ${
                    isToday
                      ? 'border-brand-600 dark:border-gold-400'
                      : 'border-[#E6DFCC] dark:border-[#283A5C]'
                  }`}
                >
                  <div
                    className={`px-3 py-2 sm:py-2.5 flex items-center justify-between gap-2 ${
                      isWeekDayOpenMobile ? 'border-b' : 'lg:border-b'
                    } ${
                      isToday
                        ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-200 dark:border-brand-800'
                        : 'bg-[#FDFBF5] dark:bg-[#111A2B] border-[#ECE6D6] dark:border-[#223250]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleAgendaDay(weekKey, defaultOpenMobile)}
                      aria-expanded={isWeekDayOpenMobile}
                      className="flex items-center gap-1.5 min-w-0 flex-1 text-left lg:pointer-events-none"
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-stone-400 lg:hidden shrink-0 transition-transform duration-150 ${
                          isWeekDayOpenMobile ? 'rotate-180' : ''
                        }`}
                      />
                      <span
                        className={`text-xs font-semibold ${
                          isToday
                            ? 'text-brand-800 dark:text-gold-400'
                            : 'text-stone-600 dark:text-stone-300'
                        }`}
                      >
                        {day.weekday}
                      </span>
                      <span className="text-sm font-display font-bold tabular-nums text-stone-900 dark:text-stone-100">
                        {day.dayNum}
                      </span>
                      <span className="text-[11px] text-stone-400 lg:hidden">{day.monthShort}</span>
                      {dayUkOccasions.map((ukOcc) => (
                        <span
                          key={ukOcc.id}
                          title={ukOcc.name}
                          aria-label={ukOcc.name}
                          className="inline-flex items-center shrink-0"
                        >
                          <OccasionIcon icon={ukOcc.icon} className="w-4 h-4" />
                        </span>
                      ))}
                      {totalMobile > 0 && (
                        <span className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums lg:hidden ml-auto pr-1">
                          {totalMobile} {totalMobile === 1 ? 'item' : 'items'}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onAddEvent({ date: day.iso })}
                      aria-label={`Add event on ${day.weekday} ${day.dayNum}`}
                      className="p-1 text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 rounded-md shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className={`${isWeekDayOpenMobile ? 'block' : 'hidden lg:block'} p-2.5 space-y-2 flex-1`}>
                    {dayUkOccasions.map((ukOcc) => (
                      <div
                        key={ukOcc.id}
                        className="px-2.5 py-1.5 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#ECE6D6] dark:border-[#223250] flex items-center gap-2 min-w-0"
                      >
                        <OccasionIcon icon={ukOcc.icon} className="w-4 h-4 shrink-0" />
                        <span className="text-xs font-medium text-stone-800 dark:text-stone-200 truncate">
                          {ukOcc.name}
                        </span>
                      </div>
                    ))}
                    {totalMobile === 0 && dayUkOccasions.length === 0 ? (
                      <p className="text-[11px] text-stone-400 dark:text-stone-600 py-2 text-center lg:text-left">
                        Clear
                      </p>
                    ) : (
                      <>
                        {totalDesktop === 0 && dayUkOccasions.length === 0 && (
                          <p className="hidden lg:block text-[11px] text-stone-400 dark:text-stone-600 py-2">
                            Holiday bar above
                          </p>
                        )}
                        {day.occs.map((occ) => {
                          const ev = occ.event;
                          const isBirthday = isBirthdayCategory(ev.category);
                          const isHealth = ev.category === 'health';
                          const binKind = getBinCollectionKind(ev);
                          const workMeta = getWorkShiftAppearance(ev);
                          const isDayOff = workMeta.isDayOff;
                          const isStarred = isWorkRotaStarred(ev);
                          const inDesktopBar = coveredDesktop?.has(occ.occurrenceKey);
                          const hasResolvedMembers = ev.memberIds.some((id) => profileMap.has(id));
                          const displayTitle =
                            workMeta.isWork && isWorkRotaEvent(ev)
                              ? formatWorkRotaDisplayTitle(ev, workMeta.personName, {
                                  includePerson: !hasResolvedMembers,
                                })
                              : getEventTitle(ev);
                          return (
                            <button
                              key={occ.occurrenceKey}
                              id={`calendar-event-${ev.id}`}
                              type="button"
                              onClick={() => onEditEvent(ev)}
                              className={`${inDesktopBar ? 'lg:hidden' : ''} w-full text-left p-2 rounded-xl transition-all duration-300 space-y-0.5 ${
                                highlightedEventId === ev.id
                                  ? 'bg-amber-100/90 dark:bg-amber-950/60 ring-2 ring-inset ring-amber-500 shadow-md'
                                  : isDayOff
                                    ? 'bg-[#FAF8F2] dark:bg-[#101827] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] border border-[#ECE6D6]/70 dark:border-[#223250]/70'
                                    : 'bg-[#FDFBF5] dark:bg-[#111A2B] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] border border-[#ECE6D6] dark:border-[#223250]'
                              }`}
                            >
                              <div className="flex items-center gap-1.5">
                                {isBirthday ? (
                                  <Cake
                                    className="w-3.5 h-3.5 shrink-0 text-fuchsia-700 dark:text-fuchsia-400"
                                    aria-hidden="true"
                                  />
                                ) : isHealth ? (
                                  <Hospital
                                    className="w-3.5 h-3.5 shrink-0 text-rose-700 dark:text-rose-400"
                                    aria-hidden="true"
                                  />
                                ) : binKind ? (
                                  <Trash2
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      binKind === 'all_bins'
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-emerald-700 dark:text-emerald-400'
                                    }`}
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <span
                                    style={workMeta.dotStyle}
                                    className={`w-2 h-2 rounded-full shrink-0 ${workMeta.dotClass}`}
                                  />
                                )}
                                <span className="text-[11px] tabular-nums text-stone-500 dark:text-stone-400 truncate flex-1">
                                  {isDayOff
                                    ? 'Day off'
                                    : ev.allDay || !ev.startTime
                                      ? 'All day'
                                      : ev.endTime
                                        ? `${ev.startTime}–${ev.endTime}`
                                        : ev.startTime}
                                </span>
                                {isStarred && (
                                  <Star
                                    className="w-3 h-3 shrink-0 text-amber-500 fill-amber-400"
                                    aria-label="Updated shift"
                                  />
                                )}
                                <MemberAvatarStack
                                  memberIds={ev.memberIds}
                                  profileMap={profileMap}
                                  size="xs"
                                  max={2}
                                  ringClassName="ring-2 ring-[#FDFBF5] dark:ring-[#111A2B]"
                                />
                              </div>
                              {workMeta.isWork ? (
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    style={workMeta.badgeStyle}
                                    className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold leading-none shrink-0 tabular-nums ${workMeta.badgeClass}`}
                                  >
                                    {workMeta.shiftCode}
                                  </span>
                                  <span
                                    className={`text-xs truncate ${
                                      isDayOff
                                        ? 'font-medium text-stone-500 dark:text-stone-400'
                                        : 'font-semibold text-stone-900 dark:text-stone-100'
                                    }`}
                                  >
                                    {displayTitle}
                                  </span>
                                </div>
                              ) : (
                                <p className="text-xs line-clamp-2 font-semibold text-stone-900 dark:text-stone-100">
                                  {displayTitle}
                                  {occ.turningAge !== null ? ` · Turns ${occ.turningAge}` : ''}
                                </p>
                              )}
                              {ev.location && (
                                <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                                  {ev.location}
                                </p>
                              )}
                            </button>
                          );
                        })}
                        {otherWeekRems.map((rem) => {
                          const assignedNames = getAssignedNames(rem.memberIds);
                          return (
                            <div
                              key={rem.id}
                              className="p-2 rounded-xl bg-[#FFFDF8] dark:bg-[#111A2B] border border-dashed border-[#DAD1BA] dark:border-[#33486E] flex items-start gap-1.5"
                            >
                              <button
                                type="button"
                                onClick={() => void toggleReminderComplete(rem)}
                                aria-label={`Complete "${rem.title}"${assignedNames ? ` (${assignedNames})` : ''}`}
                                className="mt-0.5 text-stone-400 hover:text-brand-700 shrink-0"
                              >
                                <Square className="w-3.5 h-3.5" />
                              </button>
                              <div className="min-w-0 flex-1 flex items-center justify-between gap-1.5">
                                <span className="text-xs text-stone-700 dark:text-stone-300 line-clamp-2 flex items-start gap-1 min-w-0">
                                  {rem.topic === 'pet' && (
                                    <PawPrint
                                      className="w-3 h-3 mt-0.5 shrink-0 text-amber-700 dark:text-amber-400"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className="truncate">{rem.title}</span>
                                </span>
                                <MemberAvatarStack
                                  memberIds={rem.memberIds}
                                  profileMap={profileMap}
                                  size="xs"
                                  max={2}
                                  ringClassName="ring-2 ring-[#FFFDF8] dark:ring-[#111A2B]"
                                />
                              </div>
                            </div>
                          );
                        })}
                        {dayPeGroup && (
                          <div className="w-full p-2 rounded-xl bg-sky-50/75 dark:bg-sky-950/25 border border-sky-200/80 dark:border-sky-900/50 flex items-center gap-1.5">
                            {dayPeGroup.peReminders.length > 0 && (
                              <button
                                type="button"
                                onClick={() => void handleCompletePeGroup(dayPeGroup.peReminders)}
                                aria-label={`Complete "${dayPeGroup.label}"`}
                                className="text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0"
                              >
                                <Square className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={dayPeGroup.hasTimetablePe ? openSchoolTimetables : undefined}
                              className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
                            >
                              <Shirt
                                className="w-3.5 h-3.5 shrink-0 text-sky-700 dark:text-sky-400"
                                aria-hidden="true"
                              />
                              <span
                                className="text-xs font-semibold text-sky-900 dark:text-sky-200 truncate"
                                title={dayPeGroup.label}
                              >
                                {dayPeGroup.childIds.length > 0 ? 'PE kit' : dayPeGroup.label}
                              </span>
                              <MemberAvatarStack
                                memberIds={dayPeGroup.childIds}
                                profileMap={profileMap}
                                size="xs"
                                max={2}
                                ringClassName="ring-2 ring-sky-50/75 dark:ring-[#152036]"
                              />
                            </button>
                          </div>
                        )}
                        {dayIngredients.map((ing) => {
                          const key = `week_${day.iso}_${ing.timetableId}_${ing.lessonId}`;
                          const isExpanded = Boolean(expandedIngredients[key]);
                          return (
                            <div
                              key={key}
                              className="p-2 rounded-xl bg-emerald-50/75 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/50 space-y-1"
                            >
                              <button
                                type="button"
                                onClick={() => toggleIngredientsExpanded(key)}
                                aria-expanded={isExpanded}
                                className="w-full text-left flex items-center gap-1.5 min-w-0"
                              >
                                <ChefHat
                                  className="w-3.5 h-3.5 shrink-0 text-emerald-700 dark:text-emerald-400"
                                  aria-hidden="true"
                                />
                                <span
                                  className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 truncate flex-1"
                                  title={`Ingredients · ${ing.childName}`}
                                >
                                  {profileMap.has(ing.childId)
                                    ? 'Ingredients'
                                    : `Ingredients · ${ing.childName}`}
                                </span>
                                <MemberAvatar
                                  profile={profileMap.get(ing.childId)}
                                  name={ing.childName}
                                  size="xs"
                                  ariaHidden={false}
                                  title={ing.childName}
                                />
                                {isExpanded ? (
                                  <ChevronUp className="w-3 h-3 text-emerald-700/70 dark:text-emerald-300/70 shrink-0" />
                                ) : (
                                  <ChevronDown className="w-3 h-3 text-emerald-700/70 dark:text-emerald-300/70 shrink-0" />
                                )}
                              </button>
                              {isExpanded && (
                                <div className="pl-5 text-[11px] text-stone-700 dark:text-stone-300">
                                  <ul className="list-disc pl-3.5 space-y-0.5">
                                    {ing.items.map((item, idx) => (
                                      <li key={idx}>{item}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      )}

      {/* AGENDA VIEW */}
      {displayMode === 'agenda' && (
        <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#ECE6D6] dark:border-[#223250] flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-lg text-xs">
              {(
                [
                  { id: '14d', label: '14 days' },
                  { id: '30d', label: '30 days' },
                  { id: 'upcoming', label: 'All upcoming' },
                  { id: 'past', label: 'Past' },
                ] as const
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setAgendaRange(r.id)}
                  className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                    agendaRange === r.id
                      ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                      : 'text-stone-600 dark:text-stone-400'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
              {agendaGroups.reduce((sum, g) => {
                const grouped = groupPeKitForDay(g.rems, g.extras.peKit, profileMap);
                return (
                  sum +
                  g.occs.length +
                  grouped.otherReminders.length +
                  (grouped.peGroup ? 1 : 0) +
                  g.extras.ingredients.length
                );
              }, 0)}{' '}
              items
            </span>
          </div>

          {agendaGroups.length === 0 ? (
            <div className="px-5 py-14 text-center text-sm text-stone-500 dark:text-stone-400">
              No items found in this range.
            </div>
          ) : (
            <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
              {agendaGroups.map((group) => {
                const defaultOpen = group.iso === todayISO;
                const isOpen = expandedAgendaDays[group.iso] ?? defaultOpen;
                const agendaPeCount = groupPeKitForDay(
                  group.rems,
                  group.extras.peKit,
                  profileMap,
                  { dateISO: group.iso, events, publicBankHolidays }
                );
                const dayCount =
                  group.occs.length +
                  agendaPeCount.otherReminders.length +
                  (agendaPeCount.peGroup ? 1 : 0) +
                  group.extras.ingredients.length;
                return (
                <div key={group.iso} className="px-4 sm:px-5 py-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleAgendaDay(group.iso, defaultOpen)}
                      aria-expanded={isOpen}
                      className="flex items-center gap-1.5 text-left group min-w-0"
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-stone-400 group-hover:text-stone-700 dark:group-hover:text-stone-200 transition-transform duration-150 shrink-0 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                      <h2 className={`text-xs font-semibold truncate ${
                        group.iso === todayISO
                          ? 'text-brand-700 dark:text-gold-400'
                          : 'text-stone-700 dark:text-stone-200'
                      }`}>
                        {group.heading}
                      </h2>
                      <span className="text-[11px] text-stone-400 dark:text-stone-500 tabular-nums shrink-0">
                        · {dayCount} {dayCount === 1 ? 'item' : 'items'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onAddEvent({ date: group.iso })}
                      className="text-[11px] text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0"
                    >
                      + Add
                    </button>
                  </div>
                  {isOpen && (
                  <div className="space-y-1.5">
                    {group.occs.map((occ) => {
                      const ev = occ.event;
                      const isBirthday = isBirthdayCategory(ev.category);
                      const isHealth = ev.category === 'health';
                      const binKind = getBinCollectionKind(ev);
                      const workMeta = getWorkShiftAppearance(ev);
                      const isDayOff = workMeta.isDayOff;
                      const isStarred = isWorkRotaStarred(ev);
                      const isMultiDay = occ.startDate < occ.endDate;
                      const hasResolvedMembers = ev.memberIds.some((id) => profileMap.has(id));
                      const displayTitle =
                        workMeta.isWork && isWorkRotaEvent(ev)
                          ? formatWorkRotaDisplayTitle(ev, workMeta.personName, {
                              includePerson: !hasResolvedMembers,
                            })
                          : getEventTitle(ev);
                      return (
                        <div
                          key={`${group.iso}_${occ.occurrenceKey}`}
                          id={`calendar-event-${ev.id}`}
                          className={`flex items-center justify-between gap-3 py-1 px-2 rounded-xl transition-all duration-300 ${
                            highlightedEventId === ev.id
                              ? 'bg-amber-100/90 dark:bg-amber-950/60 ring-2 ring-inset ring-amber-500 shadow-md'
                              : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onEditEvent(ev)}
                            className="flex items-center gap-3 text-left min-w-0 flex-1 group"
                          >
                            {hasResolvedMembers ? (
                              <MemberAvatarStack
                                memberIds={ev.memberIds}
                                profileMap={profileMap}
                                size="md"
                                max={2}
                              />
                            ) : isBirthday ? (
                              <span
                                aria-hidden="true"
                                className="w-8 h-8 rounded-full bg-fuchsia-100 dark:bg-fuchsia-950/60 text-fuchsia-700 dark:text-fuchsia-300 flex items-center justify-center shrink-0"
                              >
                                <Cake className="w-4 h-4" />
                              </span>
                            ) : isHealth ? (
                              <span
                                aria-hidden="true"
                                className="w-8 h-8 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0"
                              >
                                <Hospital className="w-4 h-4" />
                              </span>
                            ) : binKind ? (
                              <span
                                aria-hidden="true"
                                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                                  binKind === 'all_bins'
                                    ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                                    : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </span>
                            ) : (
                              <span
                                aria-hidden="true"
                                className="w-8 h-8 rounded-full bg-[#F4EFE0] dark:bg-[#1E2C47] flex items-center justify-center shrink-0"
                              >
                                <span
                                  style={workMeta.dotStyle}
                                  className={`w-2.5 h-2.5 rounded-full ${workMeta.dotClass}`}
                                />
                              </span>
                            )}
                            <span className="text-xs tabular-nums text-stone-500 dark:text-stone-400 w-14 shrink-0">
                              {isDayOff ? 'Day off' : ev.allDay || !ev.startTime ? 'All day' : ev.startTime}
                            </span>
                            <span
                              className={`text-sm truncate transition-colors flex items-center gap-1.5 min-w-0 ${
                                isDayOff
                                  ? 'font-normal text-stone-500 dark:text-stone-400 group-hover:text-stone-800 dark:group-hover:text-stone-200'
                                  : 'font-semibold text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400'
                              }`}
                            >
                              {workMeta.isWork && (
                                <span
                                  style={workMeta.badgeStyle}
                                  className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold leading-none shrink-0 tabular-nums ${workMeta.badgeClass}`}
                                >
                                  {workMeta.shiftCode}
                                </span>
                              )}
                              <span className="truncate">
                                {displayTitle}
                                {occ.turningAge !== null ? ` · Turns ${occ.turningAge}` : ''}
                              </span>
                              {isStarred && (
                                <Star
                                  className="w-3 h-3 shrink-0 text-amber-500 fill-amber-400"
                                  aria-label="Updated shift"
                                />
                              )}
                            </span>
                            {(isMultiDay || ev.location) && (
                              <span className="hidden md:inline text-xs text-stone-400 dark:text-stone-500 truncate tabular-nums">
                                {isMultiDay ? `· ${formatDateRange(occ.startDate, occ.endDate)}` : ''}
                                {ev.location ? ` · ${ev.location}` : ''}
                              </span>
                            )}
                          </button>
                          <div className="flex items-center gap-2 shrink-0">
                            {ev.letterId && (
                              <button
                                type="button"
                                onClick={() => onViewLetterId(ev.letterId)}
                                className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline shrink-0"
                              >
                                Letter
                              </button>
                            )}
                            {hasResolvedMembers && (
                              <span
                                aria-hidden="true"
                                style={workMeta.dotStyle}
                                className={`w-2 h-2 rounded-full shrink-0 ${workMeta.dotClass}`}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {(() => {
                      const agendaPe = groupPeKitForDay(
                        group.rems,
                        group.extras.peKit,
                        profileMap,
                        { dateISO: group.iso, events, publicBankHolidays }
                      );
                      return (
                        <>
                          {agendaPe.otherReminders.map((rem) => {
                            const assignedNames = getAssignedNames(rem.memberIds);
                            const hasMembers = rem.memberIds.some((id) => profileMap.has(id));
                            return (
                              <div key={rem.id} className="flex items-center justify-between gap-2.5 py-1">
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  {hasMembers ? (
                                    <MemberAvatarStack
                                      memberIds={rem.memberIds}
                                      profileMap={profileMap}
                                      size="md"
                                      max={2}
                                    />
                                  ) : (
                                    <span
                                      aria-hidden="true"
                                      className="w-8 h-8 rounded-full bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0"
                                    >
                                      <PawPrint className="w-4 h-4" />
                                    </span>
                                  )}
                                  <span className="text-xs text-gold-700 dark:text-gold-400 w-14 shrink-0">
                                    {rem.topic === 'pet' ? 'Pet due' : 'Due'}
                                  </span>
                                  <span className="text-sm text-stone-800 dark:text-stone-200 truncate">
                                    {rem.title}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void toggleReminderComplete(rem)}
                                  aria-label={`Complete "${rem.title}"${assignedNames ? ` (${assignedNames})` : ''}`}
                                  className="text-stone-400 hover:text-brand-700 shrink-0"
                                >
                                  <Square className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                          {agendaPe.peGroup && (
                            <div className="flex items-center justify-between gap-3 py-1">
                              <button
                                type="button"
                                onClick={
                                  agendaPe.peGroup.hasTimetablePe
                                    ? openSchoolTimetables
                                    : undefined
                                }
                                className="flex items-center gap-3 text-left min-w-0 flex-1 group"
                              >
                                {agendaPe.peGroup.childIds.some((id) => profileMap.has(id)) ? (
                                  <MemberAvatarStack
                                    memberIds={agendaPe.peGroup.childIds}
                                    profileMap={profileMap}
                                    size="md"
                                    max={2}
                                  />
                                ) : (
                                  <span
                                    aria-hidden="true"
                                    className="w-8 h-8 rounded-full bg-sky-100 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0"
                                  >
                                    <Shirt className="w-4 h-4" />
                                  </span>
                                )}
                                <span className="text-xs text-sky-700 dark:text-sky-400 w-14 shrink-0">
                                  School
                                </span>
                                <span
                                  className="text-sm font-medium text-sky-900 dark:text-sky-200 truncate group-hover:underline"
                                  title={agendaPe.peGroup.label}
                                >
                                  {agendaPe.peGroup.childIds.length > 0 ? 'PE kit' : agendaPe.peGroup.label}
                                </span>
                              </button>
                              {agendaPe.peGroup.peReminders.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCompletePeGroup(agendaPe.peGroup!.peReminders)
                                  }
                                  aria-label={`Complete "${agendaPe.peGroup.label}"`}
                                  className="text-stone-400 hover:text-brand-700 shrink-0"
                                >
                                  <Square className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      );
                    })()}
                    {group.extras.ingredients.map((ing) => {
                      const key = `agenda_${group.iso}_${ing.timetableId}_${ing.lessonId}`;
                      const isExpanded = Boolean(expandedIngredients[key]);
                      const childProf = profileMap.get(ing.childId);
                      return (
                        <div key={key} className="py-1 space-y-1">
                          <div className="flex items-center justify-between gap-3">
                            <button
                              type="button"
                              onClick={() => toggleIngredientsExpanded(key)}
                              aria-expanded={isExpanded}
                              className="flex items-center gap-3 text-left min-w-0 flex-1 group"
                            >
                              {childProf ? (
                                <MemberAvatar profile={childProf} size="md" ariaHidden />
                              ) : (
                                <span
                                  aria-hidden="true"
                                  className="w-8 h-8 rounded-full bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0"
                                >
                                  <ChefHat className="w-4 h-4" />
                                </span>
                              )}
                              <span className="text-xs text-emerald-700 dark:text-emerald-400 w-14 shrink-0">
                                {ing.startTime || 'Lesson'}
                              </span>
                              <span
                                className="text-sm font-medium text-emerald-900 dark:text-emerald-200 truncate"
                                title={`Ingredients · ${ing.childName}`}
                              >
                                {profileMap.has(ing.childId)
                                  ? 'Ingredients'
                                  : `Ingredients · ${ing.childName}`}
                              </span>
                              <span className="hidden md:inline text-xs text-stone-400 dark:text-stone-500 truncate">
                                · {ing.subject}
                              </span>
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={openSchoolTimetables}
                              className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline shrink-0"
                            >
                              Timetable
                            </button>
                          </div>
                          {isExpanded && (
                            <div className="pl-[82px] text-xs text-stone-700 dark:text-stone-300">
                              {ing.items.length > 0 ? (
                                <ul className="list-disc pl-4 space-y-0.5">
                                  {ing.items.map((item, idx) => (
                                    <li key={idx}>{item}</li>
                                  ))}
                                </ul>
                              ) : (
                                <span className="text-stone-500 dark:text-stone-400">
                                  No ingredients listed yet.
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
