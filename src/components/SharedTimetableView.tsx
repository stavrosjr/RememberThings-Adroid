import { useEffect, useMemo, useRef, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import {
  ArrowLeft,
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Lock,
  Moon,
  Printer,
  RefreshCw,
  Sun,
} from 'lucide-react';
import { useLiveTodayISO } from '../hooks/useLiveToday';
import { db } from '../lib/firebase';
import { sanitizeMemberColor } from '../data/categories';
import { MemberAvatar } from './MemberAvatar';
import {
  LIMITS,
  PATTERNS,
  type MemberColor,
  type TimetableDayNumber,
  type TimetableLesson,
  type TimetableRotation,
  type TimetableShare,
  type TimetableWeekCode,
  type TimetableWeekStyle,
} from '../types';
import { addDaysISO, formatShortDate, getTodayISO } from '../utils/dateUtils';
import {
  detectPracticalKitCue,
  formatLessonTimeRange,
  formatRoomLabel,
  formatWeekdayWithDate,
  formatWeekLabel,
  getCurrentAndNextLesson,
  getLessonIngredientsForDate,
  getMondayOfWeekISO,
  getWeekDateRangeLabel,
  getWeekDatesISO,
  getWeekdayNumber,
  isCateringSubject,
  resolveSharedTimetableWeek,
  sanitizeTimetableLessonsList,
  sortTimetableLessons,
  TIMETABLE_DAYS,
} from '../utils/timetableUtils';

import { exportTimetableAsImage } from '../utils/timetableExport';

interface SharedTimetableViewProps {
  token: string;
  onExitToApp: () => void;
  isPreview?: boolean;
}

function getLocalHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function SharedTimetableView({
  token,
  onExitToApp,
  isPreview = false,
}: SharedTimetableViewProps) {
  const [loading, setLoading] = useState(true);
  const [share, setShare] = useState<TimetableShare | null>(null);
  const [statusError, setStatusError] = useState<'invalid' | 'unavailable' | 'network' | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [exportingImage, setExportingImage] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  const [dark, setDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('homeboard_theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (dark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('homeboard_theme', dark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [dark]);

  const todayISO = useLiveTodayISO();
  const prevTodayRef = useRef(todayISO);
  const todayWeekday = getWeekdayNumber(todayISO);
  const [selectedDay, setSelectedDay] = useState<TimetableDayNumber>(todayWeekday ?? 1);
  const [weekOffset, setWeekOffset] = useState<number>(0);
  const [showBreaksAndReg, setShowBreaksAndReg] = useState(false);
  const [mobileLayout, setMobileLayout] = useState<'day' | 'week'>('day');
  const [nowHHMM, setNowHHMM] = useState<string>(getLocalHHMM);

  useEffect(() => {
    if (prevTodayRef.current === todayISO) return;
    const prevWd = getWeekdayNumber(prevTodayRef.current) ?? 1;
    prevTodayRef.current = todayISO;
    setSelectedDay((curr) => (curr === prevWd ? getWeekdayNumber(todayISO) ?? 1 : curr));
  }, [todayISO]);

  // Refresh "Now / Next lesson" indicator every minute
  useEffect(() => {
    const timer = window.setInterval(() => setNowHHMM(getLocalHHMM()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const cleanToken = token.trim();
    if (!PATTERNS.SHARE_TOKEN.test(cleanToken)) {
      setShare(null);
      setStatusError('invalid');
      setLoading(false);
      return;
    }

    setLoading(true);
    setStatusError(null);
    getDoc(doc(db, 'timetableShares', cleanToken))
      .then((snap) => {
        if (cancelled) return;
        if (!snap.exists()) {
          setShare(null);
          setStatusError('unavailable');
          setLoading(false);
          return;
        }
        const data = snap.data();
        if (data.active !== true) {
          setShare(null);
          setStatusError('unavailable');
          setLoading(false);
          return;
        }
        const rotation: TimetableRotation =
          data.rotation === 'two_week' ? 'two_week' : 'single';
        const weekStyle: TimetableWeekStyle = data.weekStyle === '12' ? '12' : 'AB';
        const anchorMonday =
          typeof data.anchorMonday === 'string' && PATTERNS.DATE.test(data.anchorMonday)
            ? data.anchorMonday
            : getMondayOfWeekISO(getTodayISO());
        const anchorWeek: TimetableWeekCode = data.anchorWeek === 'B' ? 'B' : 'A';
        const childColor: MemberColor = sanitizeMemberColor(
          typeof data.childColor === 'string' ? data.childColor : '',
          'blue'
        );
        const holidayMondays = Array.isArray(data.holidayMondays)
          ? data.holidayMondays
              .filter((d): d is string => typeof d === 'string' && PATTERNS.DATE.test(d))
              .slice(0, LIMITS.SHARE_HOLIDAY_MONDAYS_MAX)
          : [];
        const rawLessons = Array.isArray(data.lessons)
          ? (data.lessons as Array<Partial<TimetableLesson>>)
          : [];

        const childName = String(data.childName || 'Student').slice(0, LIMITS.PROFILE_NAME_MAX);
        setShare({
          token: cleanToken,
          householdId: String(data.householdId || ''),
          timetableId: String(data.timetableId || ''),
          active: true,
          childName,
          childInitials: String(data.childInitials || childName.slice(0, 2).toUpperCase()).slice(
            0,
            LIMITS.PROFILE_INITIALS_MAX
          ),
          childColor,
          label: String(data.label || '').slice(0, LIMITS.TIMETABLE_LABEL_MAX),
          schoolName: data.hideSchool
            ? ''
            : String(data.schoolName || '').slice(0, LIMITS.TIMETABLE_SCHOOL_MAX),
          hideTeachers: Boolean(data.hideTeachers),
          hideSchool: Boolean(data.hideSchool),
          rotation,
          weekStyle,
          anchorMonday,
          anchorWeek,
          skipHolidayWeeks: Boolean(data.skipHolidayWeeks),
          holidayMondays,
          lessons: sanitizeTimetableLessonsList(rawLessons, rotation),
          createdBy: String(data.createdBy || ''),
        });
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const code =
          err && typeof err === 'object' && 'code' in err
            ? String((err as { code?: unknown }).code || '')
            : '';
        setShare(null);
        // Firestore returns permission-denied when a revoked/missing share doc fails resource.data.active == true
        setStatusError(code === 'permission-denied' || code === 'not-found' ? 'unavailable' : 'network');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token, reloadTick]);

  // Update browser tab title cleanly for easy phone home-screen bookmarking
  useEffect(() => {
    if (!share) return;
    const prev = document.title;
    document.title = `${share.childName}'s timetable · RememberThings`;
    return () => {
      document.title = prev;
    };
  }, [share]);

  const currentMondayISO = useMemo(() => getMondayOfWeekISO(todayISO), [todayISO]);
  const displayedMondayISO = useMemo(
    () => addDaysISO(currentMondayISO, weekOffset * 7),
    [currentMondayISO, weekOffset]
  );
  const displayedWeekDates = useMemo(
    () => getWeekDatesISO(displayedMondayISO),
    [displayedMondayISO]
  );
  const displayedWeekRangeLabel = useMemo(
    () => getWeekDateRangeLabel(displayedMondayISO),
    [displayedMondayISO]
  );

  const liveWeek: TimetableWeekCode = useMemo(() => {
    if (!share) return 'A';
    return resolveSharedTimetableWeek(share, todayISO);
  }, [share, todayISO]);

  const displayedWeek: TimetableWeekCode = useMemo(() => {
    if (!share) return 'A';
    return resolveSharedTimetableWeek(share, displayedMondayISO);
  }, [share, displayedMondayISO]);

  const jumpToWeekCode = (targetWeek: TimetableWeekCode) => {
    if (!share || share.rotation !== 'two_week' || displayedWeek === targetWeek) return;
    const nextMon = addDaysISO(displayedMondayISO, 7);
    if (resolveSharedTimetableWeek(share, nextMon) === targetWeek) {
      setWeekOffset((o) => o + 1);
      return;
    }
    const prevMon = addDaysISO(displayedMondayISO, -7);
    if (resolveSharedTimetableWeek(share, prevMon) === targetWeek) {
      setWeekOffset((o) => o - 1);
      return;
    }
    setWeekOffset((o) => o + 1);
  };

  const isHolidayWeekNow = useMemo(() => {
    if (!share || !share.skipHolidayWeeks || share.holidayMondays.length === 0) return false;
    return share.holidayMondays.includes(displayedMondayISO);
  }, [share, displayedMondayISO]);

  const lessonsForWeek = useMemo(() => {
    if (!share) return [];
    return sortTimetableLessons(
      share.lessons.filter(
        (l) =>
          (share.rotation === 'single' ? true : l.week === displayedWeek) &&
          (showBreaksAndReg || (l.kind !== 'break' && l.kind !== 'registration'))
      )
    );
  }, [share, displayedWeek, showBreaksAndReg]);

  const hiddenBreaksCount = useMemo(() => {
    if (!share) return 0;
    return share.lessons.filter(
      (l) =>
        (share.rotation === 'single' ? true : l.week === displayedWeek) &&
        (l.kind === 'break' || l.kind === 'registration')
    ).length;
  }, [share, displayedWeek]);

  const lessonsByDay = useMemo(() => {
    const map = new Map<TimetableDayNumber, TimetableLesson[]>();
    for (const d of TIMETABLE_DAYS) map.set(d.day, []);
    for (const l of lessonsForWeek) map.get(l.day)?.push(l);
    return map;
  }, [lessonsForWeek]);

  const todayStatus = useMemo(() => {
    if (!share || !todayWeekday || isHolidayWeekNow) {
      return { currentId: null, nextId: null };
    }
    const todayLessons = sortTimetableLessons(
      share.lessons.filter(
        (l) =>
          l.day === todayWeekday &&
          (share.rotation === 'single' ? true : l.week === liveWeek) &&
          l.kind !== 'break'
      )
    );
    return getCurrentAndNextLesson(todayLessons, nowHHMM);
  }, [share, todayWeekday, isHolidayWeekNow, liveWeek, nowHHMM]);

  const viewingLiveWeek = weekOffset === 0;

  const handleSaveImage = async () => {
    if (!share || exportingImage) return;
    setExportingImage(true);
    setExportFeedback(null);
    try {
      const outcome = await exportTimetableAsImage(
        {
          childName: share.childName,
          label: share.label,
          schoolName: share.schoolName,
          rotation: share.rotation,
          weekStyle: share.weekStyle,
          week: displayedWeek,
          weekDatesISO: displayedWeekDates,
          weekRangeLabel: displayedWeekRangeLabel,
          todayISO,
          isHolidayWeek: isHolidayWeekNow,
          hideTeachers: share.hideTeachers,
          hideSchool: share.hideSchool,
          includeBreaks: showBreaksAndReg,
          lessons: share.lessons,
        },
        false
      );
      setExportFeedback(outcome === 'downloaded' ? 'Saved timetable image.' : 'Image ready to share.');
      window.setTimeout(() => setExportFeedback(null), 2600);
    } catch {
      setExportFeedback('Could not create image. Try printing instead.');
      window.setTimeout(() => setExportFeedback(null), 3200);
    } finally {
      setExportingImage(false);
    }
  };

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const renderRow = (lsn: TimetableLesson, colDateISO: string) => {
    const isTodayColumn = colDateISO === todayISO;
    const timeRange = formatLessonTimeRange(lsn);
    const roomLabel = formatRoomLabel(lsn.room);
    const isMuted = lsn.kind === 'break' || lsn.kind === 'registration';
    const kitCue = detectPracticalKitCue(lsn.subject, lsn.kind);
    const isNow = isTodayColumn && viewingLiveWeek && todayStatus.currentId === lsn.id;
    const isNext = isTodayColumn && viewingLiveWeek && todayStatus.nextId === lsn.id;
    const teacherText = share && !share.hideTeachers ? lsn.teacher : '';
    const resolvedIng = isCateringSubject(lsn.subject, lsn.kind)
      ? getLessonIngredientsForDate(lsn, colDateISO, todayISO)
      : null;
    const ingItemsForDay = resolvedIng?.items || [];

    return (
      <div
        key={lsn.id}
        className={`flex items-start gap-3 px-4 py-3 transition-colors ${
          isNow
            ? 'bg-[#FFF9DB] dark:bg-[#2A2614]'
            : isMuted
              ? 'bg-[#FAF7EE]/70 dark:bg-[#111A2B]/60 text-stone-500 dark:text-stone-400'
              : ''
        }`}
      >
        <div className="w-[82px] shrink-0 pt-0.5">
          <p
            className={`text-xs font-semibold tabular-nums leading-tight ${
              isNow
                ? 'text-[#203151] dark:text-[#FFCB15]'
                : 'text-stone-700 dark:text-stone-300'
            }`}
          >
            {timeRange || '—'}
          </p>
          {lsn.period && (
            <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 truncate">
              {lsn.period}
            </p>
          )}
          {isNow && (
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#203151] dark:text-[#FFCB15] mt-1">
              Now
            </p>
          )}
          {!isNow && isNext && (
            <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400 mt-1">
              Next
            </p>
          )}
        </div>

        <div className="flex-1 min-w-0">
          <p
            className={`text-sm leading-snug ${
              isMuted
                ? 'font-medium text-stone-600 dark:text-stone-300'
                : 'font-semibold text-stone-900 dark:text-stone-50'
            }`}
          >
            <span>{lsn.subject}</span>
            {roomLabel && (
              <span className="font-medium text-stone-600 dark:text-stone-300">
                {' · '}
                {roomLabel}
              </span>
            )}
            {lsn.kind === 'club' && (
              <span className="text-[11px] font-medium text-brand-700 dark:text-gold-400">
                {' · club'}
              </span>
            )}
            {kitCue && (
              <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                {' · '}
                {kitCue.label}
              </span>
            )}
          </p>
          {teacherText && (
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 truncate">
              {teacherText}
            </p>
          )}
          {ingItemsForDay.length > 0 && (
            <div className="mt-1.5 rounded-lg bg-emerald-50/75 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/50 px-2.5 py-1.5">
              <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                Ingredients needed
              </p>
              <p className="text-[11px] text-stone-700 dark:text-stone-300 mt-0.5 leading-snug">
                {ingItemsForDay.join(', ')}
              </p>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-dvh bg-[#FDFBF5] dark:bg-[#0D1422] text-stone-900 dark:text-stone-100 flex flex-col">
      {/* Slim header — title only, no navigation links */}
      <header className="no-print border-b border-[#E6DFCC] dark:border-[#223250] bg-white/90 dark:bg-[#111A2B]/90 backdrop-blur-xs pt-safe">
        <div className="max-w-5xl mx-auto px-safe py-3 flex items-center justify-between gap-3">
          <span className="font-display text-base font-bold text-[#203151] dark:text-stone-100 whitespace-nowrap shrink-0">
            RememberThings
          </span>

          <div className="flex items-center gap-1.5 shrink-0">
            {isPreview && (
              <button
                type="button"
                onClick={onExitToApp}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-[#DAD1BA] dark:border-[#33486E] text-stone-700 dark:text-stone-200 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47] whitespace-nowrap min-h-[40px]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Close preview
              </button>
            )}
            <button
              type="button"
              onClick={() => setReloadTick((n) => n + 1)}
              aria-label="Refresh timetable"
              title="Refresh timetable"
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white hover:bg-[#F3EEE0] dark:hover:bg-[#1C2B47] transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white hover:bg-[#F3EEE0] dark:hover:bg-[#1C2B47] transition-colors"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-safe py-5 sm:py-7">
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-3 text-sm text-stone-500 dark:text-stone-400">
            <Loader2 className="w-6 h-6 animate-spin text-[#203151] dark:text-[#FFCB15]" />
            <span>Loading timetable…</span>
          </div>
        ) : !share ? (
          <div className="max-w-md mx-auto bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-6 text-center space-y-3">
            <div className="w-10 h-10 rounded-full bg-[#F4EFE0] dark:bg-[#1C2B47] text-stone-600 dark:text-stone-300 mx-auto flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <h1 className="font-display text-lg font-bold text-stone-900 dark:text-stone-50">
              {statusError === 'network'
                ? 'Could not load timetable'
                : 'This timetable link is not active'}
            </h1>
            <p className="text-sm text-stone-600 dark:text-stone-300 leading-relaxed">
              {statusError === 'network'
                ? 'Check your internet connection and tap retry.'
                : 'The link may have been turned off or replaced with a new one. Ask your parent for an updated link.'}
            </p>
            {(statusError === 'network' || isPreview) && (
              <div className="pt-2 flex items-center justify-center gap-2">
                {statusError === 'network' && (
                  <button
                    type="button"
                    onClick={() => setReloadTick((n) => n + 1)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-[#203151] text-white dark:bg-[#FFCB15] dark:text-[#0D1422] min-h-[40px]"
                  >
                    Retry
                  </button>
                )}
                {isPreview && (
                  <button
                    type="button"
                    onClick={onExitToApp}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-[#DAD1BA] dark:border-[#33486E] text-stone-700 dark:text-stone-200 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47] min-h-[40px]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Close preview
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <section className="printable-timetable bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
            {/* Child identity header */}
            <div className="px-4 sm:px-5 py-4 border-b border-[#ECE6D6] dark:border-[#223250] space-y-3">
              <div className="flex items-center gap-3 min-w-0">
                <MemberAvatar
                  name={share.childName}
                  initials={share.childInitials}
                  color={share.childColor}
                  size="lg"
                  className="w-10 h-10 text-sm"
                  ariaHidden
                />
                <div className="min-w-0">
                  <h1 className="font-display text-lg sm:text-xl font-bold text-stone-900 dark:text-stone-50 truncate">
                    {share.childName}&apos;s timetable
                  </h1>
                  <p className="text-xs text-stone-500 dark:text-stone-400 truncate tabular-nums">
                    {[
                      share.label,
                      share.schoolName,
                      share.rotation === 'two_week'
                        ? `${formatWeekLabel(liveWeek, share.weekStyle)} this week`
                        : '1-week timetable',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </div>

              <div className="no-print flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-1 p-0.5 bg-[#FAF7EE] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs">
                    <button
                      type="button"
                      onClick={() => setWeekOffset((o) => o - 1)}
                      aria-label="Previous week"
                      className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-stone-600 dark:text-stone-300 hover:bg-[#ECE6D6] dark:hover:bg-[#1E2E4D]"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setWeekOffset(0)}
                      className={`px-2.5 py-1.5 rounded-lg font-semibold tabular-nums transition-colors whitespace-nowrap ${
                        weekOffset === 0
                          ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                          : 'text-stone-700 dark:text-stone-200'
                      }`}
                    >
                      {weekOffset === 0 ? `This week · ${displayedWeekRangeLabel}` : displayedWeekRangeLabel}
                    </button>
                    <button
                      type="button"
                      onClick={() => setWeekOffset((o) => o + 1)}
                      aria-label="Next week"
                      className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-stone-600 dark:text-stone-300 hover:bg-[#ECE6D6] dark:hover:bg-[#1E2E4D]"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  {share.rotation === 'two_week' && (
                    <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs">
                      {(['A', 'B'] as const).map((wk) => {
                        const isSelected = displayedWeek === wk;
                        const isCurrent = liveWeek === wk && weekOffset === 0;
                        return (
                          <button
                            key={wk}
                            type="button"
                            onClick={() => jumpToWeekCode(wk)}
                            className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap ${
                              isSelected
                                ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                                : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                            }`}
                          >
                            {formatWeekLabel(wk, share.weekStyle)}
                            {isCurrent && (
                              <span className="ml-1 font-normal text-stone-500 dark:text-stone-400">
                                (live)
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs">
                  {(hiddenBreaksCount > 0 || showBreaksAndReg) && (
                    <label className="inline-flex items-center gap-1.5 text-stone-600 dark:text-stone-300 cursor-pointer select-none whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={showBreaksAndReg}
                        onChange={(e) => setShowBreaksAndReg(e.target.checked)}
                        className="rounded border-stone-300 text-[#203151] focus:ring-[#203151]"
                      />
                      Breaks &amp; reg
                    </label>
                  )}

                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={exportingImage}
                      onClick={() => void handleSaveImage()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#DAD1BA] dark:border-[#33486E] text-stone-700 dark:text-stone-200 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47] font-medium whitespace-nowrap min-h-[40px] disabled:opacity-60"
                    >
                      {exportingImage ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      Save image
                    </button>
                    <button
                      type="button"
                      onClick={handlePrint}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#DAD1BA] dark:border-[#33486E] text-stone-700 dark:text-stone-200 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47] font-medium whitespace-nowrap min-h-[40px]"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print
                    </button>
                  </div>

                  <div className="md:hidden inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-lg text-[11px]">
                    <button
                      type="button"
                      onClick={() => setMobileLayout('day')}
                      className={`px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap ${
                        mobileLayout === 'day'
                          ? 'bg-white dark:bg-[#152036] text-stone-900 dark:text-white'
                          : 'text-stone-600 dark:text-stone-400'
                      }`}
                    >
                      Day
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileLayout('week')}
                      className={`px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap ${
                        mobileLayout === 'week'
                          ? 'bg-white dark:bg-[#152036] text-stone-900 dark:text-white'
                          : 'text-stone-600 dark:text-stone-400'
                      }`}
                    >
                      Full week
                    </button>
                  </div>
                </div>
              </div>

              {exportFeedback && (
                <p className="no-print text-xs font-medium text-[#203151] dark:text-[#FFCB15]" role="status">
                  {exportFeedback}
                </p>
              )}
              <p className="hidden print:block text-xs text-stone-500 tabular-nums">
                {displayedWeekRangeLabel}
                {share.rotation === 'two_week'
                  ? ` · ${formatWeekLabel(displayedWeek, share.weekStyle)}`
                  : ''}
              </p>
            </div>

            {isHolidayWeekNow && (
              <div className="px-4 sm:px-5 py-2.5 bg-amber-50/75 dark:bg-amber-950/25 border-b border-amber-200/70 dark:border-amber-900/40 flex items-center gap-2 text-xs text-amber-900 dark:text-amber-300">
                <CalendarOff className="w-3.5 h-3.5 shrink-0" />
                <span>School holiday week · rotation is paused until lessons resume.</span>
              </div>
            )}

            {/* Mobile view (< md, hidden when printing so full week always prints) */}
            <div className="md:hidden print:hidden">
              {mobileLayout === 'day' ? (
                <>
                  <div className="p-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                    <div className="grid grid-cols-5 gap-1">
                      {TIMETABLE_DAYS.map((d) => {
                        const colISO = displayedWeekDates[d.day - 1];
                        const isSelected = selectedDay === d.day;
                        const isToday = colISO === todayISO;
                        const count = lessonsByDay.get(d.day)?.length ?? 0;
                        return (
                          <button
                            key={d.day}
                            type="button"
                            onClick={() => setSelectedDay(d.day)}
                            className={`min-h-[50px] rounded-xl flex flex-col items-center justify-center transition-colors border ${
                              isSelected
                                ? 'bg-[#203151] dark:bg-[#FFCB15] text-white dark:text-[#0D1422] border-[#203151] dark:border-[#FFCB15]'
                                : isToday
                                  ? 'bg-[#FAF6E9] dark:bg-[#1C2B47] text-stone-900 dark:text-stone-100 border-[#E0D6BA] dark:border-[#384E78]'
                                  : 'bg-[#FDFBF5] dark:bg-[#111A2B] text-stone-700 dark:text-stone-300 border-[#ECE6D6] dark:border-[#223250]'
                            }`}
                          >
                            <span className="text-xs font-semibold leading-none">{d.short}</span>
                            <span
                              className={`text-[10px] tabular-nums mt-0.5 leading-none ${
                                isSelected
                                  ? 'text-white/85 dark:text-[#0D1422]/85'
                                  : isToday
                                    ? 'font-bold text-[#203151] dark:text-[#FFCB15]'
                                    : 'text-stone-500 dark:text-stone-400'
                              }`}
                            >
                              {formatShortDate(colISO)}
                            </span>
                            <span
                              className={`text-[10px] tabular-nums mt-0.5 leading-none ${
                                isSelected
                                  ? 'text-white/70 dark:text-[#0D1422]/70'
                                  : 'text-stone-400 dark:text-stone-500'
                              }`}
                            >
                              {count > 0 ? count : '·'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {!todayWeekday && weekOffset === 0 && (
                      <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-2 px-1">
                        Weekend · showing {formatWeekdayWithDate(displayedWeekDates[selectedDay - 1])}
                      </p>
                    )}
                  </div>

                  {(lessonsByDay.get(selectedDay)?.length ?? 0) === 0 ? (
                    <p className="px-4 py-10 text-center text-sm text-stone-500 dark:text-stone-400">
                      No lessons listed for {formatWeekdayWithDate(displayedWeekDates[selectedDay - 1])}.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                      {(lessonsByDay.get(selectedDay) ?? []).map((lsn) =>
                        renderRow(lsn, displayedWeekDates[selectedDay - 1])
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="divide-y divide-[#E6DFCC] dark:divide-[#283A5C]">
                  {TIMETABLE_DAYS.map((d) => {
                    const colISO = displayedWeekDates[d.day - 1];
                    const items = lessonsByDay.get(d.day) ?? [];
                    const isToday = colISO === todayISO;
                    return (
                      <div key={d.day}>
                        <div
                          className={`px-4 py-2 text-xs font-semibold tabular-nums ${
                            isToday
                              ? 'bg-[#FAF6E9] dark:bg-[#1B2A45] text-[#203151] dark:text-[#FFCB15]'
                              : 'bg-[#FDFBF5] dark:bg-[#111A2B] text-stone-700 dark:text-stone-300'
                          }`}
                        >
                          {formatWeekdayWithDate(colISO)}
                          {isToday && ' · Today'}
                        </div>
                        {items.length === 0 ? (
                          <p className="px-4 py-3 text-xs text-stone-400 dark:text-stone-500">
                            No lessons listed
                          </p>
                        ) : (
                          <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                            {items.map((lsn) => renderRow(lsn, colISO))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Desktop 5-column grid (md+ and always visible when printing) */}
            <div className="hidden md:grid md:grid-cols-5 print:grid print:grid-cols-5 divide-x divide-[#ECE6D6] dark:divide-[#223250]">
              {TIMETABLE_DAYS.map((d) => {
                const colISO = displayedWeekDates[d.day - 1];
                const items = lessonsByDay.get(d.day) ?? [];
                const isToday = colISO === todayISO;
                return (
                  <div
                    key={d.day}
                    className={`min-w-0 flex flex-col ${
                      isToday ? 'bg-[#FAF6E9]/55 dark:bg-[#192742]/65' : ''
                    }`}
                  >
                    <div className="px-3 py-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                      <span
                        className={`text-xs font-bold tabular-nums ${
                          isToday
                            ? 'text-[#203151] dark:text-[#FFCB15]'
                            : 'text-stone-800 dark:text-stone-100'
                        }`}
                      >
                        {formatWeekdayWithDate(colISO)}
                      </span>
                      {isToday && (
                        <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wide text-[#203151]/75 dark:text-[#FFCB15]/85">
                          Today
                        </span>
                      )}
                    </div>

                    <div className="p-2 space-y-1.5 flex-1">
                      {items.length === 0 ? (
                        <p className="py-6 text-center text-[11px] text-stone-400 dark:text-stone-500">
                          No lessons
                        </p>
                      ) : (
                        items.map((lsn) => {
                          const timeRange = formatLessonTimeRange(lsn);
                          const roomLabel = formatRoomLabel(lsn.room, true);
                          const isMuted = lsn.kind === 'break' || lsn.kind === 'registration';
                          const kitCue = detectPracticalKitCue(lsn.subject, lsn.kind);
                          const isNow = isToday && todayStatus.currentId === lsn.id;
                          const isNext = isToday && todayStatus.nextId === lsn.id;
                          const teacherText = !share.hideTeachers ? lsn.teacher : '';
                          const resolvedIng = isCateringSubject(lsn.subject, lsn.kind)
                            ? getLessonIngredientsForDate(lsn, colISO, todayISO)
                            : null;
                          const ingItemsForDay = resolvedIng?.items || [];

                          return (
                            <div
                              key={lsn.id}
                              className={`rounded-xl border p-2.5 ${
                                isNow
                                  ? 'bg-[#FFF9DB] dark:bg-[#2A2614] border-[#E8C547] dark:border-[#8C731D]'
                                  : isMuted
                                    ? 'bg-[#FAF7EE]/80 dark:bg-[#111A2B]/70 border-[#ECE6D6] dark:border-[#223250]'
                                    : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#2A3D61]'
                              }`}
                            >
                              {(timeRange || lsn.period || isNow || isNext) && (
                                <div className="flex items-center justify-between gap-1 text-[10px] tabular-nums">
                                  <span className="font-medium text-stone-500 dark:text-stone-400 truncate">
                                    {[timeRange, lsn.period].filter(Boolean).join(' · ')}
                                  </span>
                                  {isNow && (
                                    <span className="font-bold uppercase text-[#203151] dark:text-[#FFCB15] shrink-0">
                                      Now
                                    </span>
                                  )}
                                  {!isNow && isNext && (
                                    <span className="font-semibold uppercase text-stone-500 dark:text-stone-400 shrink-0">
                                      Next
                                    </span>
                                  )}
                                </div>
                              )}
                              <p
                                className={`text-xs leading-snug mt-0.5 break-words ${
                                  isMuted
                                    ? 'font-medium text-stone-600 dark:text-stone-400'
                                    : 'font-semibold text-stone-900 dark:text-stone-50'
                                }`}
                              >
                                <span>{lsn.subject}</span>
                                {roomLabel && (
                                  <span className="font-medium text-stone-600 dark:text-stone-300">
                                    {' · '}
                                    {roomLabel}
                                  </span>
                                )}
                              </p>
                              {(teacherText || kitCue) && (
                                <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 truncate">
                                  {teacherText}
                                  {teacherText && kitCue && ' · '}
                                  {kitCue && (
                                    <span className="text-amber-700 dark:text-amber-400 font-medium">
                                      {kitCue.label}
                                    </span>
                                  )}
                                </p>
                              )}
                              {ingItemsForDay.length > 0 && (
                                <div className="mt-1 rounded-md bg-emerald-50/75 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-900/50 px-2 py-1">
                                  <p className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                                    Ingredients needed
                                  </p>
                                  <p className="text-[10px] text-stone-600 dark:text-stone-300 line-clamp-3 leading-snug">
                                    {ingItemsForDay.join(', ')}
                                  </p>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>

      <footer className="no-print max-w-5xl w-full mx-auto px-safe py-4 text-center text-[11px] text-stone-400 dark:text-stone-500 flex flex-col sm:flex-row items-center justify-center gap-2 pb-[max(1rem,var(--safe-bottom))]">
        <span>Tip: Add this page to your phone home screen for one-tap access.</span>
      </footer>
    </div>
  );
}
