import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarOff,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  MapPin,
  Plus,
  Shirt,
} from 'lucide-react';
import { useFamily } from '../../context/FamilyContext';
import { CATEGORY_MAP } from '../../data/categories';
import type { EventCategory, FamilyEvent, TimetableDayNumber, TimetableWeekCode } from '../../types';
import {
  addDaysISO,
  diffDaysISO,
  expandEventsInRange,
  formatCountdown,
  formatDateRange,
  formatShortDate,
} from '../../utils/dateUtils';
import { findSchoolDayOffReason } from '../../utils/schoolCalendarUtils';
import {
  formatDayName,
  formatLessonTimeRange,
  formatWeekLabel,
  getLessonIngredientsForDate,
  getMondayOfWeekISO,
  getWeekDateRangeLabel,
  getWeekDatesISO,
  getWeekdayNumber,
  isCateringSubject,
  isPeKitSubject,
  resolveActiveTimetableWeek,
  sortTimetableLessons,
  TIMETABLE_DAYS,
} from '../../utils/timetableUtils';
import { MemberAvatar, MemberAvatarStack } from '../MemberAvatar';
import type { DisplayFocusRequest } from './kitchenTypes';

type SchoolTab = 'timetable' | 'events' | 'terms';

interface KitchenSchoolPanelProps {
  todayISO: string;
  isLarge: boolean;
  focusRequest?: DisplayFocusRequest | null;
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
  onEditEvent: (event: FamilyEvent) => void;
}

const TERM_CATS = new Set<EventCategory>(['school_holiday', 'inset', 'bank_holiday']);

