import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BellPlus,
  BookmarkCheck,
  Briefcase,
  Cake,
  CalendarDays,
  CalendarPlus,
  Check,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Eye,
  EyeOff,
  GraduationCap,
  LayoutGrid,
  MapPin,
  Maximize2,
  Minimize2,
  Moon,
  PawPrint,
  Pin,
  Plus,
  Shirt,
  SlidersHorizontal,
  Star,
  Stethoscope,
  Sun,
  Trash2,
  Type,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { CATEGORY_MAP, formatBirthdayDisplayTitle, isBirthdayCategory } from '../data/categories';
import {
  AUTO_DISPLAY_STORAGE_KEY,
  DISPLAY_PRESET_STORAGE_KEY,
  type DisplayPreset,
  type EventCategory,
  type ExpandedEventOccurrence,
  type FamilyEvent,
  type ReminderNote,
  type ReminderTopic,
} from '../types';
import { ErrorBoundary } from './ErrorBoundary';
import { MemberAvatar, MemberAvatarStack } from './MemberAvatar';
import { CachedModeBanner } from './PWAInstallControls';
import { useWakeLock } from '../hooks/useWakeLock';
import {
  addDaysISO,
  diffDaysISO,
  expandEventsInRange,
  formatCountdown,
  formatDateRange,
  formatDayHeading,
  formatShortDate,
  getMondayStartMonthGrid,
  getMonthLabel,
  getNextBirthdayOccurrence,
  isWeekendISO,
  parseISODate,
  toISODate,
} from '../utils/dateUtils';
import {
  buildWeekHolidayLayout,
  isMultiDayHolidayOccurrence,
  type MonthGridCell,
} from '../utils/calendarLayout';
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
  BIN_REMINDER_ID,
  formatBinCollectionTitle,
  getBinCollectionKind,
  isBinCollectionEvent,
} from '../utils/binCollectionUtils';
import { isUKOccasionEvent } from '../utils/ukOccasions';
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
  formatWorkRotaDisplayTitle,
  isWorkRotaDayOff,
  isWorkRotaEvent,
  isWorkRotaStarred,
} from '../utils/workRotaUtils';
import { KitchenBirthdaysPanel } from './kitchen/KitchenBirthdaysPanel';
import { KitchenHospitalPanel } from './kitchen/KitchenHospitalPanel';
import { KitchenRemindersPanel } from './kitchen/KitchenRemindersPanel';
import { KitchenSchoolPanel } from './kitchen/KitchenSchoolPanel';
import { KitchenWorkPanel } from './kitchen/KitchenWorkPanel';
import {
  DISPLAY_AUTONIGHT_STORAGE_KEY,
  DISPLAY_LESSONS_OPEN_STORAGE_KEY,
  DISPLAY_SCALE_STORAGE_KEY,
  DISPLAY_WAKELOCK_STORAGE_KEY,
  filterHolidayForWeekend,
  formatSchoolBreakLabel,
  getPresetDefaultAddCategory,
  getPresetDefaultAddTopic,
  HOLIDAY_CATS,
  readStoredFlag,
  readStoredPreset,
  readStoredScaleForPreset,
  SECTION_TITLES,
  WEEKDAYS,
  type DisplayFocusRequest,
  type KitchenSection,
  type TextScale,
} from './kitchen/kitchenTypes';

export { AUTO_DISPLAY_STORAGE_KEY, DISPLAY_PRESET_STORAGE_KEY };

interface KitchenDisplayViewProps {
  initialPreset?: DisplayPreset | null;
  onExit: () => void;
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
  onAddReminder: (opts?: { date?: string; topic?: ReminderTopic }) => void;
  onEditEvent: (event: FamilyEvent) => void;
}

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

const NAV_ITEMS: Array<{
  id: KitchenSection;
  label: string;
  shortLabel: string;
  icon: typeof CalendarDays;
}> = [
  { id: 'today', label: 'Today', shortLabel: 'Today', icon: CalendarDays },
  { id: 'month', label: 'Month', shortLabel: 'Month', icon: LayoutGrid },
  { id: 'school', label: 'School', shortLabel: 'School', icon: GraduationCap },
  { id: 'work', label: 'Work', shortLabel: 'Work', icon: Briefcase },
  { id: 'hospital', label: 'Hospital', shortLabel: 'Health', icon: Stethoscope },
  { id: 'birthdays', label: 'Birthdays', shortLabel: 'Bdays', icon: Cake },
  { id: 'reminders', label: 'Reminders', shortLabel: 'Notes', icon: BookmarkCheck },
];

