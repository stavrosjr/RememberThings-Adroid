import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Star } from 'lucide-react';
import { useFamily } from '../../context/FamilyContext';
import {
  DEFAULT_WORK_SHIFT_BADGE_CLASS,
  getCustomShiftBadgeStyle,
  isAdultWorkRole,
  WORK_DAY_OFF_BADGE_CLASS,
} from '../../data/categories';
import type { EventCategory, FamilyEvent } from '../../types';
import {
  expandEventsInRange,
  formatDayHeading,
  getMondayStartMonthGrid,
  getMonthLabel,
  parseISODate,
} from '../../utils/dateUtils';
import {
  calculateWorkEventDurationMinutes,
  formatWorkDurationCompact,
  formatWorkRotaDisplayTitle,
  getWorkShiftBadgeCode,
  isWorkRotaDayOff,
  isWorkRotaEvent,
  isWorkRotaStarred,
} from '../../utils/workRotaUtils';
import { MemberAvatar, MemberAvatarStack } from '../MemberAvatar';
import { WEEKDAYS, type DisplayFocusRequest } from './kitchenTypes';

interface KitchenWorkPanelProps {
  todayISO: string;
  isLarge: boolean;
  focusRequest?: DisplayFocusRequest | null;
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
  onEditEvent: (event: FamilyEvent) => void;
}

