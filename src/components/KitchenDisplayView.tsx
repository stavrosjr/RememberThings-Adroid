import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Cake,
  CalendarDays,
  Check,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  LayoutGrid,
  MapPin,
  Maximize2,
  Minimize2,
  Moon,
  PawPrint,
  Pin,
  Plus,
  Shirt,
  Star,
  Sun,
  Type,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { CATEGORY_MAP, formatBirthdayDisplayTitle } from '../data/categories';
import {
  AUTO_DISPLAY_STORAGE_KEY,
  type EventCategory,
  type ExpandedEventOccurrence,
  type FamilyEvent,
  type ReminderNote,
} from '../types';
import { MemberAvatar, MemberAvatarStack } from './MemberAvatar';
import { useWakeLock } from '../hooks/useWakeLock';
import {
  addDaysISO,
  diffDaysISO,
  expandEventsInRange,
  formatDateRange,
  formatDayHeading,
  formatShortDate,
  getMondayStartMonthGrid,
  getMonthLabel,
  isWeekendISO,
  parseISODate,
  toISODate,
} from '../utils/dateUtils';
import { formatRecurrenceSummary } from '../utils/recurrenceUtils';
import {
  deriveTimetableDayExtrasForDate,
  deriveTimetableDayExtrasMap,
  findSchoolDayOffReason,
  groupPeKitForDay,
  isPeKitReminder,
  type TimetableDayExtras,
} from '../utils/schoolCalendarUtils';
import {
  formatWorkRotaDisplayTitle,
  isWorkRotaDayOff,
  isWorkRotaEvent,
  isWorkRotaStarred,
} from '../utils/workRotaUtils';

export { AUTO_DISPLAY_STORAGE_KEY };
const DISPLAY_SCALE_STORAGE_KEY = 'rememberthings_display_scale';
const DISPLAY_AUTONIGHT_STORAGE_KEY = 'rememberthings_display_autonight';
const DISPLAY_WAKELOCK_STORAGE_KEY = 'rememberthings_display_wakelock';

type BoardTab = 'today' | 'month';
type TextScale = 'normal' | 'large';