function syncPresetQueryParam(preset: DisplayPreset): void {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get('mode') === 'display') {
      url.searchParams.set('preset', preset);
      window.history.replaceState(window.history.state, '', url.toString());
    }
  } catch {
    // ignore history errors in embedded frames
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
  initialPreset,
  onExit,
  onAddEvent,
  onAddReminder,
  onEditEvent,
}: KitchenDisplayViewProps) {
  const {
    household,
    profiles,
    events: allEvents,
    reminders,
    timetables,
    publicBankHolidays,
    theme,
    toggleReminderComplete,
    showToast,
  } = useFamily();
  const events = useMemo(
    () => allEvents.filter((ev) => !ev.isPrivate && !isUKOccasionEvent(ev)),
    [allEvents]
  );

  const [clockBoundary, setClockBoundary] = useState<{ todayISO: string; isNight: boolean }>(() => {
    const d = new Date();
    return { todayISO: toISODate(d), isNight: isNightHour(d) };
  });
  const todayISO = clockBoundary.todayISO;
  const prevTodayRef = useRef(todayISO);

  const [preset, setPreset] = useState<DisplayPreset>(() => readStoredPreset(initialPreset));
  const [activeSection, setActiveSection] = useState<KitchenSection>('today');
  const boardTab = activeSection === 'month' ? 'month' : 'today';
  const [textScale, setTextScale] = useState<TextScale>(() =>
    readStoredScaleForPreset(readStoredPreset(initialPreset))
  );
  const [autoNight, setAutoNight] = useState<boolean>(() =>
    readStoredFlag(DISPLAY_AUTONIGHT_STORAGE_KEY, true)
  );
  const [wakeLockWanted, setWakeLockWanted] = useState<boolean>(() =>
    readStoredFlag(DISPLAY_WAKELOCK_STORAGE_KEY, true)
  );
  const { isSupported: wakeLockSupported, isActive: wakeLockActive } = useWakeLock(wakeLockWanted);

  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<HTMLDivElement | null>(null);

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
  const [displayFocus, setDisplayFocus] = useState<DisplayFocusRequest | null>(null);
  const focusNonceRef = useRef(0);
  const [lessonsOpen, setLessonsOpen] = useState<boolean>(() =>
    readStoredFlag(DISPLAY_LESSONS_OPEN_STORAGE_KEY, false)
  );

  const toggleLessonsOpen = () => {
    setLessonsOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(DISPLAY_LESSONS_OPEN_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const navigateDisplaySection = useCallback(
    (section: KitchenSection, focus?: Omit<DisplayFocusRequest, 'nonce'>) => {
      if (section === 'month' && focus?.dateISO) {
        const d = parseISODate(focus.dateISO);
        setMonthCursor({ year: d.getFullYear(), month: d.getMonth() });
        setSelectedMonthDay(focus.dateISO);
      }
      if (
        focus &&
        (section === 'school' || section === 'work' || section === 'hospital')
      ) {
        focusNonceRef.current += 1;
        setDisplayFocus({ ...focus, nonce: focusNonceRef.current });
      } else {
        setDisplayFocus(null);
      }
      setActiveSection(section);
    },
    []
  );

  const routeOccurrenceToTab = useCallback(
    (occ: ExpandedEventOccurrence, dateISO: string) => {
      const ev = occ.event;
      if (isWorkRotaEvent(ev) || ev.category === 'work') {
        navigateDisplaySection('work', {
          dateISO,
          memberId: ev.memberIds[0],
          eventId: ev.id,
        });
      } else if (ev.category === 'health') {
        navigateDisplaySection('hospital', {
          dateISO,
          memberId: ev.memberIds[0],
          eventId: ev.id,
        });
      } else if (ev.category === 'school_holiday' || ev.category === 'inset') {
        navigateDisplaySection('school', { dateISO });
      } else if (isBirthdayCategory(ev.category)) {
        navigateDisplaySection('birthdays', { dateISO, eventId: ev.id });
      } else {
        navigateDisplaySection('month', { dateISO, eventId: ev.id });
      }
    },
    [navigateDisplaySection]
  );

  useEffect(() => {
    if (!addMenuOpen && !controlsOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(target)) {
        setAddMenuOpen(false);
      }
      if (controlsOpen && controlsRef.current && !controlsRef.current.contains(target)) {
        setControlsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddMenuOpen(false);
        setControlsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [addMenuOpen, controlsOpen]);

  const handleSelectPreset = (next: DisplayPreset) => {
    setPreset(next);
    try {
      localStorage.setItem(DISPLAY_PRESET_STORAGE_KEY, next);
      // Apply preset's natural scale default if user switches presets
      const suggestedScale: TextScale = next === 'show8' ? 'large' : 'normal';
      setTextScale(suggestedScale);
      localStorage.setItem(DISPLAY_SCALE_STORAGE_KEY, suggestedScale);
    } catch {
      // ignore storage errors
    }
    syncPresetQueryParam(next);
  };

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
      (o) =>
        o.startDate <= todayISO &&
        o.endDate >= todayISO &&
        filterHolidayForWeekend(o, todayISO)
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
    const hasBinEvt = regularOccs.some((o) => isBinCollectionEvent(o.event));

    const dueOrOverdueRaw = reminders
      .filter(
        (r) =>
          !r.completed &&
          Boolean(r.dueDate) &&
          r.dueDate <= todayISO &&
          !(hasBinEvt && r.dueDate === todayISO && r.id === BIN_REMINDER_ID)
      )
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

  const todayTimetableGroups = useMemo(() => {
    const weekday = getWeekdayNumber(todayISO);
    if (!weekday || timetables.length === 0) return [];

    return timetables
      .filter((tt) => Boolean(tt.showOnMyDay))
      .map((tt) => {
        const profile = profileMap.get(tt.childId) ?? null;
        const childName = profile?.name ?? (tt.label || 'Child');
        const dayOff = findSchoolDayOffReason(
          todayISO,
          [tt.childId],
          events,
          publicBankHolidays,
          allChildIds
        );
        const weekCode = resolveActiveTimetableWeek(tt, todayISO, events);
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
  }, [todayISO, timetables, events, publicBankHolidays, allChildIds, profileMap]);

  const nextHealth = useMemo(() => {
    const yearOut = addDaysISO(todayISO, 365);
    const upcomingOccs = expandEventsInRange(events, todayISO, yearOut);
    return upcomingOccs.find((o) => o.event.category === 'health') || null;
  }, [events, todayISO]);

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
      weekday: string;
      dayMonth: string;
      officialBankHol: string | null;
      occs: ExpandedEventOccurrence[];
      rems: ReminderNote[];
      extras: TimetableDayExtras;
      groupPe: ReturnType<typeof groupPeKitForDay>;
    }> = [];

    for (let offset = 1; offset <= 7; offset++) {
      const iso = addDaysISO(todayISO, offset);
      // Hide multi-day school holidays from Next 7 days and weekends while keeping INSET & bank holidays
      const occs = weekOccurrences.filter(
        (o) =>
          o.startDate <= iso &&
          o.endDate >= iso &&
          o.event.category !== 'school_holiday' &&
          filterHolidayForWeekend(o, iso)
      );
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
      const hasBinEvt = occs.some((o) => isBinCollectionEvent(o.event));
      const rems = reminders
        .filter(
          (r) => !r.completed && r.dueDate === iso && !(hasBinEvt && r.id === BIN_REMINDER_ID)
        )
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
        const weekday =
          offset === 1 ? 'Tmrw' : d.toLocaleDateString('en-GB', { weekday: 'short' });
        const dayMonth = d.toLocaleDateString('en-GB', {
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
          weekday,
          dayMonth,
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

  const next7DaysRangeLabel = useMemo(() => {
    const startD = parseISODate(addDaysISO(todayISO, 1));
    const endD = parseISODate(addDaysISO(todayISO, 7));
    const startDay = startD.getDate();
    const endFormatted = endD.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    return `${startDay}–${endFormatted}`;
  }, [todayISO]);

  const next7DaysTotalItems = useMemo(
    () =>
      next7Days.reduce(
        (sum, g) =>
          sum +
          g.occs.length +
          (g.officialBankHol ? 1 : 0) +
          (g.groupPe.peGroup ? 1 : 0) +
          g.extras.ingredients.length +
          g.groupPe.otherReminders.length,
        0
      ),
    [next7Days]
  );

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

  const dueReminderBadgeCount = useMemo(
    () => reminders.filter((r) => !r.completed && Boolean(r.dueDate) && r.dueDate <= todayISO).length,
    [reminders, todayISO]
  );

  const upcomingBirthdays30d = useMemo(
    () =>
      events
        .filter((e) => isBirthdayCategory(e.category))
        .map((event) => ({
          event,
          occ: getNextBirthdayOccurrence(event, todayISO),
          title: getEventTitle(event),
        }))
        .filter((item) => item.occ.daysAway <= 30)
        .sort((a, b) => a.occ.daysAway - b.occ.daysAway || a.title.localeCompare(b.title)),
    [events, todayISO, getEventTitle]
  );

  // Month board computations
  const monthCells = useMemo(
    () => getMondayStartMonthGrid(monthCursor.year, monthCursor.month),
    [monthCursor.year, monthCursor.month]
  );

  const { monthBuckets, monthWeeksData } = useMemo(() => {
    const emptyBuckets = new Map<
      string,
      { occs: ExpandedEventOccurrence[]; rems: ReminderNote[]; officialBankHol: string | null }
    >();
    if (boardTab !== 'month' || monthCells.length === 0) {
      return { monthBuckets: emptyBuckets, monthWeeksData: [] };
    }
    const gridStart = monthCells[0].iso;
    const gridEnd = monthCells[monthCells.length - 1].iso;
    const occs = expandEventsInRange(events, gridStart, gridEnd);
    const multiDayHolidays = occs.filter(isMultiDayHolidayOccurrence);
    const map = new Map<
      string,
      { occs: ExpandedEventOccurrence[]; rems: ReminderNote[]; officialBankHol: string | null }
    >();

    for (const cell of monthCells) {
      const dayOccs = occs.filter(
        (o) =>
          o.startDate <= cell.iso &&
          o.endDate >= cell.iso &&
          filterHolidayForWeekend(o, cell.iso)
      );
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
      const hasBinEvt = dayOccs.some((o) => isBinCollectionEvent(o.event));
      const dayRems = reminders
        .filter(
          (r) => !r.completed && r.dueDate === cell.iso && !(hasBinEvt && r.id === BIN_REMINDER_ID)
        )
        .sort((a, b) => a.title.localeCompare(b.title));
      const hasBankHol = dayOccs.some((o) => o.event.category === 'bank_holiday');
      map.set(cell.iso, {
        occs: dayOccs,
        rems: dayRems,
        officialBankHol: !hasBankHol ? bankHolidayByDate.get(cell.iso) || null : null,
      });
    }

    const weeks: Array<{
      key: string;
      cells: MonthGridCell[];
      holidayLayout: ReturnType<typeof buildWeekHolidayLayout>;
    }> = [];
    for (let i = 0; i < monthCells.length; i += 7) {
      const cells = monthCells.slice(i, i + 7);
      weeks.push({
        key: cells[0].iso,
        cells,
        holidayLayout: buildWeekHolidayLayout(cells, multiDayHolidays, 3),
      });
    }

    return { monthBuckets: map, monthWeeksData: weeks };
  }, [boardTab, monthCells, events, reminders, bankHolidayByDate]);

  const selectedDayBucket = useMemo(() => {
    const existing = monthBuckets.get(selectedMonthDay);
    if (existing) return existing;
    const occs = expandEventsInRange(events, selectedMonthDay, selectedMonthDay).filter((o) =>
      filterHolidayForWeekend(o, selectedMonthDay)
    );
    const hasBinEvt = occs.some((o) => isBinCollectionEvent(o.event));
    const rems = reminders.filter(
      (r) => !r.completed && r.dueDate === selectedMonthDay && !(hasBinEvt && r.id === BIN_REMINDER_ID)
    );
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

  const isShow8 = preset === 'show8';
  const defaultAddDate = activeSection === 'month' ? selectedMonthDay : todayISO;
  const defaultAddCategory = getPresetDefaultAddCategory(activeSection);
  const defaultAddTopic = getPresetDefaultAddTopic(activeSection);

  return (
    <div className={effectiveDark ? 'dark' : ''}>
      <div className="min-h-dvh md:h-dvh bg-[#FDFBF5] dark:bg-[#0B1220] text-stone-900 dark:text-stone-100 flex flex-col md:flex-row md:overflow-hidden select-none">
        {/* LEFT SIDE RAIL / SIDEBAR (Show 8 compact rail · Tablet wider sidebar) */}
        <nav
          aria-label="Kitchen display sections"
          className={`hidden md:flex shrink-0 flex-col bg-white/95 dark:bg-[#111A2B]/95 border-r border-[#E6DFCC] dark:border-[#223250] border-t-[3px] border-t-[#FFCB15] pt-safe pb-safe ${
            isShow8 ? 'w-[88px]' : 'w-[88px] lg:w-[196px]'
          }`}
        >
          <div
            className={`shrink-0 flex items-center gap-2.5 border-b border-[#ECE6D6] dark:border-[#223250] ${
              isShow8 ? 'justify-center py-3 px-2' : 'justify-center lg:justify-start py-3 px-2 lg:px-4'
            }`}
          >
            <img
              src="/assets/rememberthings_icon.jpg"
              alt="Remember Things"
              className="w-9 h-9 rounded-xl object-cover ring-1 ring-brand-900/10 dark:ring-gold-400/25 shrink-0"
            />
            {!isShow8 && (
              <div className="hidden lg:block min-w-0">
                <p className="font-display text-sm font-extrabold tracking-tight truncate">
                  <span className="text-brand-700 dark:text-gold-400">Remember</span>
                  <span className="text-brand-900 dark:text-white">Things</span>
                </p>
                <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                  Tablet display
                </p>
              </div>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto py-2 px-1.5 lg:px-2.5 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              const count =
                item.id === 'reminders'
                  ? dueReminderBadgeCount
                  : item.id === 'birthdays'
                    ? upcomingBirthdays30d.length
                    : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative w-full rounded-xl flex transition-colors whitespace-nowrap ${
                    isShow8
                      ? 'flex-col items-center justify-center gap-1 min-h-[58px] px-1 py-2'
                      : 'flex-col lg:flex-row items-center justify-center lg:justify-start gap-1 lg:gap-3 min-h-[56px] lg:min-h-[48px] px-1 lg:px-3 py-2'
                  } ${
                    active
                      ? 'bg-gold-100/95 dark:bg-gold-400/18 text-brand-900 dark:text-gold-300 font-bold'
                      : 'text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] font-medium'
                  }`}
                >
                  <span className="relative shrink-0">
                    <Icon className={isShow8 ? 'w-5 h-5' : 'w-5 h-5'} />
                    {count > 0 && isShow8 && (
                      <span className="absolute -top-1.5 -right-2 text-[10px] font-extrabold tabular-nums text-brand-800 dark:text-gold-400 leading-none">
                        {count > 9 ? '9+' : count}
                      </span>
                    )}
                  </span>
                  <span
                    className={`truncate ${
                      isShow8
                        ? 'text-[11px] leading-none'
                        : 'text-[11px] lg:text-sm leading-tight'
                    }`}
                  >
                    {isShow8 ? item.shortLabel : (
                      <>
                        <span className="lg:hidden">{item.shortLabel}</span>
                        <span className="hidden lg:inline">{item.label}</span>
                      </>
                    )}
                  </span>
                  {count > 0 && !isShow8 && (
                    <span className="hidden lg:inline ml-auto text-xs font-bold tabular-nums text-brand-700 dark:text-gold-400">
                      {count > 9 ? '9+' : count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="shrink-0 p-2 border-t border-[#ECE6D6] dark:border-[#223250] text-center">
            <span className="text-[10px] font-semibold text-stone-400 dark:text-stone-500">
              {isShow8 ? 'Show 8' : (
                <>
                  <span className="lg:hidden">Tablet</span>
                  <span className="hidden lg:inline">Tablet mode</span>
                </>
              )}
            </span>
          </div>
        </nav>

        {/* RIGHT STAGE: Top Single-Row Header + Active Section Panel */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {/* Single-row uncluttered top bar: 3px sunflower yellow signature stripe */}
          <header className="shrink-0 bg-white/95 dark:bg-[#111A2B]/95 backdrop-blur-md border-t-[3px] border-t-[#FFCB15] border-b border-[#E6DFCC] dark:border-[#223250] pt-safe px-safe-inset z-20">
            <div className="px-3.5 sm:px-5 h-[60px] sm:h-[64px] flex items-center justify-between gap-2.5 sm:gap-4">
              {/* Clock + Date + Section title */}
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src="/assets/rememberthings_icon.jpg"
                  alt="Remember Things"
                  className="md:hidden w-8 h-8 rounded-xl object-cover ring-1 ring-brand-900/10 dark:ring-gold-400/25 shrink-0"
                />
                <KitchenClockReadout
                  isLarge={isLarge}
                  householdName={household?.name}
                  autoNightActiveNow={autoNightActiveNow}
                />
                <span className="hidden sm:inline text-stone-300 dark:text-stone-600" aria-hidden="true">
                  |
                </span>
                <span
                  className={`hidden sm:inline font-display font-bold text-stone-800 dark:text-stone-100 truncate ${
                    isLarge ? 'text-lg' : 'text-base'
                  }`}
                >
                  {SECTION_TITLES[activeSection]}
                </span>
              </div>

              {/* Right controls: + Add popover, Display controls popover, Exit */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {/* Quick Add Menu (ZERO scanning options) */}
                <div ref={addMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setControlsOpen(false);
                      setAddMenuOpen((o) => !o);
                    }}
                    aria-expanded={addMenuOpen}
                    aria-haspopup="menu"
                    className="min-h-[42px] px-3 sm:px-3.5 rounded-xl text-xs sm:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4 text-gold-400 dark:text-brand-950 shrink-0" />
                    <span>Add</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 opacity-80 transition-transform ${
                        addMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {addMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Quick add options"
                      className="absolute right-0 mt-2 w-56 max-w-[calc(100vw-2rem)] bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl shadow-xl py-1.5 z-50"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAddMenuOpen(false);
                          onAddEvent({ date: defaultAddDate, category: defaultAddCategory });
                        }}
                        className="w-full min-h-[48px] px-3.5 py-2 text-left hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center gap-3 transition-colors"
                      >
                        <CalendarPlus className="w-4.5 h-4.5 text-brand-700 dark:text-gold-400 shrink-0" />
                        <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                          New event
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAddMenuOpen(false);
                          onAddReminder({ date: defaultAddDate, topic: defaultAddTopic });
                        }}
                        className="w-full min-h-[48px] px-3.5 py-2 text-left hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center gap-3 transition-colors"
                      >
                        <BellPlus className="w-4.5 h-4.5 text-gold-600 dark:text-gold-400 shrink-0" />
                        <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                          New reminder
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAddMenuOpen(false);
                          onAddEvent({ date: todayISO, category: 'occasion' });
                        }}
                        className="w-full min-h-[48px] px-3.5 py-2 text-left hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center gap-3 transition-colors"
                      >
                        <Cake className="w-4.5 h-4.5 text-fuchsia-600 dark:text-fuchsia-400 shrink-0" />
                        <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                          Add birthday
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Display Controls Popover */}
                <div ref={controlsRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setControlsOpen((o) => !o);
                    }}
                    aria-expanded={controlsOpen}
                    aria-haspopup="dialog"
                    aria-label="Display settings"
                    className={`min-h-[42px] px-2.5 sm:px-3 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      controlsOpen
                        ? 'bg-gold-100 dark:bg-gold-400/20 border-gold-400/70 text-brand-900 dark:text-gold-300'
                        : 'bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]'
                    }`}
                  >
                    <SlidersHorizontal className="w-4 h-4 shrink-0" />
                    <span className="hidden lg:inline">Display</span>
                  </button>

                  {controlsOpen && (
                    <div
                      role="dialog"
                      aria-label="Display controls"
                      className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-2rem)] bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl shadow-xl p-3.5 z-50 space-y-3"
                    >
                      {/* Device Preset Switcher */}
                      <div>
                        <p className="text-xs font-semibold text-stone-500 dark:text-stone-400 mb-1.5">
                          Screen preset
                        </p>
                        <div className="grid grid-cols-2 gap-1 p-1 bg-[#F4EFE0] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl">
                          <button
                            type="button"
                            onClick={() => handleSelectPreset('show8')}
                            aria-pressed={isShow8}
                            className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                              isShow8
                                ? 'bg-white dark:bg-gold-400 text-brand-900 dark:text-brand-950 shadow-xs'
                                : 'text-stone-600 dark:text-stone-300'
                            }`}
                          >
                            Show 8
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSelectPreset('tablet')}
                            aria-pressed={!isShow8}
                            className={`min-h-[40px] rounded-lg text-xs font-semibold transition-colors ${
                              !isShow8
                                ? 'bg-white dark:bg-gold-400 text-brand-900 dark:text-brand-950 shadow-xs'
                                : 'text-stone-600 dark:text-stone-300'
                            }`}
                          >
                            Tablet
                          </button>
                        </div>
                      </div>

                      <div className="border-t border-[#ECE6D6] dark:border-[#223250] pt-2 space-y-1">
                        <button
                          type="button"
                          onClick={handleToggleScale}
                          className="w-full min-h-[44px] px-2.5 rounded-xl hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center justify-between text-sm transition-colors"
                        >
                          <span className="flex items-center gap-2.5 font-medium text-stone-800 dark:text-stone-100">
                            <Type className="w-4 h-4 text-stone-500" />
                            Text size
                          </span>
                          <span className="text-xs font-semibold text-brand-700 dark:text-gold-400">
                            {isLarge ? 'Large' : 'Normal'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={handleToggleAutoNight}
                          className="w-full min-h-[44px] px-2.5 rounded-xl hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center justify-between text-sm transition-colors"
                        >
                          <span className="flex items-center gap-2.5 font-medium text-stone-800 dark:text-stone-100">
                            {effectiveDark ? (
                              <Moon className="w-4 h-4 text-gold-400" />
                            ) : (
                              <Sun className="w-4 h-4 text-stone-500" />
                            )}
                            Auto night (21–07)
                          </span>
                          <span className="text-xs font-semibold text-brand-700 dark:text-gold-400">
                            {autoNight ? 'On' : 'Off'}
                          </span>
                        </button>

                        {wakeLockSupported && (
                          <button
                            type="button"
                            onClick={handleToggleWakeLock}
                            className="w-full min-h-[44px] px-2.5 rounded-xl hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center justify-between text-sm transition-colors"
                          >
                            <span className="flex items-center gap-2.5 font-medium text-stone-800 dark:text-stone-100">
                              {wakeLockWanted ? (
                                <Eye className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <EyeOff className="w-4 h-4 text-stone-500" />
                              )}
                              Keep screen awake
                            </span>
                            <span className="text-xs font-semibold text-brand-700 dark:text-gold-400">
                              {wakeLockWanted ? (wakeLockActive ? 'Active' : 'On') : 'Off'}
                            </span>
                          </button>
                        )}

                        {fullscreenSupported && (
                          <button
                            type="button"
                            onClick={() => {
                              setControlsOpen(false);
                              void handleToggleFullscreen();
                            }}
                            className="w-full min-h-[44px] px-2.5 rounded-xl hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center justify-between text-sm transition-colors"
                          >
                            <span className="flex items-center gap-2.5 font-medium text-stone-800 dark:text-stone-100">
                              {isFullscreen ? (
                                <Minimize2 className="w-4 h-4 text-stone-500" />
                              ) : (
                                <Maximize2 className="w-4 h-4 text-stone-500" />
                              )}
                              {isFullscreen ? 'Exit full screen' : 'Full screen'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleExit}
                  aria-label="Exit kitchen display"
                  className="min-h-[42px] px-2.5 sm:px-3 rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-white dark:bg-[#152036] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <ArrowLeft className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Exit</span>
                </button>
              </div>
            </div>
          </header>

          {/* Main display stage */}
          <main className="flex-1 min-h-0 px-safe pt-3 sm:pt-4 pb-[calc(4.75rem+var(--safe-bottom))] md:pb-[max(1rem,var(--safe-bottom))] flex flex-col">
            <CachedModeBanner />
            {activeSection === 'today' ? (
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
                            onClick={() => routeOccurrenceToTab(occ, todayISO)}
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
                                ? formatSchoolBreakLabel(occ)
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
                        <button
                          key={`${entry.timetableId}-${entry.lessonId}`}
                          type="button"
                          onClick={() =>
                            navigateDisplaySection('school', {
                              dateISO: todayISO,
                              childId: entry.childId,
                              lessonId: entry.lessonId,
                            })
                          }
                          className="w-full text-left px-3.5 py-2.5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/90 dark:bg-amber-950/30 hover:bg-amber-100/80 dark:hover:bg-amber-950/50 text-amber-950 dark:text-amber-100 transition-colors"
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
                        </button>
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
                        const isBirthday = isBirthdayCategory(occ.event.category);
                        const isDayOff = isWorkRotaDayOff(occ.event);
                        const isStarred = isWorkRotaStarred(occ.event);
                        const binKind = getBinCollectionKind(occ.event);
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
                              onClick={() => routeOccurrenceToTab(occ, todayISO)}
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
                                {binKind ? (
                                  <Trash2
                                    className={`${isLarge ? 'w-5 h-5' : 'w-4 h-4'} ${
                                      binKind === 'all_bins'
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-emerald-600 dark:text-emerald-400'
                                    }`}
                                    aria-label={formatBinCollectionTitle(binKind)}
                                  />
                                ) : hasResolvedMembers ? (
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

                {/* Collapsible Today's school lessons (My Day parity) */}
                {todayTimetableGroups.length > 0 && (
                  <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shrink-0">
                    <div className="px-4 sm:px-5 py-2.5 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2 bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80">
                      <button
                        type="button"
                        onClick={toggleLessonsOpen}
                        aria-expanded={lessonsOpen}
                        className="min-h-[38px] flex items-center gap-2 min-w-0 text-left group"
                      >
                        <h2
                          className={`font-display font-bold text-brand-900 dark:text-white truncate ${
                            isLarge ? 'text-lg' : 'text-base'
                          }`}
                        >
                          Today's lessons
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
                        onClick={() => navigateDisplaySection('school', { dateISO: todayISO })}
                        className="min-h-[38px] px-2 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap shrink-0"
                      >
                        School tab
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {!lessonsOpen ? (
                      <button
                        type="button"
                        onClick={toggleLessonsOpen}
                        className="w-full text-left divide-y divide-[#ECE6D6] dark:divide-[#223250] hover:bg-[#FAF7EE]/60 dark:hover:bg-[#1A2742]/50 transition-colors"
                      >
                        {todayTimetableGroups.map((group) => (
                          <div
                            key={group.timetable.id}
                            className="px-4 sm:px-5 py-2.5 flex items-center gap-3"
                          >
                            <MemberAvatar
                              profile={group.profile}
                              name={group.childName}
                              size={isLarge ? 'md' : 'sm'}
                              ariaHidden
                            />
                            <div
                              className={`min-w-0 flex-1 leading-relaxed ${
                                isLarge ? 'text-sm' : 'text-xs'
                              } ${group.dayOff ? 'opacity-60 text-slate-400' : ''}`}
                            >
                              <span
                                className={
                                  group.dayOff
                                    ? 'font-semibold text-slate-400'
                                    : 'font-semibold text-stone-900 dark:text-stone-100'
                                }
                              >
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
                        {todayTimetableGroups.map((group) => (
                          <div
                            key={group.timetable.id}
                            className={group.dayOff ? 'opacity-60 text-slate-400' : ''}
                          >
                            <div
                              className={`px-4 sm:px-5 py-2 bg-[#FAF7EE]/80 dark:bg-[#111A2B]/70 flex items-center gap-2.5 ${
                                isLarge ? 'text-sm' : 'text-xs'
                              }`}
                            >
                              <MemberAvatar
                                profile={group.profile}
                                name={group.childName}
                                size="sm"
                                ariaHidden
                              />
                              <span
                                className={
                                  group.dayOff
                                    ? 'font-semibold text-slate-400'
                                    : 'font-semibold text-stone-900 dark:text-stone-100'
                                }
                              >
                                {group.childName}
                              </span>
                              {(group.timetable.label || group.timetable.rotation === 'two_week') && (
                                <span
                                  className={`${
                                    group.dayOff
                                      ? 'text-slate-400'
                                      : 'text-stone-500 dark:text-stone-400'
                                  } truncate`}
                                >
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
                              <div className="px-4 sm:px-5 py-3 text-xs sm:text-sm text-slate-400">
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
                                        navigateDisplaySection('school', {
                                          childId: group.timetable.childId,
                                          lessonId: lsn.id,
                                          dateISO: todayISO,
                                        })
                                      }
                                      className={`w-full min-h-[44px] text-left px-4 sm:px-5 py-2 flex items-baseline gap-3 hover:bg-[#FAF7EE]/60 dark:hover:bg-[#1A2742]/50 transition-colors group ${
                                        isLarge ? 'text-sm' : 'text-xs'
                                      }`}
                                    >
                                      <span className="w-[78px] shrink-0 text-stone-500 dark:text-stone-400 tabular-nums">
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
                {/* Next 7 Days — Date-Anchored Agenda View */}
                <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shrink-0">
                  <div className="px-4 sm:px-5 py-3 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2 bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80">
                    <div className="min-w-0">
                      <h2
                        className={`font-display font-bold text-brand-900 dark:text-white flex items-center gap-2 ${
                          isLarge ? 'text-lg sm:text-xl' : 'text-base sm:text-lg'
                        }`}
                      >
                        <Clock className="w-4 h-4 text-gold-600 dark:text-gold-400 shrink-0" />
                        Due in the next 7 days
                      </h2>
                      <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        {next7DaysRangeLabel} · {next7DaysTotalItems}{' '}
                        {next7DaysTotalItems === 1 ? 'item' : 'items'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateDisplaySection('month')}
                      className="min-h-[38px] px-2 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      Month
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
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
                        <div
                          key={group.iso}
                          className="px-4 sm:px-5 py-3 flex items-start gap-3 sm:gap-3.5"
                        >
                          {/* Left Column: Day & Date */}
                          <div className="w-14 shrink-0 pt-0.5">
                            <span
                              className={`block font-semibold text-stone-900 dark:text-stone-100 ${
                                isLarge ? 'text-sm' : 'text-xs'
                              }`}
                            >
                              {group.weekday}
                            </span>
                            <span className="block text-[11px] sm:text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                              {group.dayMonth}
                            </span>
                          </div>

                          {/* Right Column: Agenda Timeline items */}
                          <div className="min-w-0 flex-1 space-y-2.5">
                            {group.officialBankHol && (
                              <div className="flex items-stretch gap-2.5 min-w-0">
                                <span
                                  aria-hidden="true"
                                  className="w-1 rounded-full self-stretch shrink-0 bg-amber-500 dark:bg-amber-400"
                                />
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <span
                                    className={`block font-medium text-stone-900 dark:text-stone-100 truncate ${
                                      isLarge ? 'text-base' : 'text-sm'
                                    }`}
                                  >
                                    {group.officialBankHol}
                                  </span>
                                  <span className="block text-xs text-stone-500 dark:text-stone-400">
                                    Bank holiday
                                  </span>
                                </div>
                              </div>
                            )}

                            {group.occs.map((occ) => {
                              const ev = occ.event;
                              const cat = CATEGORY_MAP[ev.category] || CATEGORY_MAP.other;
                              const isBirthday = isBirthdayCategory(ev.category);
                              const isHol = HOLIDAY_CATS.has(ev.category);
                              const isDayOff = isWorkRotaDayOff(ev);
                              const isStarred = isWorkRotaStarred(ev);
                              const binKind = getBinCollectionKind(ev);
                              const primaryPerson =
                                ev.memberIds.length > 0
                                  ? profileMap.get(ev.memberIds[0])?.name?.split(/\s+/)[0]
                                  : undefined;
                              const titleBase = isWorkRotaEvent(ev)
                                ? formatWorkRotaDisplayTitle(ev, primaryPerson, {
                                    includePerson: true,
                                  })
                                : getEventTitle(ev);
                              const displayTitle =
                                primaryPerson &&
                                !isHol &&
                                !titleBase.startsWith(primaryPerson)
                                  ? `${primaryPerson} · ${titleBase}`
                                  : titleBase;
                              const subLabel = isHol
                                ? formatSchoolBreakLabel(occ)
                                : isDayOff
                                  ? 'Day off'
                                  : ev.allDay || !ev.startTime
                                    ? 'All day'
                                    : ev.startTime;
                              const accentBarClass = binKind
                                ? binKind === 'all_bins'
                                  ? 'bg-amber-600 dark:bg-amber-400'
                                  : 'bg-emerald-600 dark:bg-emerald-400'
                                : isDayOff
                                  ? 'bg-stone-300 dark:bg-stone-600'
                                  : cat.dotClass;

                              return (
                                <button
                                  key={occ.occurrenceKey}
                                  type="button"
                                  onClick={() => routeOccurrenceToTab(occ, group.iso)}
                                  className="w-full min-h-[40px] flex items-stretch gap-2.5 text-left rounded-lg hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] -mx-1.5 px-1.5 py-0.5 transition-colors group"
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
                                      {isBirthday && !binKind && (
                                        <Cake className="w-3.5 h-3.5 text-fuchsia-700 dark:text-fuchsia-400 shrink-0" />
                                      )}
                                      <span
                                        className={`truncate group-hover:text-brand-700 dark:group-hover:text-gold-400 ${
                                          isDayOff
                                            ? 'font-normal text-stone-500 dark:text-stone-400'
                                            : 'font-medium text-stone-900 dark:text-stone-100'
                                        } ${isLarge ? 'text-base' : 'text-sm'}`}
                                      >
                                        {displayTitle}
                                        {isBirthday && occ.turningAge !== null
                                          ? ` · ${occ.turningAge}`
                                          : ''}
                                      </span>
                                      {isStarred && (
                                        <Star
                                          className="w-3.5 h-3.5 shrink-0 text-amber-500 fill-amber-400"
                                          aria-label="Updated shift"
                                        />
                                      )}
                                    </div>
                                    <span className="block text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                                      {subLabel}
                                    </span>
                                  </div>
                                </button>
                              );
                            })}

                            {group.groupPe.peGroup && (
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (group.groupPe.peGroup?.hasTimetablePe) {
                                      navigateDisplaySection('school', {
                                        dateISO: group.iso,
                                        childId: group.groupPe.peGroup.childIds[0],
                                      });
                                    } else {
                                      navigateDisplaySection('month', { dateISO: group.iso });
                                    }
                                  }}
                                  className="min-h-[40px] flex items-stretch gap-2.5 min-w-0 flex-1 text-left rounded-lg hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] -mx-1.5 px-1.5 py-0.5 transition-colors group"
                                >
                                  <span
                                    aria-hidden="true"
                                    className="w-1 rounded-full self-stretch shrink-0 bg-sky-600 dark:bg-sky-400"
                                  />
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <Shirt className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                                      <span
                                        className={`font-medium text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 truncate ${
                                          isLarge ? 'text-base' : 'text-sm'
                                        }`}
                                      >
                                        {group.groupPe.peGroup.childIds.length > 0
                                          ? `PE kit · ${group.groupPe.peGroup.childIds
                                              .map((id) => profileMap.get(id)?.name?.split(/\s+/)[0])
                                              .filter(Boolean)
                                              .join(', ')
                                              .replace(/,([^,]*)$/, ' &$1')}`
                                          : group.groupPe.peGroup.label}
                                      </span>
                                    </div>
                                    <span className="block text-xs text-stone-500 dark:text-stone-400">
                                      School
                                    </span>
                                  </div>
                                </button>
                                {group.groupPe.peGroup.peReminders.length > 0 && (
                                  <button
                                    type="button"
                                    disabled={Boolean(togglingRemId)}
                                    onClick={() =>
                                      void handleCompletePeGroup(group.groupPe.peGroup!.peReminders)
                                    }
                                    aria-label={`Mark "${group.groupPe.peGroup.label}" complete`}
                                    className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] shrink-0 disabled:opacity-60"
                                  >
                                    <span className="w-4 h-4 rounded border-2 border-emerald-700/60 dark:border-emerald-400/70" />
                                  </button>
                                )}
                              </div>
                            )}

                            {group.extras.ingredients.map((entry) => {
                              const ingSummary =
                                entry.items.length > 0
                                  ? `Ingredients · ${entry.items.slice(0, 2).join(', ')}${entry.items.length > 2 ? '…' : ''}`
                                  : 'Ingredients';
                              return (
                                <button
                                  key={`${entry.timetableId}-${entry.lessonId}`}
                                  type="button"
                                  onClick={() =>
                                    navigateDisplaySection('school', {
                                      dateISO: group.iso,
                                      childId: entry.childId,
                                      lessonId: entry.lessonId,
                                    })
                                  }
                                  className="w-full min-h-[40px] flex items-stretch gap-2.5 text-left rounded-lg hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] -mx-1.5 px-1.5 py-0.5 transition-colors group"
                                >
                                  <span
                                    aria-hidden="true"
                                    className="w-1 rounded-full self-stretch shrink-0 bg-emerald-600 dark:bg-emerald-400"
                                  />
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <ChefHat className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                      <span
                                        className={`font-medium text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 truncate ${
                                          isLarge ? 'text-base' : 'text-sm'
                                        }`}
                                      >
                                        {ingSummary}
                                      </span>
                                    </div>
                                    <span className="block text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                                      {entry.startTime || 'School'}
                                    </span>
                                  </div>
                                </button>
                              );
                            })}

                            {group.groupPe.otherReminders.map((rem) => {
                              const dayOff = schoolDayOffByRemId.get(rem.id) ?? null;
                              const assignedNames = rem.memberIds
                                .map((id) => profileMap.get(id)?.name?.split(/\s+/)[0])
                                .filter(Boolean)
                                .join(', ');
                              const busy = togglingRemId === rem.id;
                              return (
                                <div key={rem.id} className="flex items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      navigateDisplaySection('month', { dateISO: group.iso })
                                    }
                                    className="min-h-[40px] flex items-stretch gap-2.5 min-w-0 flex-1 text-left rounded-lg hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] -mx-1.5 px-1.5 py-0.5 transition-colors group"
                                  >
                                    <span
                                      aria-hidden="true"
                                      className="w-1 rounded-full self-stretch shrink-0 bg-amber-500 dark:bg-amber-400"
                                    />
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                      <span
                                        className={`block font-medium text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 truncate ${
                                          isLarge ? 'text-base' : 'text-sm'
                                        }`}
                                      >
                                        {assignedNames ? `${assignedNames} · ${rem.title}` : rem.title}
                                      </span>
                                      <span className="block text-xs text-stone-500 dark:text-stone-400">
                                        {dayOff ? `Off school · ${dayOff.title}` : 'All day'}
                                      </span>
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleCheckReminder(rem)}
                                    aria-label={`Mark "${rem.title}" complete`}
                                    className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] shrink-0 disabled:opacity-60"
                                  >
                                    <span
                                      className={`w-4 h-4 rounded border-2 flex items-center justify-center ${
                                        busy
                                          ? 'bg-gold-400 border-gold-400 text-brand-950'
                                          : 'border-gold-600/60 dark:border-gold-400/60'
                                      }`}
                                    >
                                      {busy && <Check className="w-3 h-3 stroke-[3]" />}
                                    </span>
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Concise Next hospital visit card (no letter links in Display mode) */}
                {nextHealth && (
                  <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden shrink-0">
                    <div className="px-4 sm:px-5 py-2.5 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2 bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80">
                      <h2
                        className={`font-display font-bold text-brand-900 dark:text-white flex items-center gap-2 ${
                          isLarge ? 'text-lg' : 'text-base'
                        }`}
                      >
                        <Stethoscope className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                        Next hospital visit
                      </h2>
                      <button
                        type="button"
                        onClick={() => navigateDisplaySection('hospital')}
                        className="text-xs font-semibold text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap"
                      >
                        Hospital tab
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        navigateDisplaySection('hospital', {
                          dateISO: nextHealth.startDate,
                          memberId: nextHealth.event.memberIds[0],
                          eventId: nextHealth.event.id,
                        })
                      }
                      className="w-full min-h-[58px] px-4 sm:px-5 py-3 text-left flex items-center justify-between gap-3 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p
                          className={`font-semibold text-stone-900 dark:text-stone-50 truncate ${
                            isLarge ? 'text-base' : 'text-sm'
                          }`}
                        >
                          {nextHealth.event.title}
                        </p>
                        <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums truncate">
                          {formatShortDate(nextHealth.startDate)}
                          {!nextHealth.event.allDay && nextHealth.event.startTime
                            ? ` · ${nextHealth.event.startTime}`
                            : ''}
                          {' · '}
                          {formatCountdown(diffDaysISO(todayISO, nextHealth.startDate))}
                        </p>
                        {(nextHealth.event.location || nextHealth.event.clinician) && (
                          <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                            {[nextHealth.event.location, nextHealth.event.clinician]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                      {nextHealth.event.memberIds.length > 0 && (
                        <MemberAvatarStack
                          memberIds={nextHealth.event.memberIds}
                          profileMap={profileMap}
                          size={isLarge ? 'lg' : 'md'}
                          max={2}
                        />
                      )}
                    </button>
                  </section>
                )}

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

                {/* Upcoming birthdays callout (next 30 days) */}
                {upcomingBirthdays30d.length > 0 && (
                  <section className="bg-fuchsia-50/70 dark:bg-fuchsia-950/25 border border-fuchsia-200/80 dark:border-fuchsia-900/60 rounded-2xl overflow-hidden shrink-0">
                    <div className="px-4 sm:px-5 py-2.5 border-b border-fuchsia-200/60 dark:border-fuchsia-900/50 flex items-center justify-between gap-2">
                      <h2
                        className={`font-display font-bold text-fuchsia-900 dark:text-fuchsia-200 flex items-center gap-2 ${
                          isLarge ? 'text-lg' : 'text-base'
                        }`}
                      >
                        <Cake className="w-4 h-4 text-fuchsia-700 dark:text-fuchsia-400 shrink-0" />
                        Upcoming birthdays
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveSection('birthdays')}
                        className="text-xs font-semibold text-fuchsia-800 dark:text-fuchsia-300 hover:underline whitespace-nowrap"
                      >
                        View all
                      </button>
                    </div>
                    <div className="divide-y divide-fuchsia-200/50 dark:divide-fuchsia-900/40">
                      {upcomingBirthdays30d.slice(0, 3).map(({ event, occ, title }) => (
                        <button
                          key={event.id}
                          type="button"
                          onClick={() =>
                            navigateDisplaySection('birthdays', {
                              dateISO: occ.nextDate,
                              eventId: event.id,
                            })
                          }
                          className="w-full min-h-[46px] px-4 sm:px-5 py-2 text-left flex items-center justify-between gap-2 hover:bg-fuchsia-100/50 dark:hover:bg-fuchsia-950/45 transition-colors"
                        >
                          <span className={`font-medium text-stone-900 dark:text-stone-50 truncate ${isLarge ? 'text-base' : 'text-sm'}`}>
                            {title}
                            {occ.turningAge !== null ? ` · Turns ${occ.turningAge}` : ''}
                          </span>
                          <span className="text-xs font-semibold text-fuchsia-800 dark:text-fuchsia-300 tabular-nums shrink-0">
                            {occ.daysAway === 0 ? 'Today!' : formatCountdown(occ.daysAway)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </div>
          ) : activeSection === 'month' ? (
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
                  <div className="flex-1 min-h-0 flex flex-col divide-y divide-[#ECE6D6] dark:divide-[#223250] overflow-y-auto sm:overflow-hidden">
                    {monthWeeksData.map((week) => {
                      const { cells, holidayLayout } = week;

                      return (
                        <div
                          key={week.key}
                          className="relative flex-1 min-h-[60px] sm:min-h-0 flex flex-col"
                        >
                          {/* Background 7-column clickable day cells */}
                          <div className="grid grid-cols-7 divide-x divide-[#ECE6D6] dark:divide-[#223250] absolute inset-0">
                            {cells.map((cell) => {
                              const isSelected = cell.iso === selectedMonthDay;
                              const weekend = isWeekendISO(cell.iso);
                              return (
                                <button
                                  key={cell.iso}
                                  type="button"
                                  onClick={() => setSelectedMonthDay(cell.iso)}
                                  aria-pressed={isSelected}
                                  aria-label={formatDayHeading(cell.iso, todayISO)}
                                  className={`h-full w-full transition-colors focus-visible:z-20 ${
                                    isSelected
                                      ? 'bg-brand-50/90 dark:bg-brand-950/60 ring-2 ring-inset ring-brand-700 dark:ring-gold-400 z-[1]'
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
                          <div className="relative z-10 pointer-events-none flex flex-col flex-1 min-h-0 pb-1">
                            {/* Row A: Day numbers */}
                            <div className="grid grid-cols-7 shrink-0">
                              {cells.map((cell) => {
                                const isToday = cell.iso === todayISO;
                                const isSelected = cell.iso === selectedMonthDay;
                                const occs = monthBuckets.get(cell.iso)?.occs || [];
                                return (
                                  <div
                                    key={cell.iso}
                                    className="px-1 sm:px-1.5 pt-1 pb-0.5 flex items-center justify-between gap-1"
                                  >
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
                                );
                              })}
                            </div>

                            {/* Row B: Continuous spanning bars for multi-day holidays (> 1 day) */}
                            {holidayLayout.laneCount > 0 && (
                              <div className="space-y-0.5 py-0.5 shrink-0">
                                {Array.from({ length: holidayLayout.laneCount }, (_, laneIdx) => {
                                  const laneSegs = holidayLayout.segments.filter(
                                    (s) => s.lane === laneIdx
                                  );
                                  return (
                                    <div key={laneIdx} className="grid grid-cols-7 items-center">
                                      {laneSegs.map((seg) => {
                                        const cat =
                                          CATEGORY_MAP[seg.occ.event.category] ||
                                          CATEGORY_MAP.school_holiday;
                                        const borderTone =
                                          BAR_BORDER_CLASSES[seg.occ.event.category] ||
                                          'border-amber-300/80 dark:border-amber-700/70';
                                        const isActiveRange =
                                          selectedMonthDay >= seg.occ.startDate &&
                                          selectedMonthDay <= seg.occ.endDate;

                                        return (
                                          <button
                                            key={seg.id}
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              if (isActiveRange) {
                                                onEditEvent(seg.occ.event);
                                              } else {
                                                setSelectedMonthDay(seg.firstVisibleISO);
                                              }
                                            }}
                                            title={`${seg.occ.event.title} (${formatDateRange(seg.occ.startDate, seg.occ.endDate)})`}
                                            className={`pointer-events-auto ${COL_START_CLASSES[seg.startCol]} ${COL_SPAN_CLASSES[seg.spanCols]} row-start-1 flex items-center text-left font-medium leading-none truncate transition-opacity hover:opacity-90 border-y ${
                                              isLarge
                                                ? 'h-[19px] sm:h-[22px] text-[10px] sm:text-xs'
                                                : 'h-[17px] sm:h-[20px] text-[9px] sm:text-[11px]'
                                            } ${borderTone} ${cat.bandClass} ${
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

                            {/* Row C: Single-day holidays, events, reminders & mobile indicators */}
                            <div className="grid grid-cols-7 flex-1 min-h-0">
                              {cells.map((cell) => {
                                const bucket = monthBuckets.get(cell.iso);
                                const occs = bucket?.occs || [];
                                const covered = holidayLayout.coveredKeysByDay.get(cell.iso);
                                const visibleOccs = occs.filter(
                                  (o) => !covered?.has(o.occurrenceKey)
                                );
                                const rems = bucket?.rems || [];
                                const cellExtras = monthExtrasMap.get(cell.iso);
                                const cellPe = groupPeKitForDay(
                                  rems,
                                  cellExtras?.peKit,
                                  profileMap
                                );
                                const cellOtherRems = cellPe.otherReminders;
                                const bankHol = bucket?.officialBankHol;
                                const singleDayHolOcc = visibleOccs.find((o) =>
                                  HOLIDAY_CATS.has(o.event.category)
                                );
                                const regularOccs = visibleOccs.filter(
                                  (o) => !HOLIDAY_CATS.has(o.event.category)
                                );
                                const lineCap =
                                  singleDayHolOcc || bankHol
                                    ? 1
                                    : holidayLayout.laneCount >= 2
                                      ? 1
                                      : 2;
                                const totalRegularAndRems =
                                  regularOccs.length +
                                  cellOtherRems.length +
                                  (cellPe.peGroup ? 1 : 0);
                                const extraCount =
                                  Math.max(0, totalRegularAndRems - lineCap) +
                                  Math.max(
                                    0,
                                    visibleOccs.filter((o) => HOLIDAY_CATS.has(o.event.category))
                                      .length - 1
                                  );

                                return (
                                  <div
                                    key={cell.iso}
                                    className="px-1 sm:px-1.5 pt-0.5 min-w-0 flex flex-col gap-0.5 overflow-hidden"
                                  >
                                    {/* Single-day holiday / inset / bank holiday ribbon inside cell below any spanning bar */}
                                    {(bankHol || singleDayHolOcc) && (
                                      <span
                                        className={`block truncate rounded px-1 py-0.5 text-[10px] leading-none font-medium shrink-0 ${
                                          singleDayHolOcc
                                            ? (
                                                CATEGORY_MAP[singleDayHolOcc.event.category] ||
                                                CATEGORY_MAP.school_holiday
                                              ).bandClass
                                            : CATEGORY_MAP.bank_holiday.bandClass
                                        }`}
                                      >
                                        {singleDayHolOcc
                                          ? formatSchoolBreakLabel(singleDayHolOcc)
                                          : bankHol}
                                      </span>
                                    )}

                                    {/* Mobile dot indicators */}
                                    {(regularOccs.length > 0 ||
                                      cellOtherRems.length > 0 ||
                                      cellPe.peGroup) && (
                                      <div className="sm:hidden flex flex-wrap items-center gap-0.5 pt-0.5">
                                        {regularOccs.slice(0, 3).map((o) => {
                                          const binKind = getBinCollectionKind(o.event);
                                          if (binKind) {
                                            return (
                                              <Trash2
                                                key={o.occurrenceKey}
                                                className={`w-3 h-3 ${
                                                  binKind === 'all_bins'
                                                    ? 'text-amber-600 dark:text-amber-400'
                                                    : 'text-emerald-600 dark:text-emerald-400'
                                                }`}
                                                aria-label={formatBinCollectionTitle(binKind)}
                                              />
                                            );
                                          }
                                          return isBirthdayCategory(o.event.category) ? (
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
                                                  : CATEGORY_MAP[o.event.category]?.dotClass ||
                                                    'bg-stone-400'
                                              }`}
                                            />
                                          );
                                        })}
                                        {cellOtherRems
                                          .slice(0, Math.max(0, 3 - regularOccs.length))
                                          .map((r) => (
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
                                        const isBirthday = isBirthdayCategory(o.event.category);
                                        const isDayOff = isWorkRotaDayOff(o.event);
                                        const isStarred = isWorkRotaStarred(o.event);
                                        const binKind = getBinCollectionKind(o.event);
                                        const cat =
                                          CATEGORY_MAP[o.event.category] || CATEGORY_MAP.other;
                                        return (
                                          <div
                                            key={o.occurrenceKey}
                                            className={`flex items-center gap-1 min-w-0 leading-tight ${
                                              isDayOff
                                                ? 'text-stone-400 dark:text-stone-500'
                                                : 'text-stone-800 dark:text-stone-100'
                                            } ${isLarge ? 'text-xs' : 'text-[11px]'}`}
                                          >
                                            {binKind ? (
                                              <Trash2
                                                className={`w-3 h-3 shrink-0 ${
                                                  binKind === 'all_bins'
                                                    ? 'text-amber-600 dark:text-amber-400'
                                                    : 'text-emerald-600 dark:text-emerald-400'
                                                }`}
                                                aria-hidden="true"
                                              />
                                            ) : isBirthday ? (
                                              <Cake className="w-3 h-3 text-fuchsia-700 dark:text-fuchsia-400 shrink-0" />
                                            ) : (
                                              <span
                                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                                  isDayOff
                                                    ? 'bg-stone-300 dark:bg-stone-600'
                                                    : cat.dotClass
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
                                        cellOtherRems
                                          .slice(0, lineCap - regularOccs.length)
                                          .map((r) => {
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
                          const isBirthday = isBirthdayCategory(occ.event.category);
                          const isDayOff = isWorkRotaDayOff(occ.event);
                          const isStarred = isWorkRotaStarred(occ.event);
                          const binKind = getBinCollectionKind(occ.event);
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
                              {binKind ? (
                                <Trash2
                                  className={`w-4 h-4 shrink-0 ${
                                    binKind === 'all_bins'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-emerald-600 dark:text-emerald-400'
                                  }`}
                                  aria-label={formatBinCollectionTitle(binKind)}
                                />
                              ) : hasResolvedMembers ? (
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
          ) : activeSection === 'school' ? (
            <ErrorBoundary variant="section" scopeLabel="School display" resetKey={activeSection}>
              <KitchenSchoolPanel
                todayISO={todayISO}
                isLarge={isLarge}
                focusRequest={displayFocus}
                onAddEvent={onAddEvent}
                onEditEvent={onEditEvent}
              />
            </ErrorBoundary>
          ) : activeSection === 'work' ? (
            <ErrorBoundary variant="section" scopeLabel="Work display" resetKey={activeSection}>
              <KitchenWorkPanel
                todayISO={todayISO}
                isLarge={isLarge}
                focusRequest={displayFocus}
                onAddEvent={onAddEvent}
                onEditEvent={onEditEvent}
              />
            </ErrorBoundary>
          ) : activeSection === 'hospital' ? (
            <ErrorBoundary variant="section" scopeLabel="Hospital display" resetKey={activeSection}>
              <KitchenHospitalPanel
                todayISO={todayISO}
                isLarge={isLarge}
                focusRequest={displayFocus}
                onAddEvent={onAddEvent}
                onEditEvent={onEditEvent}
              />
            </ErrorBoundary>
          ) : activeSection === 'birthdays' ? (
            <ErrorBoundary variant="section" scopeLabel="Birthdays display" resetKey={activeSection}>
              <KitchenBirthdaysPanel
                todayISO={todayISO}
                isLarge={isLarge}
                onAddEvent={onAddEvent}
                onEditEvent={onEditEvent}
              />
            </ErrorBoundary>
          ) : (
            <ErrorBoundary variant="section" scopeLabel="Reminders display" resetKey={activeSection}>
              <KitchenRemindersPanel
                todayISO={todayISO}
                isLarge={isLarge}
                onAddReminder={onAddReminder}
              />
            </ErrorBoundary>
          )}
          </main>
        </div>

        {/* BOTTOM NAVIGATION BAR (portrait tablet / compact screens) */}
        <nav
          aria-label="Kitchen display navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#FDFBF5]/96 dark:bg-[#111A2B]/96 backdrop-blur-md border-t border-[#E6DFCC] dark:border-[#223250] pb-safe px-safe-inset"
        >
          <div className="grid grid-cols-7 h-[60px]">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              const count = item.id === 'reminders' ? dueReminderBadgeCount : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex flex-col items-center justify-center gap-0.5 px-0.5 min-w-0 min-h-[48px] transition-colors ${
                    active
                      ? 'text-brand-900 dark:text-gold-400 font-semibold'
                      : 'text-stone-500 dark:text-stone-400 font-medium'
                  }`}
                >
                  <span className="relative">
                    <Icon className="w-[18px] h-[18px] shrink-0" />
                    {count > 0 && (
                      <span className="absolute -top-1 -right-2 text-[9px] font-bold tabular-nums text-brand-700 dark:text-gold-400 leading-none">
                        {count > 9 ? '9+' : count}
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] tracking-tight leading-none truncate max-w-full">
                    {item.shortLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