export function KitchenWorkPanel({
  todayISO,
  isLarge,
  focusRequest,
  onAddEvent,
  onEditEvent,
}: KitchenWorkPanelProps) {
  const { profiles, events: allEvents, workRotas, theme } = useFamily();
  const events = useMemo(() => allEvents.filter((ev) => !ev.isPrivate), [allEvents]);
  const isDark = theme === 'dark';

  const [monthCursor, setMonthCursor] = useState<{ year: number; month: number }>(() => {
    const d = parseISODate(todayISO);
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [selectedDayISO, setSelectedDayISO] = useState<string>(todayISO);
  const [personFilter, setPersonFilter] = useState<string>('all');
  const [highlightedEventId, setHighlightedEventId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.dateISO) {
      const d = parseISODate(focusRequest.dateISO);
      setMonthCursor({ year: d.getFullYear(), month: d.getMonth() });
      setSelectedDayISO(focusRequest.dateISO);
    }
    if (focusRequest.memberId) {
      setPersonFilter(focusRequest.memberId);
    } else if (focusRequest.eventId) {
      setPersonFilter('all');
    }
    if (focusRequest.eventId) {
      setHighlightedEventId(focusRequest.eventId);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => {
        highlightTimerRef.current = null;
        setHighlightedEventId(null);
      }, 2800);
    }
  }, [focusRequest]);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const adultProfiles = useMemo(() => {
    const workMemberIds = new Set<string>();
    for (const ev of events) {
      if (ev.category === 'work') ev.memberIds.forEach((id) => workMemberIds.add(id));
    }
    return profiles.filter((p) => isAdultWorkRole(p.role) || workMemberIds.has(p.id));
  }, [profiles, events]);

  const rotaDefaultsByProfile = useMemo(() => {
    const map = new Map<string, (typeof workRotas)[number]['defaultShifts']>();
    for (const r of workRotas) {
      map.set(r.profileId, r.defaultShifts);
    }
    return map;
  }, [workRotas]);

  const monthCells = useMemo(
    () => getMondayStartMonthGrid(monthCursor.year, monthCursor.month),
    [monthCursor.year, monthCursor.month]
  );

  const monthWorkOccs = useMemo(() => {
    if (monthCells.length === 0) return [];
    const start = monthCells[0].iso;
    const end = monthCells[monthCells.length - 1].iso;
    return expandEventsInRange(events, start, end).filter((occ) => {
      if (occ.event.category !== 'work') return false;
      if (personFilter === 'all') return true;
      return occ.event.memberIds.includes(personFilter);
    });
  }, [events, monthCells, personFilter]);

  const occsByDate = useMemo(() => {
    const map = new Map<string, typeof monthWorkOccs>();
    for (const cell of monthCells) {
      const list = monthWorkOccs.filter((o) => o.startDate <= cell.iso && o.endDate >= cell.iso);
      list.sort((a, b) => {
        const aOff = isWorkRotaDayOff(a.event);
        const bOff = isWorkRotaDayOff(b.event);
        if (aOff !== bOff) return aOff ? 1 : -1;
        return (a.event.startTime || '').localeCompare(b.event.startTime || '');
      });
      map.set(cell.iso, list);
    }
    return map;
  }, [monthCells, monthWorkOccs]);

  const selectedDayOccs = useMemo(() => {
    const cached = occsByDate.get(selectedDayISO);
    if (cached) return cached;
    return expandEventsInRange(events, selectedDayISO, selectedDayISO).filter((occ) => {
      if (occ.event.category !== 'work') return false;
      if (personFilter === 'all') return true;
      return occ.event.memberIds.includes(personFilter);
    });
  }, [occsByDate, events, selectedDayISO, personFilter]);

  // Hours summary for the current visible month
  const monthSummary = useMemo(() => {
    let shiftCount = 0;
    let totalMinutes = 0;
    const monthStart = `${monthCursor.year}-${String(monthCursor.month + 1).padStart(2, '0')}-01`;
    const lastDay = new Date(monthCursor.year, monthCursor.month + 1, 0).getDate();
    const monthEnd = `${monthCursor.year}-${String(monthCursor.month + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

    for (const occ of monthWorkOccs) {
      if (occ.startDate < monthStart || occ.startDate > monthEnd) continue;
      if (isWorkRotaDayOff(occ.event)) continue;
      shiftCount += 1;
      const pid = occ.event.memberIds[0];
      const defaults = pid ? rotaDefaultsByProfile.get(pid) : undefined;
      totalMinutes += calculateWorkEventDurationMinutes(occ.event, defaults);
    }
    return { shiftCount, totalMinutes };
  }, [monthWorkOccs, monthCursor, rotaDefaultsByProfile]);

  const stepMonth = (delta: number) => {
    setMonthCursor((cur) => {
      const d = new Date(cur.year, cur.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };

  const jumpToday = () => {
    const d = parseISODate(todayISO);
    setMonthCursor({ year: d.getFullYear(), month: d.getMonth() });
    setSelectedDayISO(todayISO);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Month header + Person filter */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => stepMonth(-1)}
            aria-label="Previous month"
            className="min-h-[42px] min-w-[42px] rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-white dark:bg-[#152036] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] flex items-center justify-center transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="px-2">
            <h2 className={`font-display font-bold text-brand-900 dark:text-white leading-tight ${isLarge ? 'text-xl' : 'text-lg'}`}>
              {getMonthLabel(monthCursor.year, monthCursor.month)}
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
              {monthSummary.shiftCount} {monthSummary.shiftCount === 1 ? 'shift' : 'shifts'}
              {monthSummary.totalMinutes > 0
                ? ` · ${formatWorkDurationCompact(monthSummary.totalMinutes)}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => stepMonth(1)}
            aria-label="Next month"
            className="min-h-[42px] min-w-[42px] rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-white dark:bg-[#152036] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] flex items-center justify-center transition-colors"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={jumpToday}
            className="min-h-[42px] px-3 rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-white dark:bg-[#152036] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] text-xs sm:text-sm font-semibold transition-colors"
          >
            Today
          </button>
        </div>

        {adultProfiles.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            <button
              type="button"
              onClick={() => setPersonFilter('all')}
              className={`min-h-[40px] px-3 rounded-xl border text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors ${
                personFilter === 'all'
                  ? 'bg-brand-50 dark:bg-brand-900/60 border-brand-400 dark:border-gold-400 text-brand-900 dark:text-gold-300'
                  : 'bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#283A5C] text-stone-700 dark:text-stone-200'
              }`}
            >
              Everyone
            </button>
            {adultProfiles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPersonFilter(p.id)}
                className={`min-h-[40px] px-3 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  personFilter === p.id
                    ? 'bg-brand-50 dark:bg-brand-900/60 border-brand-400 dark:border-gold-400 text-brand-900 dark:text-gold-300'
                    : 'bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#283A5C] text-stone-700 dark:text-stone-200'
                }`}
              >
                <MemberAvatar profile={p} name={p.name} size="xs" />
                <span>{p.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Month grid + Selected day panel */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        <section className="lg:col-span-8 xl:col-span-9 min-h-0 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden flex flex-col">
          <div className="grid grid-cols-7 shrink-0 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B]">
            {WEEKDAYS.map((wd, idx) => (
              <div
                key={wd}
                className={`py-2 text-center text-xs font-semibold ${
                  idx >= 5 ? 'text-stone-400 dark:text-stone-500' : 'text-stone-600 dark:text-stone-300'
                }`}
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="flex-1 min-h-0 grid grid-cols-7 grid-rows-6 divide-x divide-y divide-[#ECE6D6] dark:divide-[#223250]">
            {monthCells.map((cell) => {
              const isToday = cell.iso === todayISO;
              const isSelected = cell.iso === selectedDayISO;
              const occs = occsByDate.get(cell.iso) || [];
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => setSelectedDayISO(cell.iso)}
                  aria-pressed={isSelected}
                  className={`min-h-[56px] p-1 sm:p-1.5 text-left flex flex-col gap-0.5 overflow-hidden transition-colors ${
                    isSelected
                      ? 'bg-brand-50/90 dark:bg-brand-950/60 ring-2 ring-inset ring-brand-700 dark:ring-gold-400 z-10'
                      : cell.inCurrentMonth
                        ? 'bg-white dark:bg-[#152036] hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45]'
                        : 'bg-[#FDFBF5]/60 dark:bg-[#0D1422] opacity-65'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs tabular-nums shrink-0 ${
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

                  <div className="flex flex-col gap-0.5 min-w-0 overflow-hidden">
                    {occs.slice(0, 2).map((o) => {
                      const isDayOff = isWorkRotaDayOff(o.event);
                      const isStarred = isWorkRotaStarred(o.event);
                      const code = getWorkShiftBadgeCode(o.event);
                      const person = o.event.memberIds[0] ? profileMap.get(o.event.memberIds[0]) : undefined;
                      const badgeStyle = !isDayOff && person?.color
                        ? getCustomShiftBadgeStyle(person.color, isDark)
                        : undefined;
                      return (
                        <div
                          key={o.occurrenceKey}
                          className="flex items-center gap-1 min-w-0"
                        >
                          <span
                            style={badgeStyle}
                            className={`px-1 py-0.5 rounded text-[10px] font-bold leading-none shrink-0 ${
                              isDayOff
                                ? WORK_DAY_OFF_BADGE_CLASS
                                : badgeStyle
                                  ? ''
                                  : DEFAULT_WORK_SHIFT_BADGE_CLASS
                            }`}
                          >
                            {code}
                          </span>
                          <span className="hidden sm:inline truncate text-[10px] text-stone-600 dark:text-stone-300">
                            {person?.name || ''}
                          </span>
                          {isStarred && (
                            <Star className="w-2.5 h-2.5 text-amber-500 fill-amber-400 shrink-0" />
                          )}
                        </div>
                      );
                    })}
                    {occs.length > 2 && (
                      <span className="text-[10px] text-stone-500 dark:text-stone-400 tabular-nums">
                        +{occs.length - 2}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Selected day shifts */}
        <aside className="lg:col-span-4 xl:col-span-3 min-h-0 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden flex flex-col">
          <div className="shrink-0 px-4 py-3 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80 flex items-center justify-between gap-2">
            <h3 className={`font-display font-bold text-brand-900 dark:text-white truncate ${isLarge ? 'text-lg' : 'text-base'}`}>
              {formatDayHeading(selectedDayISO, todayISO)}
            </h3>
            <button
              type="button"
              onClick={() => onAddEvent({ date: selectedDayISO, category: 'work' })}
              className="min-h-[38px] px-3 rounded-xl text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 inline-flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Shift
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2">
            {selectedDayOccs.length === 0 ? (
              <p className="py-8 text-center text-sm text-stone-500 dark:text-stone-400">
                No shifts scheduled for this day.
              </p>
            ) : (
              selectedDayOccs.map((occ) => {
                const isDayOff = isWorkRotaDayOff(occ.event);
                const isStarred = isWorkRotaStarred(occ.event);
                const pid = occ.event.memberIds[0];
                const primaryName = pid ? profileMap.get(pid)?.name : undefined;
                const title = isWorkRotaEvent(occ.event)
                  ? formatWorkRotaDisplayTitle(occ.event, primaryName, { includePerson: false })
                  : occ.event.title;
                const mins = calculateWorkEventDurationMinutes(
                  occ.event,
                  pid ? rotaDefaultsByProfile.get(pid) : undefined
                );
                const isHighlighted = highlightedEventId === occ.event.id;
                return (
                  <button
                    key={occ.occurrenceKey}
                    type="button"
                    onClick={() => onEditEvent(occ.event)}
                    className={`w-full min-h-[54px] p-3 rounded-xl border text-left flex items-center gap-3 transition-colors ${
                      isHighlighted
                        ? 'bg-gold-50/90 dark:bg-gold-400/15 border-gold-400 ring-2 ring-gold-400/50'
                        : 'border-[#ECE6D6] dark:border-[#223250] hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45]'
                    } ${isDayOff ? 'opacity-75' : ''}`}
                  >
                    <MemberAvatarStack
                      memberIds={occ.event.memberIds}
                      profileMap={profileMap}
                      size="md"
                      max={2}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className={`font-semibold text-stone-900 dark:text-stone-50 truncate ${isLarge ? 'text-base' : 'text-sm'}`}>
                          {title}
                        </span>
                        {isStarred && (
                          <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
                        )}
                      </div>
                      <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums truncate">
                        {isDayOff
                          ? 'Day off'
                          : occ.event.startTime && occ.event.endTime
                            ? `${occ.event.startTime}–${occ.event.endTime}`
                            : occ.event.startTime || 'All day'}
                        {mins > 0 ? ` · ${formatWorkDurationCompact(mins)}` : ''}
                        {primaryName ? ` · ${primaryName}` : ''}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