export function KitchenSchoolPanel({
  todayISO,
  isLarge,
  focusRequest,
  onAddEvent,
  onEditEvent,
}: KitchenSchoolPanelProps) {
  const { profiles, events: allEvents, timetables, publicBankHolidays } = useFamily();
  const events = useMemo(() => allEvents.filter((ev) => !ev.isPrivate), [allEvents]);
  const [subTab, setSubTab] = useState<SchoolTab>('timetable');
  const [weekMondayISO, setWeekMondayISO] = useState<string>(() => getMondayOfWeekISO(todayISO));
  const [selectedDay, setSelectedDay] = useState<TimetableDayNumber>(
    () => getWeekdayNumber(todayISO) ?? 1
  );
  const [selectedTimetableId, setSelectedTimetableId] = useState<string>('');
  const [manualWeekOverride, setManualWeekOverride] = useState<TimetableWeekCode | null>(null);
  const [highlightedLessonId, setHighlightedLessonId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!focusRequest) return;
    setSubTab('timetable');
    setManualWeekOverride(null);
    if (focusRequest.dateISO) {
      setWeekMondayISO(getMondayOfWeekISO(focusRequest.dateISO));
      const wd = getWeekdayNumber(focusRequest.dateISO);
      if (wd) setSelectedDay(wd);
    }
    if (focusRequest.childId) {
      const match = timetables.find((t) => t.childId === focusRequest.childId);
      if (match) setSelectedTimetableId(match.id);
    }
    if (focusRequest.lessonId) {
      setHighlightedLessonId(focusRequest.lessonId);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => {
        highlightTimerRef.current = null;
        setHighlightedLessonId(null);
      }, 2800);
    }
  }, [focusRequest, timetables]);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const allChildIds = useMemo(
    () => profiles.filter((p) => p.role === 'child').map((p) => p.id),
    [profiles]
  );

  const activeTimetable = useMemo(() => {
    if (timetables.length === 0) return null;
    if (selectedTimetableId) {
      const found = timetables.find((t) => t.id === selectedTimetableId);
      if (found) return found;
    }
    return timetables[0];
  }, [timetables, selectedTimetableId]);

  const weekDates = useMemo(() => getWeekDatesISO(weekMondayISO), [weekMondayISO]);

  const activeWeekCode: TimetableWeekCode = useMemo(() => {
    if (manualWeekOverride) return manualWeekOverride;
    if (!activeTimetable) return 'A';
    return resolveActiveTimetableWeek(activeTimetable, weekMondayISO, events);
  }, [manualWeekOverride, activeTimetable, weekMondayISO, events]);

  const dayOffByDate = useMemo(() => {
    const map = new Map<string, ReturnType<typeof findSchoolDayOffReason>>();
    const memberIds = activeTimetable?.childId ? [activeTimetable.childId] : [];
    for (const iso of weekDates) {
      map.set(iso, findSchoolDayOffReason(iso, memberIds, events, publicBankHolidays, allChildIds));
    }
    return map;
  }, [weekDates, activeTimetable, events, publicBankHolidays, allChildIds]);

  const selectedDayISO = weekDates[selectedDay - 1] || todayISO;
  const selectedDayOff = dayOffByDate.get(selectedDayISO) ?? null;

  const dayLessons = useMemo(() => {
    if (!activeTimetable) return [];
    const targetWeek = activeTimetable.rotation === 'two_week' ? activeWeekCode : 'A';
    const matching = activeTimetable.lessons.filter(
      (l) => l.week === targetWeek && l.day === selectedDay
    );
    return sortTimetableLessons(matching);
  }, [activeTimetable, activeWeekCode, selectedDay]);

  // Upcoming school & sports events (next 120 days)
  const upcomingSchoolEvents = useMemo(() => {
    const endISO = addDaysISO(todayISO, 120);
    return expandEventsInRange(events, todayISO, endISO)
      .filter((o) => o.event.category === 'school' || o.event.category === 'sports')
      .sort((a, b) => {
        if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
        if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
        return (a.event.startTime || '').localeCompare(b.event.startTime || '');
      });
  }, [events, todayISO]);

  // Upcoming terms, holidays, INSET days, and UK bank holidays (next 270 days)
  const upcomingTerms = useMemo(() => {
    const endISO = addDaysISO(todayISO, 270);
    const items: Array<{
      key: string;
      title: string;
      startDate: string;
      endDate: string;
      category: EventCategory;
      event?: FamilyEvent;
      official?: boolean;
    }> = [];

    const bankEventDates = new Set<string>();
    for (const ev of events) {
      if (!TERM_CATS.has(ev.category)) continue;
      if (ev.endDate < todayISO || ev.startDate > endISO) continue;
      if (ev.category === 'bank_holiday') bankEventDates.add(ev.startDate);
      items.push({
        key: ev.id,
        title: ev.title,
        startDate: ev.startDate,
        endDate: ev.endDate,
        category: ev.category,
        event: ev,
      });
    }

    for (const bh of publicBankHolidays) {
      if (bh.date < todayISO || bh.date > endISO) continue;
      if (bankEventDates.has(bh.date)) continue;
      items.push({
        key: `bh-${bh.date}-${bh.title}`,
        title: bh.title,
        startDate: bh.date,
        endDate: bh.date,
        category: 'bank_holiday',
        official: true,
      });
    }

    items.sort((a, b) => {
      if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
      return a.title.localeCompare(b.title);
    });
    return items;
  }, [events, publicBankHolidays, todayISO]);

  const jumpToThisWeek = () => {
    setManualWeekOverride(null);
    setWeekMondayISO(getMondayOfWeekISO(todayISO));
    setSelectedDay(getWeekdayNumber(todayISO) ?? 1);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Sub-navigation + Child picker */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label="School sections"
          className="inline-flex items-center bg-[#F4EFE0] dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl p-1"
        >
          {(
            [
              { id: 'timetable', label: 'Timetable' },
              { id: 'events', label: 'School events' },
              { id: 'terms', label: 'Terms & holidays' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={subTab === tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors ${
                subTab === tab.id
                  ? 'bg-white dark:bg-gold-400 text-brand-900 dark:text-brand-950 shadow-xs'
                  : 'text-stone-600 dark:text-stone-300 hover:text-brand-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {subTab === 'timetable' && timetables.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            {timetables.map((tt) => {
              const child = profileMap.get(tt.childId);
              const active = tt.id === activeTimetable?.id;
              return (
                <button
                  key={tt.id}
                  type="button"
                  onClick={() => {
                    setSelectedTimetableId(tt.id);
                    setManualWeekOverride(null);
                  }}
                  className={`min-h-[42px] px-3 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-brand-50 dark:bg-brand-900/60 border-brand-400 dark:border-gold-400 text-brand-900 dark:text-gold-300'
                      : 'bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]'
                  }`}
                >
                  <MemberAvatar profile={child} name={child?.name || tt.label || 'Child'} size="xs" />
                  <span>{child?.name || tt.label || 'Timetable'}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* TIMETABLE SUB-TAB */}
      {subTab === 'timetable' && (
        <div className="flex-1 min-h-0 flex flex-col gap-3">
          {!activeTimetable ? (
            <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-8 text-center flex flex-col items-center justify-center gap-2 flex-1">
              <GraduationCap className="w-8 h-8 text-stone-400" />
              <p className={`font-display font-bold text-stone-800 dark:text-stone-100 ${isLarge ? 'text-xl' : 'text-lg'}`}>
                No school timetables saved yet
              </p>
              <p className="text-sm text-stone-500 dark:text-stone-400 max-w-md">
                Exit Display mode on your phone or computer to add or import a timetable, and it will appear here automatically.
              </p>
            </section>
          ) : (
            <>
              {/* Week & Day selector bar */}
              <section className="shrink-0 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setWeekMondayISO((cur) => addDaysISO(cur, -7));
                        setManualWeekOverride(null);
                      }}
                      aria-label="Previous week"
                      className="min-h-[42px] min-w-[42px] rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-[#FDFBF5] dark:bg-[#111A2B] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] flex items-center justify-center transition-colors"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <div className="px-2 min-w-0">
                      <p className={`font-display font-bold text-brand-900 dark:text-white truncate tabular-nums ${isLarge ? 'text-lg' : 'text-base'}`}>
                        {getWeekDateRangeLabel(weekMondayISO)}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                        {profileMap.get(activeTimetable.childId)?.name || activeTimetable.label}
                        {activeTimetable.schoolName ? ` · ${activeTimetable.schoolName}` : ''}
                        {activeTimetable.rotation === 'two_week'
                          ? ` · ${formatWeekLabel(activeWeekCode, activeTimetable.weekStyle)}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setWeekMondayISO((cur) => addDaysISO(cur, 7));
                        setManualWeekOverride(null);
                      }}
                      aria-label="Next week"
                      className="min-h-[42px] min-w-[42px] rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-[#FDFBF5] dark:bg-[#111A2B] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] flex items-center justify-center transition-colors"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {activeTimetable.rotation === 'two_week' && (
                      <div className="inline-flex items-center bg-[#F4EFE0] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl p-0.5">
                        {(['A', 'B'] as const).map((wk) => (
                          <button
                            key={wk}
                            type="button"
                            onClick={() => setManualWeekOverride(wk)}
                            className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                              activeWeekCode === wk
                                ? 'bg-white dark:bg-gold-400 text-brand-900 dark:text-brand-950 shadow-xs'
                                : 'text-stone-600 dark:text-stone-300'
                            }`}
                          >
                            {formatWeekLabel(wk, activeTimetable.weekStyle, true)}
                          </button>
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={jumpToThisWeek}
                      className="min-h-[42px] px-3 rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-[#FDFBF5] dark:bg-[#111A2B] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] text-xs font-semibold whitespace-nowrap transition-colors"
                    >
                      Today
                    </button>
                  </div>
                </div>

                {/* Day selector buttons (Mon–Fri) */}
                <div className="grid grid-cols-5 gap-1.5">
                  {TIMETABLE_DAYS.map((d) => {
                    const iso = weekDates[d.day - 1];
                    const isToday = iso === todayISO;
                    const isSelected = selectedDay === d.day;
                    const offReason = iso ? dayOffByDate.get(iso) : null;
                    return (
                      <button
                        key={d.day}
                        type="button"
                        onClick={() => setSelectedDay(d.day)}
                        aria-pressed={isSelected}
                        className={`min-h-[52px] px-2 py-1.5 rounded-xl border text-center flex flex-col items-center justify-center transition-colors ${
                          isSelected
                            ? 'bg-brand-700 dark:bg-gold-400 border-brand-700 dark:border-gold-400 text-white dark:text-brand-950'
                            : offReason
                              ? 'bg-[#FDFBF5] dark:bg-[#0D1422] border-[#E6DFCC] dark:border-[#223250] text-stone-400 dark:text-stone-500'
                              : 'bg-[#FDFBF5] dark:bg-[#111A2B] border-[#E6DFCC] dark:border-[#283A5C] text-stone-800 dark:text-stone-100 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]'
                        }`}
                      >
                        <span className={`font-semibold leading-tight ${isLarge ? 'text-sm' : 'text-xs sm:text-sm'}`}>
                          <span className="sm:hidden">{d.short}</span>
                          <span className="hidden sm:inline">{d.full}</span>
                        </span>
                        <span
                          className={`text-[11px] tabular-nums leading-tight mt-0.5 ${
                            isSelected
                              ? 'opacity-90'
                              : isToday
                                ? 'text-brand-700 dark:text-gold-400 font-bold'
                                : 'text-stone-500 dark:text-stone-400'
                          }`}
                        >
                          {offReason ? 'Off' : iso ? formatShortDate(iso) : ''}
                          {isToday && !offReason ? ' · Today' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Selected day lessons */}
              <section className="flex-1 min-h-0 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden flex flex-col">
                <div className="shrink-0 px-4 sm:px-5 py-3 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80 flex items-center justify-between gap-2">
                  <h2 className={`font-display font-bold text-brand-900 dark:text-white ${isLarge ? 'text-xl' : 'text-base sm:text-lg'}`}>
                    {formatDayName(selectedDay)} · {formatShortDate(selectedDayISO)}
                  </h2>
                  <span className="text-xs sm:text-sm text-stone-500 dark:text-stone-400 tabular-nums">
                    {selectedDayOff ? selectedDayOff.title : `${dayLessons.length} periods`}
                  </span>
                </div>

                {selectedDayOff ? (
                  <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-2 text-slate-400 opacity-75">
                    <CalendarOff className="w-8 h-8 opacity-75" />
                    <p className={`font-display font-bold text-stone-700 dark:text-stone-300 ${isLarge ? 'text-xl' : 'text-lg'}`}>
                      No lessons - {selectedDayOff.title}
                    </p>
                    <p className="text-sm">{selectedDayOff.kindLabel}</p>
                  </div>
                ) : dayLessons.length === 0 ? (
                  <div className="flex-1 flex items-center justify-center p-8 text-stone-500 dark:text-stone-400 text-sm">
                    No lessons recorded for {formatDayName(selectedDay)}.
                  </div>
                ) : (
                  <ul className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                    {dayLessons.map((lesson) => {
                      const timeStr = formatLessonTimeRange(lesson);
                      const isBreak = lesson.kind === 'break';
                      const isPe = isPeKitSubject(lesson.subject, lesson.kind);
                      const isFood = isCateringSubject(lesson.subject, lesson.kind);
                      const isHighlighted = highlightedLessonId === lesson.id;
                      const ing = isFood
                        ? getLessonIngredientsForDate(lesson, selectedDayISO, todayISO)
                        : null;
                      return (
                        <li
                          key={lesson.id}
                          className={`px-4 sm:px-5 py-3 flex items-start gap-3.5 transition-colors ${
                            isHighlighted
                              ? 'bg-gold-50/90 dark:bg-gold-400/15 ring-2 ring-inset ring-gold-400/80'
                              : isBreak
                                ? 'bg-[#FDFBF5]/60 dark:bg-[#111A2B]/50 opacity-80'
                                : ''
                          }`}
                        >
                          <div className={`shrink-0 tabular-nums pt-0.5 ${isLarge ? 'w-24 text-sm' : 'w-20 text-xs sm:text-sm'}`}>
                            <span className="font-semibold text-brand-800 dark:text-gold-400 block leading-tight">
                              {lesson.period || (isBreak ? 'Break' : 'Lesson')}
                            </span>
                            {timeStr && (
                              <span className="text-xs text-stone-500 dark:text-stone-400">
                                {timeStr}
                              </span>
                            )}
                          </div>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                              <span
                                className={`font-semibold text-stone-900 dark:text-stone-50 leading-snug ${
                                  isLarge ? 'text-lg sm:text-xl' : 'text-sm sm:text-base'
                                }`}
                              >
                                {lesson.subject}
                              </span>
                              {isPe && (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                                  <Shirt className="w-3.5 h-3.5" />
                                  PE kit
                                </span>
                              )}
                              {isFood && ing && (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                                  <ChefHat className="w-3.5 h-3.5" />
                                  Ingredients
                                </span>
                              )}
                            </div>

                            {(lesson.room || lesson.teacher) && (
                              <p className={`text-stone-500 dark:text-stone-400 ${isLarge ? 'text-sm' : 'text-xs sm:text-sm'}`}>
                                {[lesson.room, lesson.teacher].filter(Boolean).join(' · ')}
                              </p>
                            )}

                            {ing && ing.items.length > 0 && (
                              <p className={`text-amber-900 dark:text-amber-200 leading-snug pt-0.5 ${isLarge ? 'text-sm' : 'text-xs sm:text-sm'}`}>
                                Bring: {ing.items.join(' · ')}
                              </p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* SCHOOL EVENTS SUB-TAB */}
      {subTab === 'events' && (
        <section className="flex-1 min-h-0 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden flex flex-col">
          <div className="shrink-0 px-4 sm:px-5 py-3 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80 flex items-center justify-between gap-2">
            <h2 className={`font-display font-bold text-brand-900 dark:text-white ${isLarge ? 'text-xl' : 'text-base sm:text-lg'}`}>
              Upcoming school &amp; sports
            </h2>
            <button
              type="button"
              onClick={() => onAddEvent({ date: todayISO, category: 'school' })}
              className="min-h-[40px] px-3 rounded-xl text-xs sm:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add
            </button>
          </div>

          {upcomingSchoolEvents.length === 0 ? (
            <div className="flex-1 flex items-center justify-center p-8 text-stone-500 dark:text-stone-400 text-sm">
              No upcoming school or sports events in the next 4 months.
            </div>
          ) : (
            <ul className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#ECE6D6] dark:divide-[#223250]">
              {upcomingSchoolEvents.map((occ) => {
                const cat = CATEGORY_MAP[occ.event.category] || CATEGORY_MAP.school;
                const days = diffDaysISO(todayISO, occ.startDate);
                return (
                  <li key={occ.occurrenceKey}>
                    <button
                      type="button"
                      onClick={() => onEditEvent(occ.event)}
                      className="w-full min-h-[58px] px-4 sm:px-5 py-3 text-left flex items-center gap-3.5 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors"
                    >
                      <div className={`shrink-0 tabular-nums ${isLarge ? 'w-24 text-sm' : 'w-20 text-xs sm:text-sm'}`}>
                        <span className="font-semibold text-brand-800 dark:text-gold-400 block leading-tight">
                          {formatShortDate(occ.startDate)}
                        </span>
                        <span className="text-xs text-stone-500 dark:text-stone-400">
                          {days <= 0 ? 'Today' : formatCountdown(days)}
                        </span>
                      </div>

                      <MemberAvatarStack
                        memberIds={occ.event.memberIds}
                        profileMap={profileMap}
                        size={isLarge ? 'md' : 'sm'}
                        max={2}
                      />

                      <div className="min-w-0 flex-1">
                        <p className={`font-semibold text-stone-900 dark:text-stone-50 truncate ${isLarge ? 'text-lg' : 'text-sm sm:text-base'}`}>
                          {occ.event.title}
                        </p>
                        <p className={`text-stone-500 dark:text-stone-400 truncate ${isLarge ? 'text-sm' : 'text-xs'}`}>
                          {cat.label}
                          {!occ.event.allDay && occ.event.startTime
                            ? ` · ${occ.event.startTime}${occ.event.endTime ? `–${occ.event.endTime}` : ''}`
                            : ' · All day'}
                          {occ.event.location ? ` · ${occ.event.location}` : ''}
                        </p>
                      </div>

                      {occ.event.location && (
                        <MapPin className="w-4 h-4 text-stone-400 shrink-0 hidden sm:block" />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* TERMS & HOLIDAYS SUB-TAB */}
      {subTab === 'terms' && (
        <section className="flex-1 min-h-0 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden flex flex-col">
          <div className="shrink-0 px-4 sm:px-5 py-3 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80 flex items-center justify-between gap-2">
            <h2 className={`font-display font-bold text-brand-900 dark:text-white ${isLarge ? 'text-xl' : 'text-base sm:text-lg'}`}>
              Holidays, INSET &amp; bank holidays
            </h2>
            <button
              type="button"
              onClick={() => onAddEvent({ date: todayISO, category: 'school_holiday' })}
              className="min-h-[40px] px-3 rounded-xl text-xs sm:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add
            </button>
          </div>

          {upcomingTerms.length === 0 ? (
            <div className="flex-1 flex items-center justify-center p-8 text-stone-500 dark:text-stone-400 text-sm">
              No upcoming term breaks, INSET days, or bank holidays saved.
            </div>
          ) : (
            <ul className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#ECE6D6] dark:divide-[#223250]">
              {upcomingTerms.map((item) => {
                const cat = CATEGORY_MAP[item.category] || CATEGORY_MAP.school_holiday;
                const daysAway = diffDaysISO(todayISO, item.startDate);
                const isActiveNow = item.startDate <= todayISO && item.endDate >= todayISO;
                const RowInner = (
                  <div className="w-full min-h-[58px] px-4 sm:px-5 py-3 flex items-center gap-3.5 text-left">
                    <div className={`shrink-0 tabular-nums ${isLarge ? 'w-28 text-sm' : 'w-24 text-xs sm:text-sm'}`}>
                      <span className="font-semibold text-brand-800 dark:text-gold-400 block leading-tight">
                        {isActiveNow ? 'Now on' : formatCountdown(daysAway)}
                      </span>
                      <span className="text-xs text-stone-500 dark:text-stone-400">
                        {formatDateRange(item.startDate, item.endDate)}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className={`font-semibold text-stone-900 dark:text-stone-50 truncate ${isLarge ? 'text-lg' : 'text-sm sm:text-base'}`}>
                        {item.title}
                      </p>
                      <p className={`text-stone-500 dark:text-stone-400 truncate ${isLarge ? 'text-sm' : 'text-xs'}`}>
                        {item.official ? 'UK bank holiday' : cat.label}
                        {item.event?.childcareNeeded ? ' · Childcare cover needed' : ''}
                      </p>
                    </div>

                    {item.event?.childcareNeeded && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                        <AlertCircle className="w-4 h-4" />
                        <span className="hidden sm:inline">Cover</span>
                      </span>
                    )}
                  </div>
                );

                return (
                  <li key={item.key}>
                    {item.event ? (
                      <button
                        type="button"
                        onClick={() => onEditEvent(item.event!)}
                        className="w-full hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors"
                      >
                        {RowInner}
                      </button>
                    ) : (
                      RowInner
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
