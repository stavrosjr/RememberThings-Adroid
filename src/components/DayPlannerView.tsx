import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Cake,
  Calendar,
  CheckSquare,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileText,
  Hospital,
  Plus,
  Shirt,
  Square,
  Star,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import {
  BIN_REMINDER_ID,
  formatBinCollectionTitle,
  getBinCollectionKind,
  isBinCollectionEvent,
} from '../utils/binCollectionUtils';
import { useFamily } from '../context/FamilyContext';
import {
  CATEGORY_MAP,
  formatBirthdayDisplayTitle,
  getContrastTextColor,
  getOtherSubtypeDisplay,
  isBirthdayCategory,
  resolveMemberColorHex,
} from '../data/categories';
import { useLiveTodayISO } from '../hooks/useLiveToday';
import { MemberAvatar } from './MemberAvatar';
import { OccasionIcon } from './OccasionIcon';
import type {
  AppView,
  EventCategory,
  ExpandedEventOccurrence,
  FamilyEvent,
  FamilyProfile,
  ReminderNote,
  ReminderTopic,
} from '../types';
import {
  addDaysISO,
  diffDaysISO,
  expandEventsInRange,
  formatCountdown,
  formatDayHeading,
  formatShortDate,
  getMondayStartMonthGrid,
  getMonthLabel,
  getNextBirthdayOccurrence,
  isWeekendISO,
  parseISODate,
} from '../utils/dateUtils';
import {
  deriveTimetableDayExtrasMap,
  findSchoolDayOffReason,
  groupPeKitForDay,
  isPeKitReminder,
  type TimetableDayExtras,
} from '../utils/schoolCalendarUtils';
import {
  detectPracticalKitCue,
  formatLessonTimeRange,
  formatRoomLabel,
  formatWeekLabel,
  getWeekdayNumber,
  resolveActiveTimetableWeek,
  sortTimetableLessons,
} from '../utils/timetableUtils';
import {
  getUKOccasionsForDate,
  getUpcomingUKOccasions,
  isUKOccasionEvent,
} from '../utils/ukOccasions';
import {
  formatWorkRotaDisplayTitle,
  isWorkRotaDayOff,
  isWorkRotaEvent,
  isWorkRotaStarred,
} from '../utils/workRotaUtils';

interface DayPlannerViewProps {
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
  onAddReminder?: (opts?: { date?: string; topic?: ReminderTopic }) => void;
  onEditEvent: (event: FamilyEvent) => void;
  onScanLetter: () => void;
  onViewLetterId: (letterId: string) => void;
  onNavigate: (
    view: AppView,
    focus?: {
      dateISO?: string;
      memberId?: string;
      childId?: string;
      lessonId?: string;
      eventId?: string;
    }
  ) => void;
  focusRequest?: { dateISO: string; nonce: number } | null;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function formatFullDateHeader(iso: string): string {
  return parseISODate(iso).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
}

function formatDaySectionHeading(iso: string, todayISO: string): string {
  const delta = diffDaysISO(todayISO, iso);
  if (delta === 0) return 'Today';
  if (delta === 1) return 'Tomorrow';
  if (delta === -1) return 'Yesterday';
  return parseISODate(iso).toLocaleDateString('en-GB', {
    weekday: 'short',
  });
}

function formatSchoolBreakLabel(occ: ExpandedEventOccurrence): string {
  const rawTitle = occ.event.title.trim();
  const isConcise = rawTitle.length > 0 && rawTitle.length <= 24;
  if (occ.event.category === 'inset') {
    if (isConcise && /inset|training|teacher/i.test(rawTitle)) return rawTitle;
    return 'Inset day';
  }
  if (occ.event.category === 'bank_holiday') {
    return isConcise ? rawTitle : 'Bank holiday';
  }
  return isConcise ? rawTitle : 'School holiday';
}

function MemberInitialBadge({
  profile,
  className = '',
}: {
  profile?: FamilyProfile | null;
  className?: string;
}) {
  if (!profile) return null;
  const bgHex = resolveMemberColorHex(profile.color);
  const fgHex = getContrastTextColor(bgHex);
  const initials = (profile.initials || profile.name.slice(0, 2)).trim().toUpperCase();
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: bgHex, color: fgHex }}
      className={`w-9 h-9 rounded-full font-bold text-xs flex items-center justify-center shrink-0 select-none shadow-xs ${className}`}
      title={profile.name}
    >
      {initials}
    </span>
  );
}