interface KitchenDisplayViewProps {
  onExit: () => void;
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
  onEditEvent: (event: FamilyEvent) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOLIDAY_CATS = new Set<EventCategory>(['school_holiday', 'inset', 'bank_holiday']);

function readStoredFlag(key: string, fallback: boolean): boolean {
  try {
    const val = localStorage.getItem(key);
    if (val === '1') return true;
    if (val === '0') return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function readStoredScale(): TextScale {
  try {
    return localStorage.getItem(DISPLAY_SCALE_STORAGE_KEY) === 'large' ? 'large' : 'normal';
  } catch {
    return 'normal';
  }
}

function isNightHour(date: Date): boolean {
  const hour = date.getHours();
  return hour >= 21 || hour < 7;
}

function formatUKTime(date: Date): string {
  return date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatUKShortDate(date: Date): string {
  return date.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

function formatUKLongDate(date: Date): string {
  return date.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

interface KitchenClockReadoutProps {
  isLarge: boolean;
  householdName?: string;
  autoNightActiveNow: boolean;
}

const KitchenClockReadout = React.memo(function KitchenClockReadout({
  isLarge,
  householdName,
  autoNightActiveNow,
}: KitchenClockReadoutProps) {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const tick = () => setNow(new Date());
    const id = window.setInterval(tick, 15_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  return (
    <div className="flex items-baseline gap-2.5 sm:gap-3 min-w-0">
      <span
        className={`font-display font-extrabold tracking-tight tabular-nums leading-none text-brand-900 dark:text-gold-400 ${
          isLarge ? 'text-3xl sm:text-4xl' : 'text-2xl sm:text-3xl'
        }`}
      >
        {formatUKTime(now)}
      </span>
      <div className="min-w-0">
        <p
          className={`font-display font-bold text-stone-800 dark:text-stone-100 truncate leading-tight ${
            isLarge ? 'text-sm sm:text-lg' : 'text-xs sm:text-base'
          }`}
        >
          <span className="lg:hidden">{formatUKShortDate(now)}</span>
          <span className="hidden lg:inline">{formatUKLongDate(now)}</span>
        </p>
        {householdName && (
          <p className="hidden sm:block text-[11px] text-stone-500 dark:text-stone-400 truncate leading-tight">
            {householdName} · Kitchen display
            {autoNightActiveNow ? ' · Night mode' : ''}
          </p>
        )}
      </div>
    </div>
  );
});

export function KitchenDisplayView({
  onExit,
  onAddEvent,
  onEditEvent,
}: KitchenDisplayViewProps) {
  const {
    household,
    profiles,
    events,
    reminders,
    timetables,
    publicBankHolidays,
    theme,
    toggleReminderComplete,
    showToast,
  } = useFamily();

  const [clockBoundary, setClockBoundary] = useState<{ todayISO: string; isNight: boolean }>(() => {
    const d = new Date();
    return { todayISO: toISODate(d), isNight: isNightHour(d) };
  });
  const todayISO = clockBoundary.todayISO;
  const prevTodayRef = useRef(todayISO);

  const [boardTab, setBoardTab] = useState<BoardTab>('today');
  const [textScale, setTextScale] = useState<TextScale>(readStoredScale);
  const [autoNight, setAutoNight] = useState<boolean>(() =>
    readStoredFlag(DISPLAY_AUTONIGHT_STORAGE_KEY, true)
  );
  const [wakeLockWanted, setWakeLockWanted] = useState<boolean>(() =>
    readStoredFlag(DISPLAY_WAKELOCK_STORAGE_KEY, true)
  );
  const { isSupported: wakeLockSupported, isActive: wakeLockActive } = useWakeLock(wakeLockWanted);

  const [isFullscreen, setIsFullscreen] = useState<boolean>(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  );
  const fullscreenSupported =
    typeof document !== 'undefined' &&
    typeof document.documentElement?.requestFullscreen === 'function';

  // Month board state
  const [monthCursor, setMonthCursor] = useState<{ year: number; month: number }>(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [selectedMonthDay, setSelectedMonthDay] = useState<string>(todayISO);
  const [togglingRemId, setTogglingRemId] = useState<string | null>(null);

  // Only re-render the full board when the calendar day rolls over or night-mode boundary crosses (07:00 / 21:00)
  useEffect(() => {
    const checkBoundary = () => {
      const d = new Date();
      const nextISO = toISODate(d);
      const nextNight = isNightHour(d);
      setClockBoundary((prev) =>
        prev.todayISO === nextISO && prev.isNight === nextNight
          ? prev
          : { todayISO: nextISO, isNight: nextNight }
      );
    };
    const id = window.setInterval(checkBoundary, 15_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') checkBoundary();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // Automatic midnight rollover for selected month day & active month
  useEffect(() => {
    const prev = prevTodayRef.current;
    if (prev !== todayISO) {
      prevTodayRef.current = todayISO;
      setSelectedMonthDay((cur) => (cur === prev ? todayISO : cur));
      const prevDate = parseISODate(prev);
      const nextDate = parseISODate(todayISO);
      setMonthCursor((cur) =>
        cur.year === prevDate.getFullYear() && cur.month === prevDate.getMonth()
          ? { year: nextDate.getFullYear(), month: nextDate.getMonth() }
          : cur
      );
    }
  }, [todayISO]);



  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleToggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      showToast('Full screen is blocked by this browser window.', 'default');
    }
  };

  const handleToggleScale = () => {
    setTextScale((prev) => {
      const next: TextScale = prev === 'large' ? 'normal' : 'large';
      try {
        localStorage.setItem(DISPLAY_SCALE_STORAGE_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleToggleAutoNight = () => {
    setAutoNight((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(DISPLAY_AUTONIGHT_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleToggleWakeLock = () => {
    setWakeLockWanted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(DISPLAY_WAKELOCK_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleExit = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    onExit();
  };

  const handleCheckReminder = async (rem: ReminderNote) => {
    if (togglingRemId) return;
    setTogglingRemId(rem.id);
    try {
      await toggleReminderComplete(rem);
    } finally {
      setTogglingRemId(null);
    }
  };

  const handleCompletePeGroup = async (peReminders: ReminderNote[]) => {
    if (togglingRemId || peReminders.length === 0) return;
    setTogglingRemId(peReminders[0].id);
    try {
      for (const rem of peReminders) {
        await toggleReminderComplete(rem);
      }
    } finally {
      setTogglingRemId(null);
    }
  };

  // Profile lookups
  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const allChildIds = useMemo(
    () => profiles.filter((p) => p.role === 'child').map((p) => p.id),
    [profiles]
  );

  const getAssignedNames = useCallback(
    (memberIds: string[]) =>
      memberIds
        .map((id) => profileMap.get(id)?.name?.trim())
        .filter((n): n is string => Boolean(n))
        .join(' & '),
    [profileMap]
  );

  const getEventTitle = useCallback(
    (event: FamilyEvent) => formatBirthdayDisplayTitle(event, profileMap),
    [profileMap]
  );

  const getCompactBoardTitle = useCallback(
    (event: FamilyEvent) => {
      if (isWorkRotaEvent(event)) {
        const person = event.memberIds.length > 0 ? profileMap.get(event.memberIds[0])?.name : undefined;
        return formatWorkRotaDisplayTitle(event, person, { compact: true, includePerson: true });
      }
      return formatBirthdayDisplayTitle(event, profileMap);
    },
    [profileMap]
  );

  // Scoped night theme: activates dark classes inside Kitchen Display between 21:00–07:00
  // without altering the user's saved light/dark preference.
  const autoNightActiveNow = autoNight && clockBoundary.isNight;
  const effectiveDark = theme === 'dark' || autoNightActiveNow;
  const isLarge = textScale === 'large';

  // Bank holiday lookup map (fills in official UK holidays even if not imported into household events)
  const bankHolidayByDate = useMemo(() => {
    const map = new Map<string, string>();
    for (const bh of publicBankHolidays) {
      if (!map.has(bh.date)) map.set(bh.date, bh.title);
    }
    return map;
  }, [publicBankHolidays]);

  // 8-day window for Today + Next 7 Days
  const weekDateISOs = useMemo(
    () => Array.from({ length: 8 }, (_, offset) => addDaysISO(todayISO, offset)),
    [todayISO]
  );
  const weekEndISO = weekDateISOs[weekDateISOs.length - 1];
  const weekOccurrences = useMemo(
    () => expandEventsInRange(events, todayISO, weekEndISO),
    [events, todayISO, weekEndISO]
  );

  const weekExtrasMap = useMemo(
    () =>
      deriveTimetableDayExtrasMap(weekDateISOs, {
        timetables,
        profiles,
        events,
        publicBankHolidays,
        todayISO,
      }),
    [weekDateISOs, timetables, profiles, events, publicBankHolidays, todayISO]
  );

  const todayExtras = useMemo(
    () => weekExtrasMap.get(todayISO) || { peKit: null, ingredients: [] },
    [weekExtrasMap, todayISO]
  );

  const todayData = useMemo(() => {
    const covering = weekOccurrences.filter(
      (o) => o.startDate <= todayISO && o.endDate >= todayISO
    );
    const holidayOccs = covering.filter((o) => HOLIDAY_CATS.has(o.event.category));
    const regularOccs = covering.filter((o) => !HOLIDAY_CATS.has(o.event.category));
    regularOccs.sort((a, b) => {
      const aOff = isWorkRotaDayOff(a.event);
      const bOff = isWorkRotaDayOff(b.event);
      if (aOff !== bOff) return aOff ? 1 : -1;
      if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
      if (a.event.startTime !== b.event.startTime) {
        return a.event.startTime.localeCompare(b.event.startTime);
      }
      return a.event.title.localeCompare(b.event.title);
    });

    const hasBankHolEvent = holidayOccs.some((o) => o.event.category === 'bank_holiday');
    const officialBankHolTitle = !hasBankHolEvent ? bankHolidayByDate.get(todayISO) || null : null;

    const dueOrOverdueRaw = reminders
      .filter((r) => !r.completed && Boolean(r.dueDate) && r.dueDate <= todayISO)
      .sort((a, b) => {
        if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return a.title.localeCompare(b.title);
      });

    const todayPeReminders = dueOrOverdueRaw.filter(
      (r) => r.dueDate === todayISO && isPeKitReminder(r)
    );
    const dueOrOverdue = dueOrOverdueRaw.filter(
      (r) => !(r.dueDate === todayISO && isPeKitReminder(r))
    );

    return {
      holidayOccs,
      regularOccs,
      officialBankHolTitle,
      dueOrOverdue,
      todayPeReminders,
      childcareNeeded: covering.some((o) => o.event.childcareNeeded),
    };
  }, [weekOccurrences, todayISO, bankHolidayByDate, reminders]);

  const todayPeGroup = useMemo(
    () =>
      groupPeKitForDay(todayData.todayPeReminders, todayExtras.peKit, profileMap, {
        dateISO: todayISO,
        events,
        publicBankHolidays,
        allChildIds,
      }).peGroup,
    [
      todayData.todayPeReminders,
      todayExtras.peKit,
      profileMap,
      todayISO,
      events,
      publicBankHolidays,
      allChildIds,
    ]
  );

  const next7Days = useMemo(() => {
    const groups: Array<{
      iso: string;
      label: string;
      officialBankHol: string | null;
      occs: ExpandedEventOccurrence[];
      rems: ReminderNote[];
      extras: TimetableDayExtras;
      groupPe: ReturnType<typeof groupPeKitForDay>;
    }> = [];

    for (let offset = 1; offset <= 7; offset++) {
      const iso = addDaysISO(todayISO, offset);
      const occs = weekOccurrences.filter((o) => o.startDate <= iso && o.endDate >= iso);
      occs.sort((a, b) => {
        const aHol = HOLIDAY_CATS.has(a.event.category);
        const bHol = HOLIDAY_CATS.has(b.event.category);
        if (aHol !== bHol) return aHol ? -1 : 1;
        const aOff = isWorkRotaDayOff(a.event);
        const bOff = isWorkRotaDayOff(b.event);
        if (aOff !== bOff) return aOff ? 1 : -1;
        if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
        if (a.event.startTime !== b.event.startTime) {
          return a.event.startTime.localeCompare(b.event.startTime);
        }
        return a.event.title.localeCompare(b.event.title);
      });
      const rems = reminders
        .filter((r) => !r.completed && r.dueDate === iso)
        .sort((a, b) => a.title.localeCompare(b.title));
      const hasBankHolEvent = occs.some((o) => o.event.category === 'bank_holiday');
      const officialBankHol = !hasBankHolEvent ? bankHolidayByDate.get(iso) || null : null;
      const extras = weekExtrasMap.get(iso) || { peKit: null, ingredients: [] };

      if (
        occs.length > 0 ||
        rems.length > 0 ||
        officialBankHol ||
        extras.peKit ||
        extras.ingredients.length > 0
      ) {
        const d = parseISODate(iso);
        const formatted = d.toLocaleDateString('en-GB', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        });
        const groupPe = groupPeKitForDay(rems, extras.peKit, profileMap, {
          dateISO: iso,
          events,
          publicBankHolidays,
          allChildIds,
        });
        groups.push({
          iso,
          label: offset === 1 ? `Tomorrow · ${formatted}` : formatted,
          officialBankHol,
          occs,
          rems,
          extras,
          groupPe,
        });
      }
    }
    return groups;
  }, [todayISO, weekOccurrences, reminders, bankHolidayByDate, weekExtrasMap, profileMap, events, publicBankHolidays, allChildIds]);

  const pinnedReminders = useMemo(() => {
    const shownIds = new Set([
      ...todayData.dueOrOverdue.map((r) => r.id),
      ...todayData.todayPeReminders.map((r) => r.id),
    ]);
    return reminders
      .filter((r) => !r.completed && r.pinned && !shownIds.has(r.id))
      .sort((a, b) => {
        if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
          return a.dueDate.localeCompare(b.dueDate);
        }
        if (a.dueDate && !b.dueDate) return -1;
        if (!a.dueDate && b.dueDate) return 1;
        return a.title.localeCompare(b.title);
      });
  }, [reminders, todayData.dueOrOverdue, todayData.todayPeReminders]);

  // Month board computations
  const monthCells = useMemo(
    () => getMondayStartMonthGrid(monthCursor.year, monthCursor.month),
    [monthCursor.year, monthCursor.month]
  );

  const monthBuckets = useMemo(() => {
    if (boardTab !== 'month' || monthCells.length === 0) {
      return new Map<
        string,
        { occs: ExpandedEventOccurrence[]; rems: ReminderNote[]; officialBankHol: string | null }
      >();
    }
    const gridStart = monthCells[0].iso;
    const gridEnd = monthCells[monthCells.length - 1].iso;
    const occs = expandEventsInRange(events, gridStart, gridEnd);
    const map = new Map<
      string,
      { occs: ExpandedEventOccurrence[]; rems: ReminderNote[]; officialBankHol: string | null }
    >();

    for (const cell of monthCells) {
      const dayOccs = occs.filter((o) => o.startDate <= cell.iso && o.endDate >= cell.iso);
      dayOccs.sort((a, b) => {
        const aHol = HOLIDAY_CATS.has(a.event.category);
        const bHol = HOLIDAY_CATS.has(b.event.category);
        if (aHol !== bHol) return aHol ? -1 : 1;
        const aOff = isWorkRotaDayOff(a.event);
        const bOff = isWorkRotaDayOff(b.event);
        if (aOff !== bOff) return aOff ? 1 : -1;
        if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
        if (a.event.startTime !== b.event.startTime) {
          return a.event.startTime.localeCompare(b.event.startTime);
        }
        return a.event.title.localeCompare(b.event.title);
      });
      const dayRems = reminders
        .filter((r) => !r.completed && r.dueDate === cell.iso)
        .sort((a, b) => a.title.localeCompare(b.title));
      const hasBankHol = dayOccs.some((o) => o.event.category === 'bank_holiday');
      map.set(cell.iso, {
        occs: dayOccs,
        rems: dayRems,
        officialBankHol: !hasBankHol ? bankHolidayByDate.get(cell.iso) || null : null,
      });
    }
    return map;
  }, [boardTab, monthCells, events, reminders, bankHolidayByDate]);

  const selectedDayBucket = useMemo(() => {
    const existing = monthBuckets.get(selectedMonthDay);
    if (existing) return existing;
    const occs = expandEventsInRange(events, selectedMonthDay, selectedMonthDay);
    const rems = reminders.filter((r) => !r.completed && r.dueDate === selectedMonthDay);
    const hasBankHol = occs.some((o) => o.event.category === 'bank_holiday');
    return {
      occs,
      rems,
      officialBankHol: !hasBankHol ? bankHolidayByDate.get(selectedMonthDay) || null : null,
    };
  }, [monthBuckets, selectedMonthDay, events, reminders, bankHolidayByDate]);

  const monthExtrasMap = useMemo(() => {
    if (boardTab !== 'month' || monthCells.length === 0) {
      return new Map<string, TimetableDayExtras>();
    }
    return deriveTimetableDayExtrasMap(
      monthCells.map((c) => c.iso),
      {
        timetables,
        profiles,
        events,
        publicBankHolidays,
        todayISO,
      }
    );
  }, [boardTab, monthCells, timetables, profiles, events, publicBankHolidays, todayISO]);

  const selectedDayExtras = useMemo(() => {
    const cached = monthExtrasMap.get(selectedMonthDay) || weekExtrasMap.get(selectedMonthDay);
    if (cached) return cached;
    return deriveTimetableDayExtrasForDate(selectedMonthDay, {
      timetables,
      profiles,
      events,
      publicBankHolidays,
      todayISO,
    });
  }, [monthExtrasMap, weekExtrasMap, selectedMonthDay, timetables, profiles, events, publicBankHolidays, todayISO]);

  const selectedDayGrouped = useMemo(
    () =>
      groupPeKitForDay(selectedDayBucket.rems, selectedDayExtras.peKit, profileMap, {
        dateISO: selectedMonthDay,
        events,
        publicBankHolidays,
        allChildIds,
      }),
    [
      selectedDayBucket.rems,
      selectedDayExtras.peKit,
      profileMap,
      selectedMonthDay,
      events,
      publicBankHolidays,
      allChildIds,
    ]
  );

  const schoolDayOffByRemId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof findSchoolDayOffReason>>();
    const checkList = [
      ...todayData.dueOrOverdue,
      ...next7Days.flatMap((g) => g.groupPe.otherReminders),
      ...selectedDayGrouped.otherReminders,
    ];
    for (const rem of checkList) {
      if (rem.topic === 'school' && rem.dueDate && !map.has(rem.id)) {
        map.set(
          rem.id,
          findSchoolDayOffReason(rem.dueDate, rem.memberIds, events, publicBankHolidays, allChildIds)
        );
      }
    }
    return map;
  }, [todayData.dueOrOverdue, next7Days, selectedDayGrouped.otherReminders, events, publicBankHolidays, allChildIds]);

  const stepMonth = (delta: number) => {
    setMonthCursor((cur) => {
      const d = new Date(cur.year, cur.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };

  const jumpToTodayMonth = () => {
    const d = parseISODate(todayISO);
    setMonthCursor({ year: d.getFullYear(), month: d.getMonth() });
    setSelectedMonthDay(todayISO);
  };

  return (
    <div className={effectiveDark ? 'dark' : ''}>
      <div className="min-h-dvh md:h-dvh bg-[#FDFBF5] dark:bg-[#0B1220] text-stone-900 dark:text-stone-100 flex flex-col md:overflow-hidden select-none">
        {/* Top wallboard bar: 3px sunflower yellow signature stripe */}
        <header className="shrink-0 bg-white/95 dark:bg-[#111A2B]/95 backdrop-blur-md border-t-[3px] border-t-[#FFCB15] border-b border-[#E6DFCC] dark:border-[#223250] pt-safe px-safe-inset">
          <div className="px-4 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            {/* Clock + Date + Brand */}
            <div className="flex items-center gap-3 min-w-0">
              <img
                src="/assets/rememberthings_icon.jpg"
                alt="Remember Things"
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl object-cover ring-1 ring-brand-900/10 dark:ring-gold-400/25 shrink-0"
              />
              <KitchenClockReadout
                isLarge={isLarge}
                householdName={household?.name}
                autoNightActiveNow={autoNightActiveNow}
              />
            </div>

            {/* View switcher: Today & Week | Month board */}
            <div
              role="tablist"
              aria-label="Kitchen display layout"
              className="inline-flex items-center bg-[#F4EFE0] dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={boardTab === 'today'}
                onClick={() => setBoardTab('today')}
                className={`min-h-[38px] px-3 sm:px-4 py-1.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  boardTab === 'today'
                    ? 'bg-white dark:bg-gold-400 text-brand-900 dark:text-brand-950 shadow-xs'
                    : 'text-stone-600 dark:text-stone-300 hover:text-brand-900 dark:hover:text-white'
                }`}
              >
                <CalendarDays className="w-4 h-4 shrink-0" />
                <span>Today &amp; Week</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={boardTab === 'month'}
                onClick={() => setBoardTab('month')}
                className={`min-h-[38px] px-3 sm:px-4 py-1.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  boardTab === 'month'
                    ? 'bg-white dark:bg-gold-400 text-brand-900 dark:text-brand-950 shadow-xs'
                    : 'text-stone-600 dark:text-stone-300 hover:text-brand-900 dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="w-4 h-4 shrink-0" />
                <span>Month</span>
              </button>
            </div>

            {/* Toolbar controls (touch-friendly for Echo Show 8) */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleToggleScale}
                aria-pressed={isLarge}
                title={isLarge ? 'Switch to normal text size' : 'Switch to large across-the-room text'}
                className={`min-h-[42px] min-w-[42px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  isLarge
                    ? 'bg-gold-100 dark:bg-gold-400/20 border-gold-400/70 text-brand-900 dark:text-gold-300'
                    : 'bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]'
                }`}
              >
                <Type className="w-4 h-4 shrink-0" />
                <span className="hidden xl:inline">{isLarge ? 'Large' : 'Normal'}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleAutoNight}
                aria-pressed={autoNight}
                title={
                  autoNight
                    ? 'Auto night theme on (dark 21:00–07:00)'
                    : 'Auto night theme off'
                }
                className={`min-h-[42px] min-w-[42px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  autoNight
                    ? 'bg-brand-50 dark:bg-brand-800/70 border-brand-300 dark:border-brand-500 text-brand-900 dark:text-gold-300'
                    : 'bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#283A5C] text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]'
                }`}
              >
                {effectiveDark ? (
                  <Moon className="w-4 h-4 shrink-0" />
                ) : (
                  <Sun className="w-4 h-4 shrink-0" />
                )}
                <span className="hidden xl:inline">Auto night</span>
              </button>

              {wakeLockSupported && (
                <button
                  type="button"
                  onClick={handleToggleWakeLock}
                  aria-pressed={wakeLockWanted}
                  title={
                    wakeLockWanted
                      ? wakeLockActive
                        ? 'Keeping screen awake'
                        : 'Keep awake enabled (re-arms automatically)'
                      : 'Allow screen to sleep normally'
                  }
                  className={`min-h-[42px] min-w-[42px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    wakeLockWanted
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
                      : 'bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#283A5C] text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]'
                  }`}
                >
                  {wakeLockWanted ? (
                    <Eye className="w-4 h-4 shrink-0" />
                  ) : (
                    <EyeOff className="w-4 h-4 shrink-0" />
                  )}
                  <span className="hidden xl:inline">Awake</span>
                </button>
              )}

              {fullscreenSupported && (
                <button
                  type="button"
                  onClick={() => void handleToggleFullscreen()}
                  aria-pressed={isFullscreen}
                  title={isFullscreen ? 'Exit full screen' : 'Full screen (hides browser bar)'}
                  className="min-h-[42px] min-w-[42px] px-2.5 rounded-xl border bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <Maximize2 className="w-4 h-4 shrink-0" />
                  )}
                  <span className="hidden xl:inline">
                    {isFullscreen ? 'Exit full' : 'Full screen'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  onAddEvent({ date: boardTab === 'month' ? selectedMonthDay : todayISO })
                }
                aria-label="Add event"
                className="min-h-[42px] px-3 sm:px-3.5 rounded-xl text-xs sm:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4 text-gold-400 dark:text-brand-950 shrink-0" />
                <span className="hidden sm:inline">Add</span>
              </button>

              <button
                type="button"
                onClick={handleExit}
                aria-label="Exit kitchen display"
                className="min-h-[42px] px-2.5 sm:px-3 rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-white dark:bg-[#152036] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span className="hidden md:inline">Exit</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main display stage */}
        <main className="flex-1 min-h-0 px-safe pt-3 sm:pt-4 pb-[max(0.75rem,var(--safe-bottom))] sm:pb-[max(1rem,var(--safe-bottom))] flex flex-col">
          {boardTab === 'today' ? (
            <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 gap-3.5 sm:gap-4">
              {/* LEFT COLUMN: Today's Schedule + Due & Overdue Reminders */}
              <div className="md:col-span-7 min-h-0 flex flex-col gap-3.5 sm:gap-4 md:overflow-y-auto pr-0.5">
                {/* Today's schedule card */}
                <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shrink-0">
                  <div className="px-4 sm:px-5 py-3 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2 bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80">
                    <div className="min-w-0 flex items-baseline gap-2">
                      <h1
                        className={`font-display font-bold text-brand-900 dark:text-white ${
                          isLarge ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl'
                        }`}
                      >
                        Today
                      </h1>
                      <span className="text-xs sm:text-sm text-stone-500 dark:text-stone-400 tabular-nums">
                        {todayData.holidayOccs.length +
                          todayData.regularOccs.length +
                          (todayData.officialBankHolTitle ? 1 : 0)}{' '}
                        on the calendar
                      </span>
                    </div>
                    {todayData.childcareNeeded && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        Childcare cover
                      </span>
                    )}
                  </div>

                  {/* All-day holiday / inset / bank holiday ribbons */}
                  {(todayData.officialBankHolTitle || todayData.holidayOccs.length > 0) && (
                    <div className="px-4 sm:px-5 pt-3 space-y-1.5">
                      {todayData.officialBankHolTitle && (
                        <div
                          className={`px-3.5 py-2 rounded-xl font-medium flex items-center justify-between gap-2 ${CATEGORY_MAP.bank_holiday.bandClass} ${
                            isLarge ? 'text-base' : 'text-sm'
                          }`}
                        >
                          <span>{todayData.officialBankHolTitle}</span>
                          <span className="text-xs opacity-80 shrink-0">UK bank holiday</span>
                        </div>
                      )}
                      {todayData.holidayOccs.map((occ) => {
                        const cat = CATEGORY_MAP[occ.event.category] || CATEGORY_MAP.school_holiday;
                        return (
                          <button
                            key={occ.occurrenceKey}
                            type="button"
                            onClick={() => onEditEvent(occ.event)}
                            className={`w-full min-h-[44px] px-3.5 py-2 rounded-xl text-left font-medium flex items-center justify-between gap-2 hover:opacity-90 transition-opacity ${cat.bandClass} ${
                              isLarge ? 'text-base' : 'text-sm'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="truncate">{occ.event.title}</span>
                              <MemberAvatarStack
                                memberIds={occ.event.memberIds}
                                profileMap={profileMap}
                                size={isLarge ? 'sm' : 'xs'}
                              />
                            </span>
                            <span className="text-xs opacity-80 shrink-0 tabular-nums">
                              {occ.startDate === occ.endDate
                                ? cat.shortLabel
                                : formatDateRange(occ.startDate, occ.endDate)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* School PE kit & Food ingredients strips */}
                  {(todayPeGroup || todayExtras.ingredients.length > 0) && (
                    <div className="px-4 sm:px-5 pt-3 space-y-2">
                      {todayPeGroup &&
                        (todayPeGroup.peReminders.length > 0 ? (
                          <button
                            type="button"
                            disabled={Boolean(togglingRemId)}
                            onClick={() => void handleCompletePeGroup(todayPeGroup.peReminders)}
                            className={`w-full text-left px-3.5 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/90 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/55 text-emerald-900 dark:text-emerald-200 font-medium flex items-center gap-2.5 transition-colors disabled:opacity-60 ${
                              isLarge ? 'text-base' : 'text-sm'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="w-4 h-4 rounded border-2 border-emerald-700/60 dark:border-emerald-400/70 shrink-0"
                            />
                            {todayPeGroup.childIds.some((id) => profileMap.has(id)) ? (
                              <MemberAvatarStack
                                memberIds={todayPeGroup.childIds}
                                profileMap={profileMap}
                                size={isLarge ? 'md' : 'sm'}
                                ringClassName="ring-2 ring-emerald-50 dark:ring-[#152036]"
                              />
                            ) : (
                              <Shirt className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                            )}
                            <span className="truncate" title={todayPeGroup.label}>
                              {todayPeGroup.childIds.length > 0 ? 'PE kit' : todayPeGroup.label}
                            </span>
                          </button>
                        ) : (
                          <div
                            className={`px-3.5 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/90 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200 font-medium flex items-center gap-2.5 ${
                              isLarge ? 'text-base' : 'text-sm'
                            }`}
                          >
                            {todayPeGroup.childIds.some((id) => profileMap.has(id)) ? (
                              <MemberAvatarStack
                                memberIds={todayPeGroup.childIds}
                                profileMap={profileMap}
                                size={isLarge ? 'md' : 'sm'}
                                ringClassName="ring-2 ring-emerald-50 dark:ring-[#152036]"
                              />
                            ) : (
                              <Shirt className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                            )}
                            <span className="truncate" title={todayPeGroup.label}>
                              {todayPeGroup.childIds.length > 0 ? 'PE kit' : todayPeGroup.label}
                            </span>
                          </div>
                        ))}
                      {todayExtras.ingredients.map((entry) => (
                        <div
                          key={`${entry.timetableId}-${entry.lessonId}`}
                          className="px-3.5 py-2.5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/30 text-amber-950 dark:text-amber-100"
                        >
                          <div
                            className={`font-semibold flex items-center gap-2.5 ${
                              isLarge ? 'text-base' : 'text-sm'
                            }`}
                          >
                            {profileMap.has(entry.childId) ? (
                              <MemberAvatar
                                profile={profileMap.get(entry.childId)}
                                name={entry.childName}
                                size={isLarge ? 'md' : 'sm'}
                                ariaHidden={false}
                                title={entry.childName}
                              />
                            ) : (
                              <ChefHat className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" />
                            )}
                            <span className="truncate" title={`Ingredients · ${entry.childName} · ${entry.subject}`}>
                              {profileMap.has(entry.childId)
                                ? `Ingredients · ${entry.subject}`
                                : `Ingredients · ${entry.childName} · ${entry.subject}`}
                            </span>
                            {entry.startTime && (
                              <span className="ml-auto text-xs font-normal text-amber-800 dark:text-amber-300 tabular-nums shrink-0">
                                {entry.startTime}
                              </span>
                            )}
                          </div>
                          {entry.items.length > 0 ? (
                            <p
                              className={`mt-1 pl-6 text-amber-900/90 dark:text-amber-200/90 leading-snug ${
                                isLarge ? 'text-sm' : 'text-xs sm:text-sm'
                              }`}
                            >
                              {entry.items.join(' · ')}
                            </p>
                          ) : (
                            <p
                              className={`mt-1 pl-6 text-amber-800/80 dark:text-amber-300/80 ${
                                isLarge ? 'text-sm' : 'text-xs'
                              }`}
                            >
                              {entry.rawText || 'Ingredients needed — see school timetable'}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {todayData.regularOccs.length === 0 ? (
                    <div className="px-5 py-6 text-stone-500 dark:text-stone-400 flex items-center justify-between gap-3">
                      <p className={isLarge ? 'text-base' : 'text-sm'}>
                        {todayData.holidayOccs.length > 0 ||
                        todayData.officialBankHolTitle ||
                        todayPeGroup ||
                        todayExtras.ingredients.length > 0
                          ? 'No other events scheduled for today.'
                          : 'Nothing scheduled for today — clear day ahead.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => onAddEvent({ date: todayISO })}
                        className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-brand-800 dark:text-gold-400 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] transition-colors whitespace-nowrap"
                      >
                        + Add event
                      </button>
                    </div>
                  ) : (
                    <ul className="divide-y divide-[#ECE6D6] dark:divide-[#223250] mt-1">
                      {todayData.regularOccs.map((occ) => {
                        const cat = CATEGORY_MAP[occ.event.category] || CATEGORY_MAP.other;
                        const isBirthday = occ.event.category === 'birthday';
                        const isDayOff = isWorkRotaDayOff(occ.event);
                        const isStarred = isWorkRotaStarred(occ.event);
                        const hasResolvedMembers = occ.event.memberIds.some((id) => profileMap.has(id));
                        const primaryPerson =
                          occ.event.memberIds.length > 0
                            ? profileMap.get(occ.event.memberIds[0])?.name
                            : undefined;
                        const title = isWorkRotaEvent(occ.event)
                          ? formatWorkRotaDisplayTitle(occ.event, primaryPerson, {
                              includePerson: !hasResolvedMembers,
                            })
                          : getEventTitle(occ.event);
                        return (
                          <li key={occ.occurrenceKey}>
                            <button
                              type="button"
                              onClick={() => onEditEvent(occ.event)}
                              className={`w-full min-h-[54px] px-4 sm:px-5 py-3 text-left flex items-start gap-3.5 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors ${
                                isDayOff ? 'opacity-75' : ''
                              }`}
                            >
                              {/* Time column */}
                              <div
                                className={`shrink-0 tabular-nums font-semibold pt-0.5 ${
                                  isLarge ? 'w-20 text-base' : 'w-16 text-sm'
                                } ${
                                  isDayOff || occ.event.allDay
                                    ? 'text-stone-400 dark:text-stone-500'
                                    : 'text-brand-800 dark:text-gold-400'
                                }`}
                              >
                                {isDayOff
                                  ? 'Day off'
                                  : occ.event.allDay || !occ.event.startTime
                                    ? 'All day'
                                    : occ.event.startTime}
                                {!occ.event.allDay && occ.event.endTime && (
                                  <span className="block text-[11px] font-normal text-stone-400 dark:text-stone-500">
                                    {occ.event.endTime}
                                  </span>
                                )}
                              </div>

                              {/* Leading Avatar or Category Marker */}
                              <div className="shrink-0 flex items-center">
                                {hasResolvedMembers ? (
                                  <MemberAvatarStack
                                    memberIds={occ.event.memberIds}
                                    profileMap={profileMap}
                                    size={isLarge ? 'lg' : 'md'}
                                    max={2}
                                  />
                                ) : isBirthday ? (
                                  <Cake
                                    className={`${
                                      isLarge ? 'w-5 h-5' : 'w-4 h-4'
                                    } text-fuchsia-700 dark:text-fuchsia-400`}
                                  />
                                ) : (
                                  <span
                                    className={`block rounded-full ${
                                      isLarge ? 'w-3 h-3' : 'w-2.5 h-2.5'
                                    } ${
                                      isDayOff ? 'bg-stone-300 dark:bg-stone-600' : cat.dotClass
                                    }`}
                                  />
                                )}
                              </div>

                              {/* Event details */}
                              <div className="min-w-0 flex-1">
                                <div
                                  className={`leading-snug flex flex-wrap items-center gap-x-2 gap-y-1 ${
                                    isDayOff
                                      ? 'font-medium text-stone-500 dark:text-stone-400'
                                      : 'font-semibold text-stone-900 dark:text-stone-50'
                                  } ${isLarge ? 'text-lg sm:text-xl' : 'text-sm sm:text-base'}`}
                                >
                                  <span>{title}</span>
                                  {isStarred && (
                                    <Star
                                      className="w-4 h-4 text-amber-500 fill-amber-400 shrink-0"
                                      aria-label="Updated shift"
                                    />
                                  )}
                                  {isBirthday && occ.turningAge !== null && (
                                    <span className="font-normal text-fuchsia-700 dark:text-fuchsia-300">
                                      {' '}
                                      · Turns {occ.turningAge}
                                    </span>
                                  )}
                                </div>
                                {(occ.event.location || occ.event.clinician || occ.event.childcareNeeded) && (
                                  <p
                                    className={`mt-0.5 text-stone-500 dark:text-stone-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 ${
                                      isLarge ? 'text-sm' : 'text-xs'
                                    }`}
                                  >
                                    {occ.event.location && (
                                      <span className="inline-flex items-center gap-1 min-w-0">
                                        <MapPin className="w-3.5 h-3.5 shrink-0 opacity-75" />
                                        <span className="truncate">{occ.event.location}</span>
                                      </span>
                                    )}
                                    {occ.event.clinician && (
                                      <span>· {occ.event.clinician}</span>
                                    )}
                                    {occ.event.childcareNeeded && (
                                      <span className="text-amber-800 dark:text-amber-300 font-medium">
                                        · Childcare needed
                                      </span>
                                    )}
                                  </p>
                                )}
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                {/* Today's due & overdue reminders */}
                <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shrink-0">
                  <div className="px-4 sm:px-5 py-3 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2 bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80">
                    <h2
                      className={`font-display font-bold text-brand-900 dark:text-white ${
                        isLarge ? 'text-lg sm:text-xl' : 'text-base sm:text-lg'
                      }`}
                    >
                      To remember today
                    </h2>
                    <span className="text-xs sm:text-sm text-stone-500 dark:text-stone-400 tabular-nums">
                      {todayData.dueOrOverdue.length === 0
                        ? 'All caught up'
                        : `${todayData.dueOrOverdue.length} due`}
                    </span>
                  </div>

                  {todayData.dueOrOverdue.length === 0 ? (
                    <p
                      className={`px-5 py-5 text-stone-500 dark:text-stone-400 ${
                        isLarge ? 'text-base' : 'text-sm'
                      }`}
                    >
                      No reminders due today.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                      {todayData.dueOrOverdue.map((rem) => {
                        const isOverdue = rem.dueDate < todayISO;
                        const dayOff = schoolDayOffByRemId.get(rem.id) ?? null;
                        const repeatLabel =
                          rem.recurrence && rem.recurrence !== 'none'
                            ? formatRecurrenceSummary(
                                rem.recurrence,
                                rem.recurrenceConfig,
                                rem.recurrenceCompleted
                              )
                            : '';
                        const busy = togglingRemId === rem.id;
                        return (
                          <li key={rem.id}>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleCheckReminder(rem)}
                              className="w-full min-h-[54px] px-4 sm:px-5 py-3 text-left flex items-center gap-3.5 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors disabled:opacity-60"
                            >
                              <span
                                aria-hidden="true"
                                className={`shrink-0 rounded-lg border-2 flex items-center justify-center transition-colors ${
                                  isLarge ? 'w-7 h-7' : 'w-6 h-6'
                                } ${
                                  busy
                                    ? 'bg-gold-400 border-gold-400 text-brand-950'
                                    : isOverdue
                                      ? 'border-rose-500 dark:border-rose-400'
                                      : 'border-brand-700/45 dark:border-gold-400/60'
                                }`}
                              >
                                {busy && <Check className="w-4 h-4 stroke-[3]" />}
                              </span>
                              {rem.memberIds.some((id) => profileMap.has(id)) && (
                                <MemberAvatarStack
                                  memberIds={rem.memberIds}
                                  profileMap={profileMap}
                                  size={isLarge ? 'md' : 'sm'}
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <div
                                  className={`font-semibold text-stone-900 dark:text-stone-50 leading-snug flex flex-wrap items-center gap-x-2 gap-y-1 ${
                                    isLarge ? 'text-lg' : 'text-sm sm:text-base'
                                  }`}
                                >
                                  {rem.topic === 'pet' && !rem.memberIds.some((id) => profileMap.has(id)) && (
                                    <PawPrint className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                                  )}
                                  <span>{rem.title}</span>
                                </div>
                                <p
                                  className={`mt-0.5 flex flex-wrap items-center gap-x-2 ${
                                    isLarge ? 'text-sm' : 'text-xs'
                                  }`}
                                >
                                  <span
                                    className={
                                      isOverdue
                                        ? 'text-rose-700 dark:text-rose-400 font-semibold tabular-nums'
                                        : 'text-gold-700 dark:text-gold-400 font-medium'
                                    }
                                  >
                                    {isOverdue
                                      ? `Overdue · ${formatShortDate(rem.dueDate)} (${Math.abs(
                                          diffDaysISO(todayISO, rem.dueDate)
                                        )}d)`
                                      : 'Due today'}
                                  </span>
                                  {repeatLabel && (
                                    <span className="text-stone-500 dark:text-stone-400">
                                      · {repeatLabel}
                                    </span>
                                  )}
                                  {dayOff && (
                                    <span className="text-amber-800 dark:text-amber-300 font-medium">
                                      · Off school ({dayOff.title})
                                    </span>
                                  )}
                                </p>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </div>

              {/* RIGHT COLUMN: Next 7 Days + Pinned Checklist */}
              <div className="md:col-span-5 min-h-0 flex flex-col gap-3.5 sm:gap-4 md:overflow-y-auto pr-0.5">
                {/* Next 7 Days */}
                <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shrink-0">
                  <div className="px-4 sm:px-5 py-3 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2 bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80">
                    <h2
                      className={`font-display font-bold text-brand-900 dark:text-white flex items-center gap-2 ${
                        isLarge ? 'text-lg sm:text-xl' : 'text-base sm:text-lg'
                      }`}
                    >
                      <Clock className="w-4 h-4 text-gold-600 dark:text-gold-400 shrink-0" />
                      Next 7 days
                    </h2>
                    <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                      {next7Days.length} {next7Days.length === 1 ? 'day' : 'days'}
                    </span>
                  </div>

                  {next7Days.length === 0 ? (
                    <p
                      className={`px-5 py-6 text-stone-500 dark:text-stone-400 ${
                        isLarge ? 'text-base' : 'text-sm'
                      }`}
                    >
                      Quiet week ahead — nothing else logged in the next 7 days.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                      {next7Days.map((group) => (
                        <div key={group.iso} className="px-4 sm:px-5 py-2.5 space-y-1.5">
                          <p
                            className={`font-display font-bold text-brand-800 dark:text-gold-400 tabular-nums ${
                              isLarge ? 'text-sm' : 'text-xs'
                            }`}
                          >
                            {group.label}
                          </p>
                          <div className="space-y-1">
                            {group.officialBankHol && (
                              <div
                                className={`px-2.5 py-1 rounded-lg font-medium ${CATEGORY_MAP.bank_holiday.bandClass} ${
                                  isLarge ? 'text-sm' : 'text-xs'
                                }`}
                              >
                                {group.officialBankHol} · Bank holiday
                              </div>
                            )}
                            {group.occs.map((occ) => {
                              const cat = CATEGORY_MAP[occ.event.category] || CATEGORY_MAP.other;
                              const isBirthday = occ.event.category === 'birthday';
                              const isHol = HOLIDAY_CATS.has(occ.event.category);
                              const isDayOff = isWorkRotaDayOff(occ.event);
                              const isStarred = isWorkRotaStarred(occ.event);
                              const hasResolvedMembers = occ.event.memberIds.some((id) =>
                                profileMap.has(id)
                              );
                              const primaryPerson =
                                occ.event.memberIds.length > 0
                                  ? profileMap.get(occ.event.memberIds[0])?.name
                                  : undefined;
                              const title = isWorkRotaEvent(occ.event)
                                ? formatWorkRotaDisplayTitle(occ.event, primaryPerson, {
                                    includePerson: !hasResolvedMembers,
                                  })
                                : getEventTitle(occ.event);
                              if (isHol) {
                                return (
                                  <button
                                    key={occ.occurrenceKey}
                                    type="button"
                                    onClick={() => onEditEvent(occ.event)}
                                    className={`w-full px-2.5 py-1.5 rounded-lg text-left font-medium hover:opacity-90 transition-opacity flex items-center justify-between gap-2 ${cat.bandClass} ${
                                      isLarge ? 'text-sm' : 'text-xs'
                                    }`}
                                  >
                                    <span className="truncate">{title}</span>
                                    <MemberAvatarStack
                                      memberIds={occ.event.memberIds}
                                      profileMap={profileMap}
                                      size="xs"
                                    />
                                  </button>
                                );
                              }
                              return (
                                <button
                                  key={occ.occurrenceKey}
                                  type="button"
                                  onClick={() => onEditEvent(occ.event)}
                                  className={`w-full min-h-[36px] py-1 px-1.5 -mx-1.5 rounded-lg text-left flex items-center gap-2.5 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] transition-colors ${
                                    isLarge ? 'text-base' : 'text-sm'
                                  }`}
                                >
                                  {hasResolvedMembers ? (
                                    <MemberAvatarStack
                                      memberIds={occ.event.memberIds}
                                      profileMap={profileMap}
                                      size={isLarge ? 'md' : 'sm'}
                                      max={2}
                                    />
                                  ) : isBirthday ? (
                                    <Cake className="w-3.5 h-3.5 text-fuchsia-700 dark:text-fuchsia-400 shrink-0" />
                                  ) : (
                                    <span
                                      className={`w-2 h-2 rounded-full shrink-0 ${
                                        isDayOff ? 'bg-stone-300 dark:bg-stone-600' : cat.dotClass
                                      }`}
                                    />
                                  )}
                                  {!occ.event.allDay && occ.event.startTime && (
                                    <span className="text-xs font-semibold text-stone-500 dark:text-stone-400 tabular-nums shrink-0">
                                      {occ.event.startTime}
                                    </span>
                                  )}
                                  <span
                                    className={`min-w-0 flex-1 flex items-center gap-1.5 ${
                                      isDayOff
                                        ? 'text-stone-500 dark:text-stone-400 font-normal'
                                        : 'text-stone-800 dark:text-stone-100 font-medium'
                                    }`}
                                  >
                                    <span className="truncate">
                                      {title}
                                      {isBirthday && occ.turningAge !== null && (
                                        <span className="font-normal text-fuchsia-700 dark:text-fuchsia-300">
                                          {' '}
                                          · {occ.turningAge}
                                        </span>
                                      )}
                                    </span>
                                    {isStarred && (
                                      <Star
                                        className="w-3 h-3 shrink-0 text-amber-500 fill-amber-400"
                                        aria-label="Updated shift"
                                      />
                                    )}
                                  </span>
                                </button>
                              );
                            })}
                            {(() => {
                              const groupPe = group.groupPe;
                              return (
                                <>
                                  {groupPe.peGroup &&
                                    (groupPe.peGroup.peReminders.length > 0 ? (
                                      <button
                                        type="button"
                                        disabled={Boolean(togglingRemId)}
                                        onClick={() =>
                                          void handleCompletePeGroup(groupPe.peGroup!.peReminders)
                                        }
                                        className={`w-full text-left px-2 py-1 rounded-lg bg-emerald-50/90 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/55 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200 font-medium flex items-center gap-2 transition-colors disabled:opacity-60 ${
                                          isLarge ? 'text-sm' : 'text-xs'
                                        }`}
                                      >
                                        <span className="w-3.5 h-3.5 rounded border border-emerald-700/60 dark:border-emerald-400/70 shrink-0" />
                                        {groupPe.peGroup.childIds.some((id) => profileMap.has(id)) ? (
                                          <MemberAvatarStack
                                            memberIds={groupPe.peGroup.childIds}
                                            profileMap={profileMap}
                                            size={isLarge ? 'sm' : 'xs'}
                                            ringClassName="ring-2 ring-emerald-50 dark:ring-[#152036]"
                                          />
                                        ) : (
                                          <Shirt className="w-3.5 h-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                                        )}
                                        <span className="truncate" title={groupPe.peGroup.label}>
                                          {groupPe.peGroup.childIds.length > 0
                                            ? 'PE kit'
                                            : groupPe.peGroup.label}
                                        </span>
                                      </button>
                                    ) : (
                                      <div
                                        className={`px-2 py-1 rounded-lg bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200 font-medium flex items-center gap-2 ${
                                          isLarge ? 'text-sm' : 'text-xs'
                                        }`}
                                      >
                                        {groupPe.peGroup.childIds.some((id) => profileMap.has(id)) ? (
                                          <MemberAvatarStack
                                            memberIds={groupPe.peGroup.childIds}
                                            profileMap={profileMap}
                                            size={isLarge ? 'sm' : 'xs'}
                                            ringClassName="ring-2 ring-emerald-50 dark:ring-[#152036]"
                                          />
                                        ) : (
                                          <Shirt className="w-3.5 h-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                                        )}
                                        <span className="truncate" title={groupPe.peGroup.label}>
                                          {groupPe.peGroup.childIds.length > 0
                                            ? 'PE kit'
                                            : groupPe.peGroup.label}
                                        </span>
                                      </div>
                                    ))}
                                  {group.extras.ingredients.map((entry) => (
                                    <div
                                      key={`${entry.timetableId}-${entry.lessonId}`}
                                      className={`px-2 py-1 rounded-lg bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 text-amber-950 dark:text-amber-100 flex items-center gap-1.5 ${
                                        isLarge ? 'text-sm' : 'text-xs'
                                      }`}
                                    >
                                      <MemberAvatar
                                        profile={profileMap.get(entry.childId)}
                                        name={entry.childName}
                                        size={isLarge ? 'sm' : 'xs'}
                                        ariaHidden={false}
                                        title={entry.childName}
                                      />
                                      <span className="min-w-0 truncate" title={`Ingredients · ${entry.childName}`}>
                                        <span className="font-semibold">
                                          {profileMap.has(entry.childId)
                                            ? 'Ingredients'
                                            : `Ingredients · ${entry.childName}`}
                                        </span>
                                        {entry.items.length > 0
                                          ? ` · ${entry.items.slice(0, 3).join(', ')}${entry.items.length > 3 ? ` +${entry.items.length - 3}` : ''}`
                                          : entry.rawText
                                            ? ` · ${entry.rawText}`
                                            : ''}
                                      </span>
                                    </div>
                                  ))}
                                  {groupPe.otherReminders.map((rem) => {
                                    const dayOff = schoolDayOffByRemId.get(rem.id) ?? null;
                                    const hasMembers = rem.memberIds.some((id) => profileMap.has(id));
                                    return (
                                      <button
                                        key={rem.id}
                                        type="button"
                                        disabled={togglingRemId === rem.id}
                                        onClick={() => void handleCheckReminder(rem)}
                                        className={`w-full min-h-[36px] py-1 px-1.5 -mx-1.5 rounded-lg text-left flex items-center gap-2 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] transition-colors text-stone-700 dark:text-stone-300 ${
                                          isLarge ? 'text-sm' : 'text-xs sm:text-sm'
                                        }`}
                                      >
                                        <span className="w-4 h-4 rounded border border-gold-600/60 dark:border-gold-400/60 shrink-0" />
                                        {hasMembers ? (
                                          <MemberAvatarStack
                                            memberIds={rem.memberIds}
                                            profileMap={profileMap}
                                            size={isLarge ? 'sm' : 'xs'}
                                          />
                                        ) : rem.topic === 'pet' ? (
                                          <PawPrint className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
                                        ) : null}
                                        <span className="min-w-0 flex-1 flex items-center gap-1.5">
                                          <span className="truncate">{rem.title}</span>
                                          {dayOff && (
                                            <span className="text-amber-800 dark:text-amber-300 shrink-0">
                                              · Off school
                                            </span>
                                          )}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </>
                              );
                            })()}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Pinned notes / household reminders */}
                {pinnedReminders.length > 0 && (
                  <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shrink-0">
                    <div className="px-4 sm:px-5 py-3 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2 bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80">
                      <h2
                        className={`font-display font-bold text-brand-900 dark:text-white flex items-center gap-2 ${
                          isLarge ? 'text-lg' : 'text-base'
                        }`}
                      >
                        <Pin className="w-4 h-4 text-gold-600 dark:text-gold-400 shrink-0" />
                        Pinned reminders
                      </h2>
                      <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        {pinnedReminders.length}
                      </span>
                    </div>
                    <ul className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                      {pinnedReminders.map((rem) => {
                        const busy = togglingRemId === rem.id;
                        return (
                          <li key={rem.id}>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleCheckReminder(rem)}
                              className="w-full min-h-[46px] px-4 sm:px-5 py-2.5 text-left flex items-center gap-3 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors disabled:opacity-60"
                            >
                              <span
                                aria-hidden="true"
                                className={`w-5 h-5 rounded-md border-2 shrink-0 flex items-center justify-center ${
                                  busy
                                    ? 'bg-gold-400 border-gold-400 text-brand-950'
                                    : 'border-brand-700/40 dark:border-gold-400/60'
                                }`}
                              >
                                {busy && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                              </span>
                              {rem.memberIds.some((id) => profileMap.has(id)) && (
                                <MemberAvatarStack
                                  memberIds={rem.memberIds}
                                  profileMap={profileMap}
                                  size={isLarge ? 'md' : 'sm'}
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <div
                                  className={`font-medium text-stone-800 dark:text-stone-100 flex items-center gap-2 min-w-0 ${
                                    isLarge ? 'text-base' : 'text-sm'
                                  }`}
                                >
                                  <span className="truncate">{rem.title}</span>
                                </div>
                                {rem.dueDate && (
                                  <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                                    Due {formatShortDate(rem.dueDate)}
                                  </p>
                                )}
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}
              </div>
            </div>
          ) : (
            /* MONTH BOARD VIEW */
            <div className="flex-1 min-h-0 flex flex-col gap-3">
              {/* Month navigation bar */}
              <div className="shrink-0 flex items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => stepMonth(-1)}
                    aria-label="Previous month"
                    className="min-h-[40px] min-w-[40px] rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-white dark:bg-[#152036] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] flex items-center justify-center transition-colors"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <h1
                    className={`font-display font-bold text-brand-900 dark:text-white px-2 ${
                      isLarge ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl'
                    }`}
                  >
                    {getMonthLabel(monthCursor.year, monthCursor.month)}
                  </h1>
                  <button
                    type="button"
                    onClick={() => stepMonth(1)}
                    aria-label="Next month"
                    className="min-h-[40px] min-w-[40px] rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-white dark:bg-[#152036] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] flex items-center justify-center transition-colors"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={jumpToTodayMonth}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-white dark:bg-[#152036] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] text-xs sm:text-sm font-semibold transition-colors"
                >
                  Today
                </button>
              </div>

              <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3.5">
                {/* 7-column month grid */}
                <section className="lg:col-span-8 xl:col-span-9 min-h-0 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden flex flex-col">
                  <div className="grid grid-cols-7 shrink-0 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B]">
                    {WEEKDAYS.map((wd, idx) => (
                      <div
                        key={wd}
                        className={`py-2 text-center text-xs font-semibold tracking-wide ${
                          idx >= 5
                            ? 'text-stone-400 dark:text-stone-500'
                            : 'text-stone-600 dark:text-stone-300'
                        }`}
                      >
                        {wd}
                      </div>
                    ))}
                  </div>
                  <div className="flex-1 min-h-0 grid grid-cols-7 grid-rows-6 divide-x divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                    {monthCells.map((cell) => {
                      const isToday = cell.iso === todayISO;
                      const isSelected = cell.iso === selectedMonthDay;
                      const weekend = isWeekendISO(cell.iso);
                      const bucket = monthBuckets.get(cell.iso);
                      const occs = bucket?.occs || [];
                      const rems = bucket?.rems || [];
                      const cellExtras = monthExtrasMap.get(cell.iso);
                      const cellPe = groupPeKitForDay(rems, cellExtras?.peKit, profileMap);
                      const cellOtherRems = cellPe.otherReminders;
                      const bankHol = bucket?.officialBankHol;
                      const holOcc = occs.find((o) => HOLIDAY_CATS.has(o.event.category));
                      const regularOccs = occs.filter((o) => !HOLIDAY_CATS.has(o.event.category));
                      const lineCap = holOcc || bankHol ? 1 : 2;
                      const totalRegularAndRems =
                        regularOccs.length + cellOtherRems.length + (cellPe.peGroup ? 1 : 0);
                      const extraCount =
                        Math.max(0, totalRegularAndRems - lineCap) +
                        Math.max(0, occs.filter((o) => HOLIDAY_CATS.has(o.event.category)).length - 1);

                      return (
                        <button
                          key={cell.iso}
                          type="button"
                          onClick={() => setSelectedMonthDay(cell.iso)}
                          aria-pressed={isSelected}
                          aria-label={formatDayHeading(cell.iso, todayISO)}
                          className={`min-h-[60px] p-1 sm:p-1.5 text-left flex flex-col gap-0.5 overflow-hidden transition-colors ${
                            isSelected
                              ? 'bg-brand-50/90 dark:bg-brand-950/60 ring-2 ring-inset ring-brand-700 dark:ring-gold-400 z-10'
                              : weekend && cell.inCurrentMonth
                                ? 'bg-[#FFFDF8] dark:bg-[#111A2B] hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45]'
                                : cell.inCurrentMonth
                                  ? 'bg-white dark:bg-[#152036] hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45]'
                                  : 'bg-[#FDFBF5]/60 dark:bg-[#0D1422] hover:bg-[#F4EFE0]/70 dark:hover:bg-[#152036]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 shrink-0">
                            <span
                              className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs tabular-nums ${
                                isToday
                                  ? 'bg-brand-700 dark:bg-gold-400 text-white dark:text-brand-950 font-extrabold'
                                  : isSelected
                                    ? 'text-brand-900 dark:text-gold-400 font-bold'
                                    : cell.inCurrentMonth
                                      ? 'text-stone-800 dark:text-stone-100 font-semibold'
                                      : 'text-stone-400 dark:text-stone-600'
                              }`}
                            >
                              {cell.dayNumber}
                            </span>
                            {occs.some((o) => o.event.childcareNeeded) && (
                              <span
                                title="Childcare cover needed"
                                className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                              />
                            )}
                          </div>

                          {/* Compact holiday ribbon inside cell */}
                          {(bankHol || holOcc) && (
                            <span
                              className={`block truncate rounded px-1 py-0.5 text-[10px] leading-none font-medium shrink-0 ${
                                holOcc
                                  ? (CATEGORY_MAP[holOcc.event.category] || CATEGORY_MAP.school_holiday)
                                      .bandClass
                                  : CATEGORY_MAP.bank_holiday.bandClass
                              }`}
                            >
                              {holOcc ? holOcc.event.title : bankHol}
                            </span>
                          )}

                          {/* Mobile dot indicators */}
                          {(regularOccs.length > 0 || cellOtherRems.length > 0 || cellPe.peGroup) && (
                            <div className="sm:hidden flex flex-wrap items-center gap-0.5 pt-0.5">
                              {regularOccs.slice(0, 3).map((o) =>
                                o.event.category === 'birthday' ? (
                                  <Cake
                                    key={o.occurrenceKey}
                                    className="w-3 h-3 text-fuchsia-700 dark:text-fuchsia-400"
                                  />
                                ) : (
                                  <span
                                    key={o.occurrenceKey}
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      isWorkRotaDayOff(o.event)
                                        ? 'bg-stone-300 dark:bg-stone-600'
                                        : CATEGORY_MAP[o.event.category]?.dotClass || 'bg-stone-400'
                                    }`}
                                  />
                                )
                              )}
                              {cellOtherRems.slice(0, Math.max(0, 3 - regularOccs.length)).map((r) => (
                                <span
                                  key={r.id}
                                  className="w-1.5 h-1.5 rounded-full bg-gold-500"
                                />
                              ))}
                              {cellPe.peGroup &&
                                regularOccs.length + cellOtherRems.length < 3 && (
                                  <Shirt
                                    className="w-2.5 h-2.5 text-emerald-700 dark:text-emerald-400"
                                    aria-label={cellPe.peGroup.label}
                                  />
                                )}
                            </div>
                          )}

                          {/* Tablet / Echo Show crisp text lines */}
                          <div className="hidden sm:flex flex-col gap-0.5 min-w-0 flex-1 overflow-hidden">
                            {regularOccs.slice(0, lineCap).map((o) => {
                              const isBirthday = o.event.category === 'birthday';
                              const isDayOff = isWorkRotaDayOff(o.event);
                              const isStarred = isWorkRotaStarred(o.event);
                              const cat = CATEGORY_MAP[o.event.category] || CATEGORY_MAP.other;
                              return (
                                <div
                                  key={o.occurrenceKey}
                                  className={`flex items-center gap-1 min-w-0 leading-tight ${
                                    isDayOff
                                      ? 'text-stone-400 dark:text-stone-500'
                                      : 'text-stone-800 dark:text-stone-100'
                                  } ${isLarge ? 'text-xs' : 'text-[11px]'}`}
                                >
                                  {isBirthday ? (
                                    <Cake className="w-3 h-3 text-fuchsia-700 dark:text-fuchsia-400 shrink-0" />
                                  ) : (
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                        isDayOff ? 'bg-stone-300 dark:bg-stone-600' : cat.dotClass
                                      }`}
                                    />
                                  )}
                                  <span className="truncate">
                                    {!o.event.allDay && o.event.startTime
                                      ? `${o.event.startTime} `
                                      : ''}
                                    {getCompactBoardTitle(o.event)}
                                  </span>
                                  {isStarred && (
                                    <Star
                                      className="w-2.5 h-2.5 shrink-0 text-amber-500 fill-amber-400"
                                      aria-label="Updated shift"
                                    />
                                  )}
                                </div>
                              );
                            })}
                            {regularOccs.length < lineCap &&
                              cellOtherRems.slice(0, lineCap - regularOccs.length).map((r) => {
                                const names = getAssignedNames(r.memberIds);
                                return (
                                  <div
                                    key={r.id}
                                    className="flex items-center gap-1 min-w-0 text-[10px] leading-tight text-stone-600 dark:text-stone-400 italic"
                                  >
                                    <span className="w-1.5 h-1.5 rounded-full bg-gold-500 shrink-0" />
                                    <span className="truncate">
                                      {names ? `${r.title} · ${names}` : r.title}
                                    </span>
                                  </div>
                                );
                              })}
                            {cellPe.peGroup &&
                              regularOccs.length + cellOtherRems.length < lineCap && (
                                <div className="flex items-center gap-1 min-w-0 text-[10px] leading-tight text-emerald-800 dark:text-emerald-300 font-medium">
                                  <Shirt className="w-2.5 h-2.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                                  <span className="truncate">{cellPe.peGroup.label}</span>
                                </div>
                              )}
                            {extraCount > 0 && (
                              <span className="text-[10px] font-medium text-stone-500 dark:text-stone-400 tabular-nums">
                                +{extraCount} more
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Day detail panel */}
                <aside className="lg:col-span-4 xl:col-span-3 min-h-0 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden flex flex-col">
                  <div className="px-4 py-3 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2 bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80 shrink-0">
                    <div className="min-w-0">
                      <h2
                        className={`font-display font-bold text-brand-900 dark:text-white truncate ${
                          isLarge ? 'text-lg' : 'text-base'
                        }`}
                      >
                        {formatDayHeading(selectedMonthDay, todayISO)}
                      </h2>
                      <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        {selectedDayBucket.occs.length +
                          selectedDayGrouped.otherReminders.length +
                          (selectedDayBucket.officialBankHol ? 1 : 0) +
                          (selectedDayGrouped.peGroup ? 1 : 0) +
                          selectedDayExtras.ingredients.length}{' '}
                        items
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onAddEvent({ date: selectedMonthDay })}
                      className="min-h-[38px] px-3 rounded-xl text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 inline-flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>

                  <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2">
                    {selectedDayBucket.officialBankHol && (
                      <div
                        className={`px-3 py-2 rounded-xl text-sm font-medium ${CATEGORY_MAP.bank_holiday.bandClass}`}
                      >
                        {selectedDayBucket.officialBankHol} · UK bank holiday
                      </div>
                    )}

                    {selectedDayGrouped.peGroup &&
                      (selectedDayGrouped.peGroup.peReminders.length > 0 ? (
                        <button
                          type="button"
                          disabled={Boolean(togglingRemId)}
                          onClick={() =>
                            void handleCompletePeGroup(selectedDayGrouped.peGroup!.peReminders)
                          }
                          className="w-full text-left px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/90 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/55 text-emerald-900 dark:text-emerald-200 text-sm font-medium flex items-center gap-2.5 transition-colors disabled:opacity-60"
                        >
                          <span className="w-4 h-4 rounded border-2 border-emerald-700/60 dark:border-emerald-400/70 shrink-0" />
                          {selectedDayGrouped.peGroup.childIds.some((id) => profileMap.has(id)) ? (
                            <MemberAvatarStack
                              memberIds={selectedDayGrouped.peGroup.childIds}
                              profileMap={profileMap}
                              size="sm"
                              ringClassName="ring-2 ring-emerald-50 dark:ring-[#152036]"
                            />
                          ) : (
                            <Shirt className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                          )}
                          <span className="truncate" title={selectedDayGrouped.peGroup.label}>
                            {selectedDayGrouped.peGroup.childIds.length > 0
                              ? 'PE kit'
                              : selectedDayGrouped.peGroup.label}
                          </span>
                        </button>
                      ) : (
                        <div className="px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/90 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200 text-sm font-medium flex items-center gap-2.5">
                          {selectedDayGrouped.peGroup.childIds.some((id) => profileMap.has(id)) ? (
                            <MemberAvatarStack
                              memberIds={selectedDayGrouped.peGroup.childIds}
                              profileMap={profileMap}
                              size="sm"
                              ringClassName="ring-2 ring-emerald-50 dark:ring-[#152036]"
                            />
                          ) : (
                            <Shirt className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                          )}
                          <span className="truncate" title={selectedDayGrouped.peGroup.label}>
                            {selectedDayGrouped.peGroup.childIds.length > 0
                              ? 'PE kit'
                              : selectedDayGrouped.peGroup.label}
                          </span>
                        </div>
                      ))}

                    {selectedDayExtras.ingredients.map((entry) => (
                      <div
                        key={`${entry.timetableId}-${entry.lessonId}`}
                        className="px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/30 text-amber-950 dark:text-amber-100 text-sm"
                      >
                        <div className="font-semibold flex items-center gap-2">
                          <MemberAvatar
                            profile={profileMap.get(entry.childId)}
                            name={entry.childName}
                            size="sm"
                            ariaHidden={false}
                            title={entry.childName}
                          />
                          <span
                            className="truncate"
                            title={`Ingredients · ${entry.childName} · ${entry.subject}`}
                          >
                            {profileMap.has(entry.childId)
                              ? `Ingredients · ${entry.subject}`
                              : `Ingredients · ${entry.childName} · ${entry.subject}`}
                          </span>
                        </div>
                        <p className="mt-1 pl-8 text-xs text-amber-900/90 dark:text-amber-200/90 leading-snug">
                          {entry.items.length > 0
                            ? entry.items.join(' · ')
                            : entry.rawText || 'See school timetable'}
                        </p>
                      </div>
                    ))}

                    {selectedDayBucket.occs.length === 0 &&
                    selectedDayGrouped.otherReminders.length === 0 &&
                    !selectedDayBucket.officialBankHol &&
                    !selectedDayGrouped.peGroup &&
                    selectedDayExtras.ingredients.length === 0 ? (
                      <p className="py-8 text-center text-sm text-stone-500 dark:text-stone-400">
                        Nothing scheduled for this day.
                      </p>
                    ) : (
                      <>
                        {selectedDayBucket.occs.map((occ) => {
                          const cat = CATEGORY_MAP[occ.event.category] || CATEGORY_MAP.other;
                          const isBirthday = occ.event.category === 'birthday';
                          const isDayOff = isWorkRotaDayOff(occ.event);
                          const isStarred = isWorkRotaStarred(occ.event);
                          const hasResolvedMembers = occ.event.memberIds.some((id) =>
                            profileMap.has(id)
                          );
                          const primaryPerson =
                            occ.event.memberIds.length > 0
                              ? profileMap.get(occ.event.memberIds[0])?.name
                              : undefined;
                          const title = isWorkRotaEvent(occ.event)
                            ? formatWorkRotaDisplayTitle(occ.event, primaryPerson, {
                                includePerson: !hasResolvedMembers,
                              })
                            : getEventTitle(occ.event);
                          return (
                            <button
                              key={occ.occurrenceKey}
                              type="button"
                              onClick={() => onEditEvent(occ.event)}
                              className={`w-full min-h-[48px] p-3 rounded-xl border border-[#ECE6D6] dark:border-[#223250] hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] text-left flex items-center gap-3 transition-colors ${
                                isDayOff ? 'opacity-80' : ''
                              }`}
                            >
                              {hasResolvedMembers ? (
                                <MemberAvatarStack
                                  memberIds={occ.event.memberIds}
                                  profileMap={profileMap}
                                  size="md"
                                  max={2}
                                />
                              ) : isBirthday ? (
                                <Cake className="w-4 h-4 text-fuchsia-700 dark:text-fuchsia-400 shrink-0" />
                              ) : (
                                <span
                                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                                    isDayOff ? 'bg-stone-300 dark:bg-stone-600' : cat.dotClass
                                  }`}
                                />
                              )}
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`truncate ${
                                      isDayOff
                                        ? 'font-medium text-stone-500 dark:text-stone-400'
                                        : 'font-semibold text-stone-900 dark:text-stone-50'
                                    } ${isLarge ? 'text-base' : 'text-sm'}`}
                                  >
                                    {title}
                                    {isBirthday && occ.turningAge !== null
                                      ? ` · Turns ${occ.turningAge}`
                                      : ''}
                                  </span>
                                  {isStarred && (
                                    <Star
                                      className="w-3.5 h-3.5 shrink-0 text-amber-500 fill-amber-400"
                                      aria-label="Updated shift"
                                    />
                                  )}
                                </div>
                                <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums truncate">
                                  {isDayOff
                                    ? 'Day off'
                                    : occ.event.allDay || !occ.event.startTime
                                      ? occ.startDate === occ.endDate
                                        ? 'All day'
                                        : formatDateRange(occ.startDate, occ.endDate)
                                      : occ.event.endTime
                                        ? `${occ.event.startTime}–${occ.event.endTime}`
                                        : occ.event.startTime}
                                  {occ.event.location ? ` · ${occ.event.location}` : ''}
                                </p>
                              </div>
                            </button>
                          );
                        })}

                        {selectedDayGrouped.otherReminders.map((rem) => {
                          const dayOff = schoolDayOffByRemId.get(rem.id) ?? null;
                          return (
                            <button
                              key={rem.id}
                              type="button"
                              disabled={togglingRemId === rem.id}
                              onClick={() => void handleCheckReminder(rem)}
                              className="w-full min-h-[46px] p-3 rounded-xl border border-[#ECE6D6] dark:border-[#223250] hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] text-left flex items-center gap-2.5 transition-colors"
                            >
                              <span className="w-5 h-5 rounded-md border-2 border-gold-600/60 dark:border-gold-400/60 shrink-0" />
                              {rem.memberIds.some((id) => profileMap.has(id)) && (
                                <MemberAvatarStack
                                  memberIds={rem.memberIds}
                                  profileMap={profileMap}
                                  size="sm"
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <div
                                  className={`font-medium text-stone-800 dark:text-stone-100 truncate ${
                                    isLarge ? 'text-base' : 'text-sm'
                                  }`}
                                >
                                  {rem.title}
                                </div>
                                {dayOff && (
                                  <p className="text-xs text-amber-800 dark:text-amber-300">
                                    Off school · {dayOff.title}
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </>
                    )}
                  </div>
                </aside>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