export function DayPlannerView({
  onAddEvent,
  onEditEvent,
  onViewLetterId,
  onNavigate,
  focusRequest,
}: DayPlannerViewProps) {
  const {
    household,
    events,
    profiles,
    reminders,
    timetables,
    publicBankHolidays,
    toggleEventChecklistItem,
    toggleReminderComplete,
  } = useFamily();

  // Selected member filter defaults strictly to Everyone ('all')
  const selectedMember = 'all';

  const todayISO = useLiveTodayISO();
  const [selectedDay, setSelectedDay] = useState(todayISO);
  const prevTodayRef = useRef(todayISO);
  const [calendarExpanded, setCalendarExpanded] = useState(false);
  const [next7DaysOpen, setNext7DaysOpen] = useState(true);

  const [lessonsOpen, setLessonsOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('rt_myday_lessons_open') === '1';
    } catch {
      return false;
    }
  });

  const toggleLessonsOpen = () => {
    setLessonsOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('rt_myday_lessons_open', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const initialDate = parseISODate(todayISO);
  const [miniYear, setMiniYear] = useState(initialDate.getFullYear());
  const [miniMonth, setMiniMonth] = useState(initialDate.getMonth());

  useEffect(() => {
    const prevToday = prevTodayRef.current;
    if (prevToday !== todayISO) {
      prevTodayRef.current = todayISO;
      if (selectedDay === prevToday) {
        setSelectedDay(todayISO);
        const d = parseISODate(todayISO);
        setMiniYear(d.getFullYear());
        setMiniMonth(d.getMonth());
      }
    }
  }, [todayISO, selectedDay]);

  useEffect(() => {
    if (!focusRequest?.dateISO) return;
    setSelectedDay(focusRequest.dateISO);
    const d = parseISODate(focusRequest.dateISO);
    setMiniYear(d.getFullYear());
    setMiniMonth(d.getMonth());
  }, [focusRequest]);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const allChildIds = useMemo(
    () => profiles.filter((p) => p.role === 'child').map((p) => p.id),
    [profiles]
  );

  // Default to Everyone: no member filter exclusions (exclude synced UK occasions rendered in dedicated section)
  const filteredEvents = useMemo(
    () => events.filter((ev) => !isUKOccasionEvent(ev)),
    [events]
  );
  const filteredReminders = reminders;

  const filterOccForDay = (occ: ExpandedEventOccurrence, dayISO: string) =>
    !(
      occ.event.category === 'school_holiday' &&
      occ.startDate !== occ.endDate &&
      isWeekendISO(dayISO)
    );

  const openRemindersByDate = useMemo(() => {
    const map = new Map<string, ReminderNote[]>();
    for (const r of filteredReminders) {
      if (r.completed || !r.dueDate) continue;
      const list = map.get(r.dueDate);
      if (list) list.push(r);
      else map.set(r.dueDate, [r]);
    }
    return map;
  }, [filteredReminders]);

  const weekOccurrences = useMemo(() => {
    const endISO = addDaysISO(todayISO, 7);
    return expandEventsInRange(filteredEvents, todayISO, endISO);
  }, [filteredEvents, todayISO]);

  // Selected day schedule + reminders due that day
  const selectedDayOccurrences = useMemo(() => {
    return expandEventsInRange(filteredEvents, selectedDay, selectedDay)
      .filter((occ) => filterOccForDay(occ, selectedDay))
      .sort((a, b) => {
        const aOff = isWorkRotaDayOff(a.event);
        const bOff = isWorkRotaDayOff(b.event);
        if (aOff !== bOff) return aOff ? 1 : -1;
        if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
        return (a.event.startTime || '').localeCompare(b.event.startTime || '');
      });
  }, [filteredEvents, selectedDay]);

  const selectedDayReminders = useMemo(() => {
    const hasBinEvt = selectedDayOccurrences.some((o) => isBinCollectionEvent(o.event));
    const rems = openRemindersByDate.get(selectedDay) ?? [];
    return hasBinEvt ? rems.filter((r) => r.id !== BIN_REMINDER_ID) : rems;
  }, [openRemindersByDate, selectedDay, selectedDayOccurrences]);

  const dayChildcareCount = useMemo(
    () => selectedDayOccurrences.filter((o) => o.event.childcareNeeded).length,
    [selectedDayOccurrences]
  );

  // Expandable mini-calendar grid
  const miniCells = useMemo(
    () => (calendarExpanded ? getMondayStartMonthGrid(miniYear, miniMonth) : []),
    [calendarExpanded, miniYear, miniMonth]
  );

  const miniBinByDate = useMemo(() => {
    const map = new Map<string, 'all_bins' | 'recycling'>();
    if (!calendarExpanded || miniCells.length === 0) return map;
    const first = miniCells[0].iso;
    const last = miniCells[miniCells.length - 1].iso;
    const miniOccs = expandEventsInRange(filteredEvents, first, last);
    for (const o of miniOccs) {
      const kind = getBinCollectionKind(o.event);
      if (!kind) continue;
      const prev = map.get(o.startDate);
      if (prev !== 'all_bins') {
        map.set(o.startDate, kind);
      }
    }
    return map;
  }, [calendarExpanded, miniCells, filteredEvents]);

  // Derived combined PE kit & active ingredients across next 7 days and selected day
  const timetableExtrasByDay = useMemo(() => {
    const dateSet = new Set<string>([selectedDay]);
    for (let i = 0; i <= 7; i++) dateSet.add(addDaysISO(todayISO, i));
    for (const c of miniCells) dateSet.add(c.iso);
    return deriveTimetableDayExtrasMap(Array.from(dateSet), {
      timetables,
      profiles,
      events,
      publicBankHolidays,
      selectedMemberIds: [],
      todayISO,
    });
  }, [
    selectedDay,
    todayISO,
    miniCells,
    timetables,
    profiles,
    events,
    publicBankHolidays,
  ]);

  const selectedDayExtras = useMemo(
    (): TimetableDayExtras =>
      timetableExtrasByDay.get(selectedDay) || { peKit: null, ingredients: [] },
    [timetableExtrasByDay, selectedDay]
  );

  const selectedDayGrouped = useMemo(
    () =>
      groupPeKitForDay(selectedDayReminders, selectedDayExtras.peKit, profileMap, {
        dateISO: selectedDay,
        events,
        publicBankHolidays,
        allChildIds,
      }),
    [selectedDayReminders, selectedDayExtras.peKit, profileMap, selectedDay, events, publicBankHolidays, allChildIds]
  );

  const householdRegion = household?.bankHolidayRegion ?? 'england-and-wales';

  const selectedDayUkOccasions = useMemo(
    () => getUKOccasionsForDate(selectedDay, householdRegion),
    [selectedDay, householdRegion]
  );

  const upcomingUkOccasions = useMemo(
    () => getUpcomingUKOccasions(todayISO, householdRegion, 14),
    [todayISO, householdRegion]
  );

  const selectedDayItemCount =
    selectedDayUkOccasions.length +
    selectedDayOccurrences.length +
    selectedDayGrouped.otherReminders.length +
    (selectedDayGrouped.peGroup ? 1 : 0) +
    selectedDayExtras.ingredients.length;

  const handleCompletePeGroup = async (peReminders: ReminderNote[]) => {
    for (const rem of peReminders) {
      await toggleReminderComplete(rem);
    }
  };

  const openSchoolTimetables = (opts?: {
    childId?: string;
    lessonId?: string;
    dateISO?: string;
  }) => {
    try {
      sessionStorage.setItem('rt_school_subtab', 'timetable');
    } catch {
      // ignore storage errors
    }
    onNavigate('school', {
      dateISO: opts?.dateISO || selectedDay,
      childId: opts?.childId,
      lessonId: opts?.lessonId,
    });
  };

  // Quick 7-day calendar tap strip
  const sevenDayStrip = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const iso = addDaysISO(todayISO, i);
      const d = parseISODate(iso);
      const dayEvts = weekOccurrences.filter(
        (o) =>
          o.startDate <= iso &&
          o.endDate >= iso &&
          filterOccForDay(o, iso) &&
          !isWorkRotaDayOff(o.event)
      );
      let binKind: 'all_bins' | 'recycling' | null = null;
      for (const o of dayEvts) {
        const k = getBinCollectionKind(o.event);
        if (k === 'all_bins') {
          binKind = 'all_bins';
          break;
        }
        if (k === 'recycling') {
          binKind = 'recycling';
        }
      }
      const evtCount = dayEvts.length;
      const dayOpenRems = (openRemindersByDate.get(iso) ?? []).filter(
        (r) => !(binKind && r.id === BIN_REMINDER_ID)
      );
      const hasPeRem = dayOpenRems.some((r) => isPeKitReminder(r));
      const remCount = dayOpenRems.filter((r) => !isPeKitReminder(r)).length;
      const extras = timetableExtrasByDay.get(iso);
      const hasPeRow = Boolean(extras?.peKit || hasPeRem);
      const extraCount = (hasPeRow ? 1 : 0) + (extras?.ingredients.length ?? 0);
      return {
        iso,
        weekday: i === 0 ? 'Today' : d.toLocaleDateString('en-GB', { weekday: 'short' }),
        dayNum: d.getDate(),
        totalCount: evtCount + remCount + extraCount,
        binKind,
      };
    });
  }, [weekOccurrences, openRemindersByDate, todayISO, timetableExtrasByDay]);

  const todayCount = sevenDayStrip[0]?.totalCount ?? 0;
  const weekRemainingCount = useMemo(
    () => sevenDayStrip.slice(1).reduce((acc, d) => acc + d.totalCount, 0),
    [sevenDayStrip]
  );

  // Next 7 Days Grouped List (2-column layout: day/date on left, items on right)
  const next7DaysGroups = useMemo(() => {
    const groups: Array<{
      iso: string;
      weekday: string;
      dayMonth: string;
      events: ExpandedEventOccurrence[];
      reminders: ReminderNote[];
      peGroup: ReturnType<typeof groupPeKitForDay>['peGroup'];
      ingredients: TimetableDayExtras['ingredients'];
      totalItems: number;
    }> = [];

    for (let i = 1; i <= 7; i++) {
      const iso = addDaysISO(todayISO, i);
      const d = parseISODate(iso);
      const dayEvts = weekOccurrences
        .filter(
          (o) =>
            o.startDate <= iso &&
            o.endDate >= iso &&
            o.event.category !== 'school_holiday' &&
            filterOccForDay(o, iso)
        )
        .sort((a, b) => {
          const aOff = isWorkRotaDayOff(a.event);
          const bOff = isWorkRotaDayOff(b.event);
          if (aOff !== bOff) return aOff ? 1 : -1;
          if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
          return (a.event.startTime || '').localeCompare(b.event.startTime || '');
        });
      const hasBinEvt = dayEvts.some((o) => isBinCollectionEvent(o.event));
      const dayRems = (openRemindersByDate.get(iso) ?? []).filter(
        (r) => !(hasBinEvt && r.id === BIN_REMINDER_ID)
      );
      const dayExtras: TimetableDayExtras =
        timetableExtrasByDay.get(iso) || { peKit: null, ingredients: [] };
      const dayPe = groupPeKitForDay(dayRems, dayExtras.peKit, profileMap, {
        dateISO: iso,
        events,
        publicBankHolidays,
        allChildIds,
      });

      const peCount = dayPe.peGroup ? 1 : 0;
      const ingCount = dayExtras.ingredients.length;
      const remCount = dayPe.otherReminders.length;
      const evtCount = dayEvts.length;
      const totalItems = evtCount + remCount + peCount + ingCount;

      if (totalItems > 0) {
        groups.push({
          iso,
          weekday: d.toLocaleDateString('en-GB', { weekday: 'short' }),
          dayMonth: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
          events: dayEvts,
          reminders: dayPe.otherReminders,
          peGroup: dayPe.peGroup,
          ingredients: dayExtras.ingredients,
          totalItems,
        });
      }
    }
    return groups;
  }, [
    weekOccurrences,
    openRemindersByDate,
    todayISO,
    timetableExtrasByDay,
    profileMap,
    events,
    publicBankHolidays,
    allChildIds,
  ]);

  const next7DaysTotalItems = useMemo(
    () => next7DaysGroups.reduce((acc, g) => acc + g.totalItems, 0),
    [next7DaysGroups]
  );

  const next7DaysRangeLabel = useMemo(() => {
    const startD = parseISODate(addDaysISO(todayISO, 1));
    const endD = parseISODate(addDaysISO(todayISO, 7));
    const startDay = startD.getDate();
    const endFormatted = endD.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    return `${startDay}–${endFormatted}`;
  }, [todayISO]);

  // Lessons for selected day
  const selectedDayTimetableGroups = useMemo(() => {
    const weekday = getWeekdayNumber(selectedDay);
    if (!weekday || timetables.length === 0) return [];

    return timetables
      .filter((tt) => Boolean(tt.showOnMyDay))
      .map((tt) => {
        const profile = profileMap.get(tt.childId) ?? null;
        const childName = profile?.name ?? (tt.label || 'Child');
        const dayOff = findSchoolDayOffReason(
          selectedDay,
          [tt.childId],
          events,
          publicBankHolidays,
          allChildIds
        );
        const weekCode = resolveActiveTimetableWeek(tt, selectedDay, events);
        const dayLessons = sortTimetableLessons(
          tt.lessons.filter(
            (l) =>
              l.day === weekday &&
              (tt.rotation === 'single' ? true : l.week === weekCode) &&
              l.kind !== 'break' &&
              l.kind !== 'registration'
          )
        );
        return {
          timetable: tt,
          profile,
          childName,
          weekCode,
          dayOff,
          lessons: dayLessons,
        };
      })
      .filter((group) => group.lessons.length > 0 || Boolean(group.dayOff))
      .sort((a, b) => a.childName.localeCompare(b.childName));
  }, [
    selectedDay,
    timetables,
    events,
    publicBankHolidays,
    allChildIds,
    profileMap,
  ]);

  const lessonsHeading = useMemo(() => {
    if (selectedDay === todayISO) return "Today's lessons";
    if (selectedDay === addDaysISO(todayISO, 1)) return "Tomorrow's lessons";
    return `${formatShortDate(selectedDay)} lessons`;
  }, [selectedDay, todayISO]);

  // Next milestones & reminders glance
  const overdueReminders = useMemo(() => {
    return filteredReminders
      .filter((r) => !r.completed && r.dueDate && r.dueDate < todayISO)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [filteredReminders, todayISO]);

  const glance = useMemo(() => {
    const yearOut = addDaysISO(todayISO, 365);
    const upcomingOccs = expandEventsInRange(filteredEvents, todayISO, yearOut);
    const nextHealth = upcomingOccs.find((o) => o.event.category === 'health') || null;
    const nextBreak =
      upcomingOccs.find(
        (o) =>
          o.event.category === 'school_holiday' ||
          o.event.category === 'inset' ||
          o.event.category === 'bank_holiday'
      ) || null;

    const milestones: Array<{
      id: 'health' | 'break';
      date: string;
      label: string;
      targetView: AppView;
    }> = [];

    if (nextBreak) {
      milestones.push({
        id: 'break',
        date: nextBreak.startDate,
        label: `${formatSchoolBreakLabel(nextBreak)} ${formatShortDate(nextBreak.startDate)}`,
        targetView: 'school',
      });
    }

    if (nextHealth) {
      milestones.push({
        id: 'health',
        date: nextHealth.startDate,
        label: `Hospital visit ${formatShortDate(nextHealth.startDate)}`,
        targetView: 'hospital',
      });
    }

    milestones.sort((a, b) => a.date.localeCompare(b.date));

    return {
      overdueCount: overdueReminders.length,
      nextHealth,
      nextBreak,
      milestones,
    };
  }, [filteredEvents, overdueReminders.length, todayISO]);

  const nextBirthday = useMemo(() => {
    const bdays = events
      .filter((e) => isBirthdayCategory(e.category) && !isUKOccasionEvent(e))
      .map((event) => ({ event, ...getNextBirthdayOccurrence(event, todayISO) }))
      .sort((a, b) => a.daysAway - b.daysAway);
    return bdays[0] || null;
  }, [events, todayISO]);

  const stepMiniMonth = (delta: number) => {
    const d = new Date(miniYear, miniMonth + delta, 1);
    setMiniYear(d.getFullYear());
    setMiniMonth(d.getMonth());
  };

  const selectDayAndSyncMini = (iso: string) => {
    setSelectedDay(iso);
    const d = parseISODate(iso);
    setMiniYear(d.getFullYear());
    setMiniMonth(d.getMonth());
  };

  const getEventTitleAndMeta = (occ: ExpandedEventOccurrence) => {
    const ev = occ.event;
    const cat = CATEGORY_MAP[ev.category] || CATEGORY_MAP.other;
    const isDayOff = isWorkRotaDayOff(ev);
    const hasResolvedMembers = ev.memberIds.some((id) => profileMap.has(id));

    const primaryPerson =
      ev.memberIds.length > 0 ? profileMap.get(ev.memberIds[0])?.name?.split(/\s+/)[0] : undefined;

    const titleBase = isWorkRotaEvent(ev)
      ? formatWorkRotaDisplayTitle(ev, primaryPerson, {
          includePerson: !hasResolvedMembers,
        })
      : formatBirthdayDisplayTitle(ev, profileMap);

    const title =
      occ.turningAge !== null ? `${titleBase} · Turns ${occ.turningAge}` : titleBase;

    const timeText = isDayOff
      ? 'Day off'
      : ev.allDay || !ev.startTime
        ? 'All day'
        : ev.endTime
          ? `${ev.startTime}–${ev.endTime}`
          : ev.startTime;

    const otherSub = ev.category === 'other' ? getOtherSubtypeDisplay(ev.sourceTag) : null;
    const catLabel = otherSub ? `${cat.label} (${otherSub})` : cat.label;

    return {
      cat,
      isDayOff,
      primaryPerson,
      title,
      timeText,
      catLabel,
    };
  };

  return (
    <div className="space-y-4 sm:space-y-5 max-w-3xl mx-auto" data-selected-member={selectedMember}>
      {/* Top Header: Title, Date & Member Controls, Summary Count & Milestone Strip */}
      <div className="space-y-3">
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-stone-900 dark:text-stone-100">
          My Day
        </h1>

        {/* Date Stepper Pill */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-full px-1.5 py-1 text-xs sm:text-sm font-medium text-stone-800 dark:text-stone-200 shadow-2xs">
            <button
              type="button"
              onClick={() => selectDayAndSyncMini(addDaysISO(selectedDay, -1))}
              aria-label="Previous day"
              className="p-1 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 rounded-full transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setCalendarExpanded((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 hover:text-brand-700 dark:hover:text-gold-400 transition-colors"
            >
              <Calendar className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400 shrink-0" />
              <span>{formatFullDateHeader(selectedDay)}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-stone-400 transition-transform ${
                  calendarExpanded ? 'rotate-180' : ''
                }`}
              />
            </button>
            <button
              type="button"
              onClick={() => selectDayAndSyncMini(addDaysISO(selectedDay, 1))}
              aria-label="Next day"
              className="p-1 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 rounded-full transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Summary counts */}
        <div className="text-xs text-stone-600 dark:text-stone-400 tabular-nums">
          <span className="font-bold text-stone-900 dark:text-stone-100">{todayCount}</span> on today ·{' '}
          <span className="font-bold text-stone-900 dark:text-stone-100">{weekRemainingCount}</span> more this week
        </div>

        {/* Milestone Reminders Strip */}
        {(glance.milestones.length > 0 || nextBirthday || glance.overdueCount > 0) && (
          <div className="flex items-center gap-2 overflow-x-auto scrollbar-none py-0.5">
            <span className="text-xs font-medium text-stone-500 dark:text-stone-400 shrink-0">
              Next:
            </span>
            {glance.overdueCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('notes')}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60 whitespace-nowrap shrink-0"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{glance.overdueCount} overdue</span>
              </button>
            )}
            {glance.milestones.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.targetView)}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                  item.id === 'break'
                    ? 'bg-[#FEF7E6] text-stone-900 border-[#EBC45B] dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-700/60'
                    : 'bg-rose-50 text-rose-900 border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800/60'
                }`}
              >
                {item.id === 'break' ? (
                  <Calendar className="w-3.5 h-3.5 text-stone-700 dark:text-amber-300 shrink-0" />
                ) : (
                  <Hospital className="w-3.5 h-3.5 text-rose-700 dark:text-rose-300 shrink-0" />
                )}
                <span>{item.label}</span>
              </button>
            ))}
            {nextBirthday && (
              <button
                type="button"
                onClick={() =>
                  onNavigate('calendar', {
                    dateISO: nextBirthday.nextDate,
                    eventId: nextBirthday.event.id,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border bg-fuchsia-50 text-fuchsia-900 border-fuchsia-200 dark:bg-fuchsia-950/40 dark:text-fuchsia-200 dark:border-fuchsia-800/60 hover:bg-fuchsia-100/70 transition-colors whitespace-nowrap shrink-0"
              >
                <Cake className="w-3.5 h-3.5 text-fuchsia-600 dark:text-fuchsia-400 shrink-0" />
                <span>
                  {nextBirthday.event.title}
                  {nextBirthday.turningAge !== null ? ` (${nextBirthday.turningAge})` : ''} ·{' '}
                  {formatShortDate(nextBirthday.nextDate)}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Expandable Inline Mini-Calendar */}
      {calendarExpanded && (
        <section
          aria-label="Quick month picker"
          className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => stepMiniMonth(-1)}
                aria-label="Previous month"
                className="p-2 text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <h2 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 min-w-[140px] text-center">
                {getMonthLabel(miniYear, miniMonth)}
              </h2>
              <button
                type="button"
                onClick={() => stepMiniMonth(1)}
                aria-label="Next month"
                className="p-2 text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => selectDayAndSyncMini(todayISO)}
                className="font-medium text-stone-600 dark:text-stone-300 hover:text-stone-950 dark:hover:text-white"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="inline-flex items-center gap-1 font-medium text-brand-700 dark:text-gold-400 hover:underline"
              >
                Full calendar
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 text-center text-[11px] font-medium text-stone-500 dark:text-stone-400 pb-1">
            {WEEKDAYS.map((wd) => (
              <div key={wd}>{wd}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {miniCells.map((cell) => {
              const isToday = cell.iso === todayISO;
              const isSelected = cell.iso === selectedDay;
              const miniBinKind = miniBinByDate.get(cell.iso);
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => selectDayAndSyncMini(cell.iso)}
                  title={miniBinKind ? formatBinCollectionTitle(miniBinKind) : undefined}
                  className={`min-h-[40px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-xs tabular-nums transition-colors ${
                    isSelected
                      ? 'bg-[#141E30] dark:bg-gold-500 text-white dark:text-stone-950 font-bold'
                      : isToday
                        ? 'bg-brand-50 dark:bg-brand-950/60 text-brand-800 dark:text-gold-400 font-bold ring-1 ring-brand-300 dark:ring-brand-700'
                        : cell.inCurrentMonth
                          ? 'text-stone-800 dark:text-stone-100 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                          : 'text-stone-400 dark:text-stone-600 hover:bg-[#F4EFE0]/60 dark:hover:bg-[#223250]/50'
                  }`}
                >
                  <span>{cell.dayNumber}</span>
                  {miniBinKind && (
                    <Trash2
                      className={`w-2.5 h-2.5 shrink-0 ${
                        isSelected
                          ? 'text-current'
                          : miniBinKind === 'all_bins'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Quick 7-Day Calendar Days Tap Strip */}
      <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
        {sevenDayStrip.map((d) => {
          const active = selectedDay === d.iso;
          const isToday = d.iso === todayISO;
          return (
            <button
              key={d.iso}
              type="button"
              onClick={() => selectDayAndSyncMini(d.iso)}
              title={d.binKind ? formatBinCollectionTitle(d.binKind) : undefined}
              className={`min-h-[66px] sm:min-h-[72px] py-2 px-0.5 sm:px-1 rounded-2xl border flex flex-col items-center justify-between transition-all ${
                active
                  ? 'bg-[#141E30] dark:bg-stone-100 border-[#141E30] dark:border-stone-100 text-white dark:text-stone-950 shadow-sm'
                  : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
              }`}
            >
              <span
                className={`text-[10px] sm:text-[11px] font-medium leading-none ${
                  active
                    ? 'text-white/85 dark:text-stone-950/75'
                    : isToday
                      ? 'text-brand-700 dark:text-gold-400 font-semibold'
                      : 'text-stone-500 dark:text-stone-400'
                }`}
              >
                {isToday ? 'Today' : d.weekday}
              </span>
              <span className="text-base sm:text-lg font-display font-bold tabular-nums leading-tight">
                {d.dayNum}
              </span>
              <span className="flex items-center justify-center gap-0.5 min-h-[13px]">
                {d.binKind && (
                  <Trash2
                    className={`w-3 h-3 shrink-0 ${
                      active
                        ? d.binKind === 'all_bins'
                          ? 'text-amber-300 dark:text-amber-700'
                          : 'text-emerald-300 dark:text-emerald-700'
                        : d.binKind === 'all_bins'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                    aria-label={formatBinCollectionTitle(d.binKind)}
                  />
                )}
                {d.totalCount > 0 && (
                  <span
                    className={`text-[11px] tabular-nums leading-none font-medium ${
                      active
                        ? 'text-white/85 dark:text-stone-950/80'
                        : 'text-stone-600 dark:text-stone-300'
                    }`}
                  >
                    {d.totalCount}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* 1. TODAY / SELECTED DAY CARD */}
      <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shadow-2xs">
        {/* Header: < Today > + + Add on day */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 flex items-center justify-between border-b border-[#ECE6D6] dark:border-[#223250]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => selectDayAndSyncMini(addDaysISO(selectedDay, -1))}
              aria-label="Previous day"
              className="p-1 -ml-1 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 rounded-lg transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => selectDayAndSyncMini(todayISO)}
              className="font-display text-base sm:text-lg font-bold text-stone-900 dark:text-stone-100 hover:text-brand-700 dark:hover:text-gold-400 transition-colors"
            >
              {formatDaySectionHeading(selectedDay, todayISO)}
            </button>
            <button
              type="button"
              onClick={() => selectDayAndSyncMini(addDaysISO(selectedDay, 1))}
              aria-label="Next day"
              className="p-1 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 rounded-lg transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => onAddEvent({ date: selectedDay })}
            className="inline-flex items-center gap-1 text-xs font-semibold text-stone-800 dark:text-stone-200 hover:text-brand-700 dark:hover:text-gold-400 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add on day</span>
          </button>
        </div>

        {/* Childcare notice if flagged */}
        {dayChildcareCount > 0 && (
          <div className="px-4 sm:px-5 py-2.5 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-900/50 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              Childcare cover flagged for {dayChildcareCount}{' '}
              {dayChildcareCount === 1 ? 'item' : 'items'} on this day.
            </span>
          </div>
        )}

        {/* Content list */}
        {selectedDayItemCount === 0 ? (
          <div className="px-5 py-8 text-center space-y-2.5">
            <p className="text-sm font-medium text-stone-700 dark:text-stone-300">
              Nothing scheduled for {selectedDay === todayISO ? 'today' : formatShortDate(selectedDay)}.
            </p>
            <button
              type="button"
              onClick={() => onAddEvent({ date: selectedDay })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-brand-800 dark:text-gold-400 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add event
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
            {/* UK occasions for today / selected day */}
            {selectedDayUkOccasions.map((ukOcc) => (
              <button
                key={ukOcc.id}
                type="button"
                onClick={() => onNavigate('calendar', { dateISO: ukOcc.dateISO })}
                className="w-full px-4 py-3.5 sm:px-5 sm:py-4 flex items-center justify-between gap-3 text-left hover:bg-[#FAF7EE]/60 dark:hover:bg-[#111A2B]/40 transition-colors group"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span
                    aria-hidden="true"
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${ukOcc.badgeBgClass}`}
                  >
                    <OccasionIcon icon={ukOcc.icon} className="w-5 h-5" />
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 truncate">
                      {ukOcc.name}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                      {ukOcc.categoryLabel} · {ukOcc.description}
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-stone-400 group-hover:text-brand-700 dark:group-hover:text-gold-400 shrink-0" />
              </button>
            ))}

            {/* Events for today */}
            {selectedDayOccurrences.map((occ) => {
              const ev = occ.event;
              const {
                cat,
                isDayOff,
                primaryPerson,
                title,
                timeText,
                catLabel,
              } = getEventTitleAndMeta(occ);

              const primaryProfile =
                ev.memberIds.length > 0 ? profileMap.get(ev.memberIds[0]) : null;

              const metaSubtitle = [
                timeText,
                catLabel,
                primaryPerson,
                ev.recurrence && ev.recurrence !== 'none'
                  ? formatDayHeading(ev.startDate)
                  : '',
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <div key={occ.occurrenceKey} className="px-4 py-3.5 sm:px-5 sm:py-4 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (ev.category === 'health') {
                          onNavigate('hospital', {
                            dateISO: selectedDay,
                            memberId: ev.memberIds[0],
                            eventId: ev.id,
                          });
                        } else {
                          onEditEvent(ev);
                        }
                      }}
                      className="min-w-0 flex-1 text-left group space-y-0.5"
                    >
                      <div className="flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        {(() => {
                          const binKind = getBinCollectionKind(ev);
                          if (binKind) {
                            return (
                              <Trash2
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  binKind === 'all_bins'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                                aria-hidden="true"
                              />
                            );
                          }
                          return (
                            <span
                              aria-hidden="true"
                              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                                isDayOff ? 'bg-stone-300 dark:bg-stone-600' : cat.dotClass
                              }`}
                            />
                          );
                        })()}
                        <span className="font-semibold text-stone-900 dark:text-stone-100 text-sm">
                          {title}
                        </span>
                        {isWorkRotaStarred(ev) && (
                          <Star
                            className="w-3.5 h-3.5 shrink-0 text-amber-500 fill-amber-400"
                            aria-label="Updated shift"
                          />
                        )}
                      </div>

                      <p className="text-xs text-stone-500 dark:text-stone-400 truncate pl-4.5">
                        {metaSubtitle}
                      </p>
                    </button>

                    <div className="flex items-center gap-2.5 shrink-0">
                      {ev.letterId && (
                        <button
                          type="button"
                          onClick={() => onViewLetterId(ev.letterId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-brand-800 dark:text-gold-400 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg transition-colors whitespace-nowrap"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Letter
                        </button>
                      )}

                      {/* Coloured circular initial avatar badge on right side of Today event row */}
                      {primaryProfile && (
                        <MemberInitialBadge profile={primaryProfile} />
                      )}
                    </div>
                  </div>

                  {ev.checklist.length > 0 && (
                    <ul className="pl-5 space-y-1">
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

            {/* School PE kit for today */}
            {selectedDayGrouped.peGroup && (
              <div className="px-4 py-3.5 sm:px-5 sm:py-4 flex items-center justify-between gap-3 bg-sky-50/30 dark:bg-sky-950/15">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <Shirt className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                      {selectedDayGrouped.peGroup.childIds.length > 0
                        ? `PE kit · ${selectedDayGrouped.peGroup.childIds
                            .map((id) => profileMap.get(id)?.name?.split(/\s+/)[0])
                            .filter(Boolean)
                            .join(', ')
                            .replace(/,([^,]*)$/, ' &$1')}`
                        : selectedDayGrouped.peGroup.label}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                      School kit
                      {selectedDayGrouped.peGroup.dayOffTitle
                        ? ` · Off school (${selectedDayGrouped.peGroup.dayOffTitle})`
                        : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {selectedDayGrouped.peGroup.hasTimetablePe && (
                    <button
                      type="button"
                      onClick={() =>
                        openSchoolTimetables({
                          childId: selectedDayGrouped.peGroup?.childIds[0],
                          dateISO: selectedDay,
                        })
                      }
                      className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline"
                    >
                      Timetable
                    </button>
                  )}
                  {selectedDayGrouped.peGroup.peReminders.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleCompletePeGroup(selectedDayGrouped.peGroup!.peReminders)
                      }
                      aria-label={`Mark "${selectedDayGrouped.peGroup.label}" complete`}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 rounded-lg"
                    >
                      <Square className="w-4.5 h-4.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Ingredients for today */}
            {selectedDayExtras.ingredients.map((ing) => {
              const ingSummary =
                ing.items.length > 0
                  ? `Ingredients · ${ing.items.slice(0, 2).join(', ')}${ing.items.length > 2 ? ' ...' : ''}`
                  : 'Ingredients';
              return (
                <div
                  key={`today_ing_${ing.timetableId}_${ing.lessonId}`}
                  className="px-4 py-3.5 sm:px-5 sm:py-4 flex items-center justify-between gap-3 bg-emerald-50/30 dark:bg-emerald-950/15"
                >
                  <button
                    type="button"
                    onClick={() =>
                      openSchoolTimetables({
                        childId: ing.childId,
                        lessonId: ing.lessonId,
                        dateISO: selectedDay,
                      })
                    }
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
                  >
                    <ChefHat className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 truncate">
                        {ingSummary}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                        {ing.subject}
                        {ing.startTime ? ` · ${ing.startTime}` : ''}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openSchoolTimetables({
                        childId: ing.childId,
                        lessonId: ing.lessonId,
                        dateISO: selectedDay,
                      })
                    }
                    className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline shrink-0"
                  >
                    Timetable
                  </button>
                </div>
              );
            })}

            {/* Other reminders for today */}
            {selectedDayGrouped.otherReminders.map((rem) => {
              const assignedNames = rem.memberIds
                .map((id) => profileMap.get(id)?.name?.split(/\s+/)[0])
                .filter(Boolean)
                .join(', ');
              return (
                <div
                  key={rem.id}
                  className="px-4 py-3 sm:px-5 sm:py-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                      {rem.title}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                      {[
                        rem.topic === 'pet' ? 'Pet reminder' : 'Reminder',
                        assignedNames,
                        rem.notes,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void toggleReminderComplete(rem)}
                    aria-label={`Mark "${rem.title}" complete`}
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0 rounded-lg"
                  >
                    <Square className="w-4.5 h-4.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. TODAY'S LESSONS (SCHOOL TIMETABLES CARD) */}
      {selectedDayTimetableGroups.length > 0 && (
        <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shadow-2xs">
          <div className="px-4 py-3 flex items-center justify-between gap-2 border-b border-[#ECE6D6] dark:border-[#223250]">
            <button
              type="button"
              onClick={toggleLessonsOpen}
              aria-expanded={lessonsOpen}
              className="flex items-center gap-2 min-w-0 text-left group"
            >
              <h2 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 truncate">
                {lessonsHeading}
              </h2>
              <span className="inline-flex items-center gap-0.5 text-xs font-medium text-stone-500 dark:text-stone-400 group-hover:text-stone-800 dark:group-hover:text-stone-200 shrink-0">
                {lessonsOpen ? (
                  <>
                    Hide
                    <ChevronUp className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    Show
                    <ChevronDown className="w-3.5 h-3.5" />
                  </>
                )}
              </span>
            </button>

            <button
              type="button"
              onClick={() => openSchoolTimetables({ dateISO: selectedDay })}
              className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap shrink-0"
            >
              Timetables
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {!lessonsOpen ? (
            <button
              type="button"
              onClick={toggleLessonsOpen}
              className="w-full text-left divide-y divide-[#ECE6D6] dark:divide-[#223250] hover:bg-[#FAF7EE]/60 dark:hover:bg-[#1A2742]/50 transition-colors"
            >
              {selectedDayTimetableGroups.map((group) => (
                <div
                  key={group.timetable.id}
                  className="px-4 py-3 flex items-center gap-3"
                >
                  <MemberAvatar
                    profile={group.profile}
                    name={group.childName}
                    size="sm"
                    ariaHidden
                  />
                  <div className={`min-w-0 flex-1 text-xs leading-relaxed ${group.dayOff ? 'opacity-60 text-slate-400' : ''}`}>
                    <span className={group.dayOff ? 'font-semibold text-slate-400' : 'font-semibold text-stone-900 dark:text-stone-100'}>
                      {group.childName}
                    </span>
                    {!group.dayOff && group.timetable.rotation === 'two_week' && (
                      <span className="text-stone-400 dark:text-stone-500">
                        {' · '}
                        {formatWeekLabel(group.weekCode, group.timetable.weekStyle, true)}
                      </span>
                    )}
                    <span className="text-stone-300 dark:text-stone-600 mx-1.5">—</span>
                    {group.dayOff ? (
                      <span className="text-slate-400">
                        No lessons - {group.dayOff.title}
                      </span>
                    ) : (
                      <span className="text-stone-600 dark:text-stone-300">
                        {group.lessons.map((lsn, idx) => {
                          const kit = detectPracticalKitCue(lsn.subject, lsn.kind);
                          const roomLabel = formatRoomLabel(lsn.room, true);
                          return (
                            <React.Fragment key={lsn.id}>
                              {idx > 0 && ' · '}
                              <span>{lsn.subject}</span>
                              {roomLabel && (
                                <span className="text-stone-400 dark:text-stone-500">
                                  {' '}
                                  ({roomLabel})
                                </span>
                              )}
                              {kit && (
                                <span className="text-amber-700 dark:text-amber-400 font-medium">
                                  {' '}
                                  · {kit.label}
                                </span>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </button>
          ) : (
            <div className="divide-y divide-[#E6DFCC] dark:divide-[#283A5C]">
              {selectedDayTimetableGroups.map((group) => (
                <div key={group.timetable.id} className={group.dayOff ? 'opacity-60 text-slate-400' : ''}>
                  <div className="px-4 py-2.5 bg-[#FAF7EE]/80 dark:bg-[#111A2B]/70 flex items-center gap-2.5 text-xs">
                    <MemberAvatar
                      profile={group.profile}
                      name={group.childName}
                      size="sm"
                      ariaHidden
                    />
                    <span className={group.dayOff ? 'font-semibold text-slate-400' : 'font-semibold text-stone-900 dark:text-stone-100'}>
                      {group.childName}
                    </span>
                    {(group.timetable.label || group.timetable.rotation === 'two_week') && (
                      <span className={`${group.dayOff ? 'text-slate-400' : 'text-stone-500 dark:text-stone-400'} truncate`}>
                        {'· '}
                        {[
                          group.timetable.label,
                          group.timetable.rotation === 'two_week'
                            ? formatWeekLabel(group.weekCode, group.timetable.weekStyle)
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </div>
                  {group.dayOff ? (
                    <div className="px-4 py-3 text-xs text-slate-400">
                      No lessons - {group.dayOff.title}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                      {group.lessons.map((lsn) => {
                        const timeRange = formatLessonTimeRange(lsn);
                        const roomLabel = formatRoomLabel(lsn.room);
                        const kit = detectPracticalKitCue(lsn.subject, lsn.kind);
                        return (
                          <button
                            key={lsn.id}
                            type="button"
                            onClick={() =>
                              openSchoolTimetables({
                                childId: group.timetable.childId,
                                lessonId: lsn.id,
                                dateISO: selectedDay,
                              })
                            }
                            className="w-full text-left px-4 py-2 flex items-baseline gap-3 text-xs hover:bg-[#FAF7EE]/60 dark:hover:bg-[#1A2742]/50 transition-colors group"
                          >
                            <span className="w-[74px] shrink-0 text-stone-500 dark:text-stone-400 tabular-nums">
                              {timeRange || lsn.period || '—'}
                            </span>
                            <div className="min-w-0 flex-1">
                              <span className="font-semibold text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400">
                                {lsn.subject}
                              </span>
                              {roomLabel && (
                                <span className="font-medium text-stone-600 dark:text-stone-300">
                                  {' · '}
                                  {roomLabel}
                                </span>
                              )}
                              {kit && (
                                <span className="text-amber-700 dark:text-amber-400 font-medium">
                                  {' · '}
                                  {kit.label}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 3. DUE IN THE NEXT 7 DAYS CARD (2-Column Split: Day/Date Left, Items Right, Zero Avatars) */}
      <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shadow-2xs">
        {/* Accordion Header */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 flex items-center justify-between border-b border-[#ECE6D6] dark:border-[#223250]">
          <button
            type="button"
            onClick={() => setNext7DaysOpen((v) => !v)}
            aria-expanded={next7DaysOpen}
            className="flex items-center gap-1.5 text-left group"
          >
            <div>
              <div className="flex items-center gap-1 font-display text-base sm:text-lg font-bold text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 transition-colors">
                <span>Due in the next 7 days</span>
                {next7DaysOpen ? (
                  <ChevronUp className="w-4 h-4 text-stone-400 group-hover:text-stone-600 dark:group-hover:text-stone-300" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-stone-400 group-hover:text-stone-600 dark:group-hover:text-stone-300" />
                )}
              </div>
              <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                {next7DaysRangeLabel} · {next7DaysTotalItems} {next7DaysTotalItems === 1 ? 'item' : 'items'}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('calendar')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap"
          >
            <span>Full calendar</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 2-Column Split List */}
        {next7DaysOpen && (
          next7DaysGroups.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs sm:text-sm text-stone-500 dark:text-stone-400">
              Your week ahead is clear.
            </div>
          ) : (
            <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
              {next7DaysGroups.map((group) => (
                <div
                  key={group.iso}
                  className="px-4 py-3 sm:px-5 sm:py-3.5 flex items-start gap-3 sm:gap-4 hover:bg-[#FAF7EE]/40 dark:hover:bg-[#111A2B]/30 transition-colors"
                >
                  {/* Left Column: Day & Date */}
                  <div className="w-14 shrink-0 pt-0.5">
                    <span className="block text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100">
                      {group.weekday}
                    </span>
                    <span className="block text-[11px] sm:text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                      {group.dayMonth}
                    </span>
                  </div>

                  {/* Right Column: Agenda Timeline items (left accent bar + stacked title/time) */}
                  <div className="min-w-0 flex-1 space-y-2.5">
                    {/* Events */}
                    {group.events.map((occ) => {
                      const ev = occ.event;
                      const cat = CATEGORY_MAP[ev.category] || CATEGORY_MAP.other;
                      const isDayOff = isWorkRotaDayOff(ev);
                      const binKind = getBinCollectionKind(ev);
                      const primaryPerson =
                        ev.memberIds.length > 0
                          ? profileMap.get(ev.memberIds[0])?.name?.split(/\s+/)[0]
                          : undefined;

                      const titleBase = isWorkRotaEvent(ev)
                        ? formatWorkRotaDisplayTitle(ev, primaryPerson, { includePerson: true })
                        : formatBirthdayDisplayTitle(ev, profileMap);

                      const displayTitle =
                        primaryPerson && !titleBase.startsWith(primaryPerson)
                          ? `${primaryPerson} · ${titleBase}`
                          : titleBase;

                      const timeString = isDayOff
                        ? 'Day off'
                        : ev.allDay || !ev.startTime
                          ? 'All day'
                          : ev.startTime;

                      const isWork = isWorkRotaEvent(ev) || ev.category === 'work';
                      const isHealth = ev.category === 'health';
                      const accentBarClass = binKind
                        ? binKind === 'all_bins'
                          ? 'bg-amber-600 dark:bg-amber-400'
                          : 'bg-emerald-600 dark:bg-emerald-400'
                        : isDayOff
                          ? 'bg-stone-300 dark:bg-stone-600'
                          : cat.dotClass;

                      return (
                        <div
                          key={occ.occurrenceKey}
                          className="flex items-center justify-between gap-2"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (isWork) {
                                onNavigate('work', {
                                  dateISO: group.iso || ev.startDate,
                                  memberId: ev.memberIds[0],
                                  eventId: ev.id,
                                });
                              } else if (isHealth) {
                                onNavigate('hospital', {
                                  dateISO: group.iso || ev.startDate,
                                  memberId: ev.memberIds[0],
                                  eventId: ev.id,
                                });
                              } else {
                                onNavigate('calendar', {
                                  dateISO: group.iso || ev.startDate,
                                  eventId: ev.id,
                                });
                              }
                            }}
                            className="flex items-stretch gap-2.5 min-w-0 flex-1 text-left group"
                          >
                            <span
                              aria-hidden="true"
                              className={`w-1 rounded-full self-stretch shrink-0 ${accentBarClass}`}
                            />
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {binKind && (
                                  <Trash2
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      binKind === 'all_bins'
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-emerald-600 dark:text-emerald-400'
                                    }`}
                                    aria-hidden="true"
                                  />
                                )}
                                <span className="text-sm font-medium text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 truncate">
                                  {displayTitle}
                                </span>
                                {isWorkRotaStarred(ev) && (
                                  <Star
                                    className="w-3.5 h-3.5 shrink-0 text-amber-500 fill-amber-400"
                                    aria-label="Updated shift"
                                  />
                                )}
                              </div>
                              <span className="block text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                {timeString}
                              </span>
                            </div>
                          </button>

                          {ev.letterId && (
                            <button
                              type="button"
                              onClick={() => onViewLetterId(ev.letterId)}
                              className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline shrink-0"
                            >
                              Letter
                            </button>
                          )}
                        </div>
                      );
                    })}

                    {/* School PE kit */}
                    {group.peGroup && (
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (group.peGroup?.hasTimetablePe) {
                              onNavigate('school', {
                                dateISO: group.iso,
                                childId: group.peGroup.childIds[0],
                              });
                            } else {
                              selectDayAndSyncMini(group.iso);
                            }
                          }}
                          className="flex items-stretch gap-2.5 min-w-0 flex-1 text-left group"
                        >
                          <span
                            aria-hidden="true"
                            className="w-1 rounded-full self-stretch shrink-0 bg-sky-600 dark:bg-sky-400"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Shirt className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                              <span className="text-sm font-medium text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 truncate">
                                {group.peGroup.childIds.length > 0
                                  ? `PE kit · ${group.peGroup.childIds
                                      .map((id) => profileMap.get(id)?.name?.split(/\s+/)[0])
                                      .filter(Boolean)
                                      .join(', ')
                                      .replace(/,([^,]*)$/, ' &$1')}`
                                  : group.peGroup.label}
                              </span>
                            </div>
                            <span className="block text-xs text-slate-500 dark:text-slate-400">
                              School
                            </span>
                          </div>
                        </button>
                        {group.peGroup.peReminders.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleCompletePeGroup(group.peGroup!.peReminders)}
                            aria-label={`Mark "${group.peGroup.label}" complete`}
                            className="text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0"
                          >
                            <Square className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}

                    {/* Cooking / Catering ingredients */}
                    {group.ingredients.map((ing) => {
                      const ingSummary =
                        ing.items.length > 0
                          ? `Ingredients · ${ing.items.slice(0, 2).join(', ')}${ing.items.length > 2 ? ' ...' : ''}`
                          : 'Ingredients';
                      return (
                        <div
                          key={`7day_ing_${group.iso}_${ing.timetableId}_${ing.lessonId}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onNavigate('school', {
                                dateISO: group.iso,
                                childId: ing.childId,
                                lessonId: ing.lessonId,
                              })
                            }
                            className="flex items-stretch gap-2.5 min-w-0 flex-1 text-left group"
                          >
                            <span
                              aria-hidden="true"
                              className="w-1 rounded-full self-stretch shrink-0 bg-emerald-600 dark:bg-emerald-400"
                            />
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <ChefHat className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                <span className="text-sm font-medium text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 truncate">
                                  {ingSummary}
                                </span>
                              </div>
                              <span className="block text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                {ing.startTime || '12:15'}
                              </span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onNavigate('school', {
                                dateISO: group.iso,
                                childId: ing.childId,
                                lessonId: ing.lessonId,
                              })
                            }
                            className="inline-flex items-center gap-0.5 text-xs font-medium text-stone-500 dark:text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0"
                          >
                            <ChevronDown className="w-3 h-3" />
                            <span>Timetable</span>
                          </button>
                        </div>
                      );
                    })}

                    {/* Other reminders */}
                    {group.reminders.map((rem) => {
                      const assignedNames = rem.memberIds
                        .map((id) => profileMap.get(id)?.name?.split(/\s+/)[0])
                        .filter(Boolean)
                        .join(', ');
                      return (
                        <div
                          key={`7day_rem_${rem.id}`}
                          className="flex items-center justify-between gap-2"
                        >
                          <button
                            type="button"
                            onClick={() => onNavigate('calendar', { dateISO: group.iso })}
                            className="flex items-stretch gap-2.5 min-w-0 flex-1 text-left group"
                          >
                            <span
                              aria-hidden="true"
                              className="w-1 rounded-full self-stretch shrink-0 bg-amber-500 dark:bg-amber-400"
                            />
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <span className="block text-sm font-medium text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 truncate">
                                {assignedNames ? `${assignedNames} · ${rem.title}` : rem.title}
                              </span>
                              <span className="block text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                All day
                              </span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleReminderComplete(rem)}
                            aria-label={`Mark "${rem.title}" complete`}
                            className="text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0"
                          >
                            <Square className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </section>

      {/* 3B. UPCOMING OCCASIONS (NEXT 14 DAYS) - Hidden when none due */}
      {upcomingUkOccasions.length > 0 && (
        <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shadow-2xs">
          <div className="px-4 py-3 sm:px-5 sm:py-3.5 flex items-center justify-between gap-2 border-b border-[#ECE6D6] dark:border-[#223250]">
            <h2 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
              Upcoming Occasions (Next 14 Days)
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('calendar', { dateISO: upcomingUkOccasions[0].dateISO })}
              className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap shrink-0"
            >
              <span>Calendar</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
            {upcomingUkOccasions.map((occ) => (
              <button
                key={occ.id}
                type="button"
                onClick={() => onNavigate('calendar', { dateISO: occ.dateISO })}
                className="w-full px-4 py-3 sm:px-5 flex items-center justify-between gap-3 text-left hover:bg-[#FAF7EE]/60 dark:hover:bg-[#111A2B]/40 transition-colors group"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <span
                    aria-hidden="true"
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${occ.badgeBgClass}`}
                  >
                    <OccasionIcon icon={occ.icon} className="w-5 h-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 truncate">
                      {occ.name}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                      {occ.categoryLabel}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0 tabular-nums">
                  <span className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                    {occ.formattedDate}
                  </span>
                  <span className="text-xs text-stone-500 dark:text-stone-400">
                    {' · '}
                    {occ.countdown}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 4. NEXT HOSPITAL VISIT CARD (Bottom, Coloured Avatar Badge on Right) */}
      {glance.nextHealth && (
        <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shadow-2xs">
          <div className="px-4 py-3 sm:px-5 sm:py-3.5 flex items-center justify-between border-b border-[#ECE6D6] dark:border-[#223250]">
            <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-400">
              <Stethoscope className="w-4 h-4 shrink-0" />
              <span className="text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100">
                Next hospital visit
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('hospital')}
              className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline"
            >
              Hospital hub →
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              onNavigate('hospital', {
                dateISO: glance.nextHealth!.startDate,
                memberId: glance.nextHealth!.event.memberIds[0],
                eventId: glance.nextHealth!.event.id,
              })
            }
            className="p-4 sm:p-5 flex items-center justify-between gap-3 w-full text-left group hover:bg-[#FAF7EE]/50 dark:hover:bg-[#111A2B]/40 transition-colors"
          >
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm sm:text-base font-semibold text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 transition-colors truncate">
                {glance.nextHealth.event.title}
              </p>
              <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums truncate">
                {formatShortDate(glance.nextHealth.startDate)}
                {!glance.nextHealth.event.allDay && glance.nextHealth.event.startTime
                  ? ` · ${glance.nextHealth.event.startTime}`
                  : ''}
                {' · '}
                {formatCountdown(diffDaysISO(todayISO, glance.nextHealth.startDate))}
              </p>
              {glance.nextHealth.event.location && (
                <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                  {glance.nextHealth.event.location}
                </p>
              )}
            </div>

            {/* Coloured circular initial avatar badge on right side of Hospital card */}
            {glance.nextHealth.event.memberIds.length > 0 &&
              profileMap.get(glance.nextHealth.event.memberIds[0]) && (
                <MemberInitialBadge
                  profile={profileMap.get(glance.nextHealth.event.memberIds[0])}
                />
              )}
          </button>
        </section>
      )}
    </div>
  );
}
