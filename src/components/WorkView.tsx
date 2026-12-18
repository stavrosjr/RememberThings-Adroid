import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarPlus,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Filter,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Star,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import {
  DEFAULT_WORK_SHIFT_BADGE_CLASS,
  MEMBER_COLORS,
  WORK_DAY_OFF_BADGE_CLASS,
  getCustomShiftBadgeStyle,
  isAdultWorkRole,
  isPresetMemberColor,
  resolveMemberColorHex,
} from '../data/categories';
import { useLiveTodayISO } from '../hooks/useLiveToday';
import type { EventCategory, FamilyEvent, WorkShiftDefaults } from '../types';
import {
  addDaysISO,
  expandEventsInRange,
  formatDayHeading,
  formatShortDate,
  getMondayStartMonthGrid,
  getMonthLabel,
  parseISODate,
} from '../utils/dateUtils';
import { getMondayOfWeekISO } from '../utils/timetableUtils';
import {
  calculateWorkEventDurationMinutes,
  cloneWorkShiftDefaults,
  collectWorkImportBatches,
  DEFAULT_WORK_SHIFT_HOURS,
  formatWorkDurationCompact,
  getWorkShiftBadgeCode,
  isWorkRotaDayOff,
  isWorkRotaEvent,
  isWorkRotaStarred,
  parseWorkRotaSourceTag,
} from '../utils/workRotaUtils';
import { MemberAvatar, MemberAvatarSelector, MemberAvatarStack } from './MemberAvatar';
import { PageHeader } from './PageHeader';

interface WorkViewProps {
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
  onEditEvent: (event: FamilyEvent) => void;
  onImportWorkRota: (profileId?: string) => void;
  focusRequest?: {
    dateISO?: string;
    memberId?: string;
    eventId?: string;
    nonce: number;
  } | null;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function WorkView({
  onAddEvent,
  onEditEvent,
  onImportWorkRota,
  focusRequest,
}: WorkViewProps) {
  const {
    profiles,
    events,
    workRotas,
    lastWorkRotaUndoSnapshot,
    saveWorkRotaDefaults,
    undoLastWorkRotaImport,
    deleteLastWorkRotaImportBatch,
    bulkDeleteWorkEvents,
    bulkReassignWorkEvents,
    deleteEvent,
    theme,
    showToast,
  } = useFamily();

  const todayISO = useLiveTodayISO();
  const todayDate = parseISODate(todayISO);
  const prevTodayRef = useRef(todayISO);

  // Primary view state
  const [personFilter, setPersonFilter] = useState<string>('all');
  const [viewYear, setViewYear] = useState(todayDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(todayDate.getMonth());
  const [selectedDay, setSelectedDay] = useState(todayISO);
  const [showDaysOff, setShowDaysOff] = useState(true);
  const [weekStartISO, setWeekStartISO] = useState(() => getMondayOfWeekISO(todayISO));
  const [weekListOpen, setWeekListOpen] = useState(false);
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
    const handleInteraction = () => {
      clearHighlight();
    };
    window.addEventListener('pointerdown', handleInteraction, { passive: true });
    window.addEventListener('keydown', handleInteraction, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleInteraction);
      window.removeEventListener('keydown', handleInteraction);
    };
  }, [clearHighlight]);

  useEffect(() => {
    return () => {
      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!focusRequest) return;

    if (focusRequest.memberId) {
      const hasMember = profiles.some((p) => p.id === focusRequest.memberId);
      setPersonFilter(hasMember ? focusRequest.memberId : 'all');
    } else {
      setPersonFilter('all');
    }

    if (focusRequest.dateISO) {
      try {
        const dt = parseISODate(focusRequest.dateISO);
        if (!Number.isNaN(dt.getTime())) {
          setSelectedDay(focusRequest.dateISO);
          setViewYear(dt.getFullYear());
          setViewMonth(dt.getMonth());
          setWeekStartISO(getMondayOfWeekISO(focusRequest.dateISO));
        }
      } catch {
        // Safe fallback if dateISO is malformed
      }
    }

    if (focusRequest.eventId) {
      const targetEv = events.find((e) => e.id === focusRequest.eventId);
      if (targetEv && isWorkRotaDayOff(targetEv)) {
        setShowDaysOff(true);
      }
      setHighlightedEventId(focusRequest.eventId);
      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
      }
      highlightTimeoutRef.current = window.setTimeout(() => {
        setHighlightedEventId(null);
        highlightTimeoutRef.current = null;
      }, 4500);

      const targetId = focusRequest.eventId;
      window.setTimeout(() => {
        const el = document.getElementById(`work-shift-${targetId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 80);
    }
  }, [focusRequest, profiles, events]);

  useEffect(() => {
    const prev = prevTodayRef.current;
    if (prev !== todayISO) {
      prevTodayRef.current = todayISO;
      const prevDt = parseISODate(prev);
      const nextDt = parseISODate(todayISO);
      const prevWeekStart = getMondayOfWeekISO(prev);
      const nextWeekStart = getMondayOfWeekISO(todayISO);
      setSelectedDay((cur) => (cur === prev ? todayISO : cur));
      setViewYear((curY) => (curY === prevDt.getFullYear() && viewMonth === prevDt.getMonth() ? nextDt.getFullYear() : curY));
      setViewMonth((curM) => (viewYear === prevDt.getFullYear() && curM === prevDt.getMonth() ? nextDt.getMonth() : curM));
      setWeekStartISO((curW) => (curW === prevWeekStart ? nextWeekStart : curW));
    }
  }, [todayISO, viewYear, viewMonth]);

  // Inline Day delete confirm
  const [confirmDeleteDayId, setConfirmDeleteDayId] = useState<string | null>(null);

  // Shift hours defaults drawer
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  const [defaultsProfileId, setDefaultsProfileId] = useState<string>(() => {
    const firstAdult =
      profiles.find((p) => p.role === 'parent') || profiles.find((p) => isAdultWorkRole(p.role));
    return firstAdult?.id || '';
  });
  const [draftDefaults, setDraftDefaults] = useState<WorkShiftDefaults>(() =>
    cloneWorkShiftDefaults(DEFAULT_WORK_SHIFT_HOURS)
  );
  const [savingDefaults, setSavingDefaults] = useState(false);

  // Quick undo / delete last import confirmation
  const [undoBusy, setUndoBusy] = useState(false);
  const [confirmDeleteLastBatch, setConfirmDeleteLastBatch] = useState(false);

  // Bulk cleanup panel
  const [bulkOpen, setBulkOpen] = useState(false);
  const bulkSectionRef = useRef<HTMLElement | null>(null);
  const scrollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);
  const [bulkPersonFilter, setBulkPersonFilter] = useState<string>('all');
  const [bulkBatchFilter, setBulkBatchFilter] = useState<string>('all');
  const [bulkFromDate, setBulkFromDate] = useState<string>('');
  const [bulkToDate, setBulkToDate] = useState<string>('');
  const [bulkIncludeDo, setBulkIncludeDo] = useState<boolean>(true);
  const [bulkSearch, setBulkSearch] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [reassignTargetId, setReassignTargetId] = useState<string>('');
  const [overwriteConflicts, setOverwriteConflicts] = useState<boolean>(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState<boolean>(false);
  const [bulkActionBusy, setBulkActionBusy] = useState<boolean>(false);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const sortedProfilesForWork = useMemo(() => {
    const hasWorkSet = new Set<string>();
    for (const ev of events) {
      if (ev.category === 'work') {
        for (const pid of ev.memberIds) hasWorkSet.add(pid);
      }
    }
    for (const wr of workRotas) hasWorkSet.add(wr.profileId);

    return profiles
      .filter((p) => isAdultWorkRole(p.role))
      .sort((a, b) => {
        const aHas = hasWorkSet.has(a.id) ? 0 : 1;
        const bHas = hasWorkSet.has(b.id) ? 0 : 1;
        if (aHas !== bHas) return aHas - bHas;
        const aParent = a.role === 'parent' ? 0 : 1;
        const bParent = b.role === 'parent' ? 0 : 1;
        if (aParent !== bParent) return aParent - bParent;
        return a.name.localeCompare(b.name);
      });
  }, [profiles, events, workRotas]);

  const workEventsAll = useMemo(
    () =>
      events
        .filter((ev) => ev.category === 'work')
        .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.startTime.localeCompare(b.startTime)),
    [events]
  );

  const defaultsByProfile = useMemo(() => {
    const map = new Map<string, WorkShiftDefaults>();
    for (const w of workRotas) {
      map.set(w.profileId, w.defaultShifts);
    }
    return map;
  }, [workRotas]);

  const getDefaultsForEvent = (ev: FamilyEvent): WorkShiftDefaults => {
    const pid = ev.memberIds[0];
    return (pid && defaultsByProfile.get(pid)) || DEFAULT_WORK_SHIFT_HOURS;
  };

  // Filtered work events for Calendar + Weekly panel
  const filteredWorkEvents = useMemo(() => {
    return workEventsAll.filter((ev) => {
      if (personFilter !== 'all' && !ev.memberIds.includes(personFilter)) {
        return false;
      }
      if (!showDaysOff && isWorkRotaDayOff(ev)) {
        return false;
      }
      return true;
    });
  }, [workEventsAll, personFilter, showDaysOff]);

  // Month calendar grid & occurrences
  const monthGrid = useMemo(
    () => getMondayStartMonthGrid(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const monthOccurrencesByDay = useMemo(() => {
    const rangeStart = monthGrid[0]?.iso || todayISO;
    const rangeEnd = monthGrid[monthGrid.length - 1]?.iso || todayISO;
    const expanded = expandEventsInRange(filteredWorkEvents, rangeStart, rangeEnd);
    const byDay = new Map<string, FamilyEvent[]>();
    for (const occ of expanded) {
      let d = occ.startDate < rangeStart ? rangeStart : occ.startDate;
      const stop = occ.endDate > rangeEnd ? rangeEnd : occ.endDate;
      while (d <= stop) {
        const list = byDay.get(d);
        if (list) list.push(occ.event);
        else byDay.set(d, [occ.event]);
        d = addDaysISO(d, 1);
      }
    }
    for (const list of byDay.values()) {
      list.sort((a, b) => {
        const aOff = isWorkRotaDayOff(a) ? 1 : 0;
        const bOff = isWorkRotaDayOff(b) ? 1 : 0;
        if (aOff !== bOff) return aOff - bOff;
        return (a.startTime || '99:99').localeCompare(b.startTime || '99:99');
      });
    }
    return byDay;
  }, [monthGrid, filteredWorkEvents, todayISO]);

  const selectedDayEvents = useMemo(() => {
    return monthOccurrencesByDay.get(selectedDay) || [];
  }, [monthOccurrencesByDay, selectedDay]);

  // Weekly upcoming shifts & hour totals (selected week + upcoming 7-day summary)
  const weekEndISO = useMemo(() => addDaysISO(weekStartISO, 6), [weekStartISO]);
  const currentThisWeekStart = getMondayOfWeekISO(todayISO);

  const weekShifts = useMemo(() => {
    const weekRelevant = workEventsAll.filter((ev) => {
      if (personFilter !== 'all' && !ev.memberIds.includes(personFilter)) return false;
      return true;
    });
    const expanded = expandEventsInRange(weekRelevant, weekStartISO, weekEndISO);
    return expanded.sort(
      (a, b) =>
        a.startDate.localeCompare(b.startDate) ||
        (a.event.startTime || '99:99').localeCompare(b.event.startTime || '99:99')
    );
  }, [workEventsAll, personFilter, weekStartISO, weekEndISO]);

  const weekStats = useMemo(() => {
    let workingCount = 0;
    let dayOffCount = 0;
    let totalMinutes = 0;
    const perPerson = new Map<
      string,
      { name: string; minutes: number; shifts: number; profile: (typeof profiles)[number] | null }
    >();

    for (const occ of weekShifts) {
      const ev = occ.event;
      if (isWorkRotaDayOff(ev)) {
        dayOffCount++;
        continue;
      }
      workingCount++;
      const mins = calculateWorkEventDurationMinutes(ev, getDefaultsForEvent(ev));
      totalMinutes += mins;
      const pid = ev.memberIds[0] || 'unassigned';
      const prof = profileMap.get(pid);
      const existing = perPerson.get(pid);
      if (existing) {
        existing.minutes += mins;
        existing.shifts += 1;
      } else {
        perPerson.set(pid, {
          name: prof?.name || 'Unassigned',
          minutes: mins,
          shifts: 1,
          profile: prof || null,
        });
      }
    }

    return {
      workingCount,
      dayOffCount,
      totalMinutes,
      perPersonList: Array.from(perPerson.values()).sort((a, b) => b.minutes - a.minutes),
    };
  }, [weekShifts, profileMap, defaultsByProfile]);

  // Next 7 days summary for header subtitle
  const upcomingSummary = useMemo(() => {
    const horizon = addDaysISO(todayISO, 6);
    const upcomingAll = expandEventsInRange(
      workEventsAll.filter(
        (ev) => (personFilter === 'all' || ev.memberIds.includes(personFilter)) && !isWorkRotaDayOff(ev)
      ),
      todayISO,
      horizon
    );
    let mins = 0;
    for (const occ of upcomingAll) {
      mins += calculateWorkEventDurationMinutes(occ.event, getDefaultsForEvent(occ.event));
    }
    const futureShifts = workEventsAll.filter(
      (ev) =>
        ev.startDate >= todayISO &&
        !isWorkRotaDayOff(ev) &&
        (personFilter === 'all' || ev.memberIds.includes(personFilter))
    ).length;
    return { next7Shifts: upcomingAll.length, next7Hours: formatWorkDurationCompact(mins), futureShifts };
  }, [workEventsAll, personFilter, todayISO, defaultsByProfile]);

  // Import batches for undo/bulk cleanup
  const workBatches = useMemo(
    () => collectWorkImportBatches(workEventsAll, profileMap),
    [workEventsAll, profileMap]
  );

  // Bulk cleanup filtered list
  const bulkFilteredEvents = useMemo(() => {
    const batchMatchIds =
      bulkBatchFilter === 'all' || bulkBatchFilter === 'manual'
        ? null
        : new Set(workBatches.find((b) => b.batchKey === bulkBatchFilter)?.eventIds || []);
    const q = bulkSearch.trim().toLowerCase();

    return workEventsAll.filter((ev) => {
      if (bulkPersonFilter === 'unassigned') {
        if (ev.memberIds.length > 0) return false;
      } else if (bulkPersonFilter !== 'all' && !ev.memberIds.includes(bulkPersonFilter)) {
        return false;
      }
      if (bulkBatchFilter === 'manual') {
        if (isWorkRotaEvent(ev)) return false;
      } else if (batchMatchIds && !batchMatchIds.has(ev.id)) {
        return false;
      }
      if (bulkFromDate && ev.startDate < bulkFromDate) return false;
      if (bulkToDate && ev.startDate > bulkToDate) return false;
      if (!bulkIncludeDo && isWorkRotaDayOff(ev)) return false;
      if (q) {
        const parsed = parseWorkRotaSourceTag(ev.sourceTag);
        const hay = `${ev.title} ${parsed.rawLabel} ${parsed.code || ''} ${ev.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    workEventsAll,
    workBatches,
    bulkPersonFilter,
    bulkBatchFilter,
    bulkFromDate,
    bulkToDate,
    bulkIncludeDo,
    bulkSearch,
  ]);

  const selectedBulkEvents = useMemo(
    () => bulkFilteredEvents.filter((ev) => selectedIds.has(ev.id)),
    [bulkFilteredEvents, selectedIds]
  );

  const reassignConflictCount = useMemo(() => {
    if (!reassignTargetId || selectedBulkEvents.length === 0) return 0;
    const targetDates = new Set(
      workEventsAll
        .filter((ev) => ev.memberIds.includes(reassignTargetId))
        .map((ev) => ev.startDate)
    );
    let conflicts = 0;
    for (const ev of selectedBulkEvents) {
      if (ev.memberIds.includes(reassignTargetId)) continue;
      if (isWorkRotaEvent(ev) && targetDates.has(ev.startDate)) {
        conflicts++;
      }
    }
    return conflicts;
  }, [reassignTargetId, selectedBulkEvents, workEventsAll]);

  // Handlers
  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const jumpToToday = () => {
    setViewYear(todayDate.getFullYear());
    setViewMonth(todayDate.getMonth());
    setSelectedDay(todayISO);
    setWeekStartISO(currentThisWeekStart);
  };

  const openDefaultsEditor = () => {
    if (defaultsOpen) {
      setDefaultsOpen(false);
      return;
    }
    const targetPid =
      personFilter !== 'all'
        ? personFilter
        : defaultsProfileId || sortedProfilesForWork[0]?.id || '';
    setDefaultsProfileId(targetPid);
    const existing = defaultsByProfile.get(targetPid);
    setDraftDefaults(cloneWorkShiftDefaults(existing || DEFAULT_WORK_SHIFT_HOURS));
    setDefaultsOpen(true);
  };

  const handleSelectDefaultsProfile = (pid: string) => {
    setDefaultsProfileId(pid);
    const existing = defaultsByProfile.get(pid);
    setDraftDefaults(cloneWorkShiftDefaults(existing || DEFAULT_WORK_SHIFT_HOURS));
  };

  const handleSaveDefaults = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defaultsProfileId) return;
    setSavingDefaults(true);
    try {
      await saveWorkRotaDefaults(defaultsProfileId, draftDefaults);
      setDefaultsOpen(false);
    } catch {
      showToast('Could not save default shift hours.', 'error');
    } finally {
      setSavingDefaults(false);
    }
  };

  const handleUndoLastImport = async () => {
    setUndoBusy(true);
    try {
      await undoLastWorkRotaImport();
    } catch {
      showToast('Could not undo the last import.', 'error');
    } finally {
      setUndoBusy(false);
    }
  };

  const handleDeleteLastBatch = async () => {
    if (!confirmDeleteLastBatch) {
      setConfirmDeleteLastBatch(true);
      return;
    }
    setUndoBusy(true);
    try {
      await deleteLastWorkRotaImportBatch();
      setConfirmDeleteLastBatch(false);
    } catch {
      showToast('Could not delete the last import.', 'error');
    } finally {
      setUndoBusy(false);
    }
  };

  const openBulkManager = () => {
    const next = !bulkOpen;
    setBulkOpen(next);
    if (next) {
      if (personFilter !== 'all') setBulkPersonFilter(personFilter);
      if (scrollTimerRef.current !== null) {
        window.clearTimeout(scrollTimerRef.current);
      }
      scrollTimerRef.current = window.setTimeout(() => {
        scrollTimerRef.current = null;
        bulkSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  };

  const toggleSelectId = (id: string) => {
    setConfirmBulkDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    setConfirmBulkDelete(false);
    if (selectedBulkEvents.length === bulkFilteredEvents.length && bulkFilteredEvents.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(bulkFilteredEvents.map((e) => e.id)));
    }
  };

  const handleBulkDelete = async () => {
    if (selectedBulkEvents.length === 0) return;
    if (!confirmBulkDelete) {
      setConfirmBulkDelete(true);
      return;
    }
    setBulkActionBusy(true);
    try {
      await bulkDeleteWorkEvents(selectedBulkEvents.map((e) => e.id));
      setSelectedIds(new Set());
      setConfirmBulkDelete(false);
    } catch {
      showToast('Could not delete the selected shifts.', 'error');
    } finally {
      setBulkActionBusy(false);
    }
  };

  const handleBulkReassign = async () => {
    if (selectedBulkEvents.length === 0 || !reassignTargetId) return;
    setBulkActionBusy(true);
    try {
      await bulkReassignWorkEvents(
        selectedBulkEvents.map((e) => e.id),
        reassignTargetId,
        overwriteConflicts
      );
      setSelectedIds(new Set());
      setOverwriteConflicts(false);
    } catch {
      showToast('Could not reassign selected shifts.', 'error');
    } finally {
      setBulkActionBusy(false);
    }
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Work"
        subtitle={`${upcomingSummary.futureShifts} upcoming ${upcomingSummary.futureShifts === 1 ? 'shift' : 'shifts'} · ${upcomingSummary.next7Shifts} in next 7 days (${upcomingSummary.next7Hours})`}
        actions={
          <>
            {lastWorkRotaUndoSnapshot ? (
              <button
                type="button"
                disabled={undoBusy}
                onClick={() => void handleUndoLastImport()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-semibold text-amber-900 dark:text-amber-200 bg-amber-100/90 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700/70 hover:bg-amber-200/80 dark:hover:bg-amber-900/50 rounded-xl transition-colors whitespace-nowrap"
              >
                {undoBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                Undo last import
              </button>
            ) : workBatches.length > 0 ? (
              <button
                type="button"
                disabled={undoBusy}
                onClick={() => void handleDeleteLastBatch()}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium rounded-xl border transition-colors whitespace-nowrap ${
                  confirmDeleteLastBatch
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] hover:bg-rose-50 dark:hover:bg-rose-950/35 hover:text-rose-700 dark:hover:text-rose-300'
                }`}
              >
                {undoBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                {confirmDeleteLastBatch ? `Confirm delete (${workBatches[0].count})` : 'Delete last import'}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => onImportWorkRota(personFilter !== 'all' ? personFilter : undefined)}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 min-h-[38px] text-xs sm:text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 rounded-xl transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Import rota
            </button>
          </>
        }
      />

      {/* Compact person avatar filter + secondary shift tools */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MemberAvatarSelector
          profiles={sortedProfilesForWork}
          selectedIds={personFilter === 'all' ? [] : [personFilter]}
          onToggle={(id) => setPersonFilter((prev) => (prev === id ? 'all' : id))}
          size="lg"
          nowrapScroll
          showCheckBadgeOnSelect={false}
          ringOffsetClass="ring-offset-[#FDFBF5] dark:ring-offset-[#0D1422]"
          allOption={{
            active: personFilter === 'all',
            label: 'Everyone',
            circleText: 'All',
            onClick: () => setPersonFilter('all'),
          }}
        />

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 dark:text-stone-300 cursor-pointer select-none pr-1 min-h-[32px]">
            <input
              type="checkbox"
              checked={showDaysOff}
              onChange={(e) => setShowDaysOff(e.target.checked)}
              className="rounded border-stone-300 dark:border-stone-600 text-indigo-600"
            />
            <span>Show Days Off</span>
          </label>

          <button
            type="button"
            onClick={openDefaultsEditor}
            aria-expanded={defaultsOpen}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-xl border transition-colors whitespace-nowrap ${
              defaultsOpen
                ? 'bg-[#1D2939] dark:bg-stone-100 text-white dark:text-stone-950 border-[#1D2939] dark:border-stone-100'
                : 'text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Shift hours
          </button>

          <button
            type="button"
            onClick={openBulkManager}
            aria-expanded={bulkOpen}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-xl border transition-colors whitespace-nowrap ${
              bulkOpen
                ? 'bg-[#1D2939] dark:bg-indigo-500 text-white border-[#1D2939] dark:border-indigo-500'
                : 'text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            Manage shifts
          </button>
        </div>
      </div>

      {/* Inline Shift Hours Defaults Drawer */}
      {defaultsOpen && (
        <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
                Default shift hours
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Used to calculate shift durations and weekly hour totals for rota imports.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDefaultsOpen(false)}
              aria-label="Close shift hours editor"
              className="p-1.5 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSaveDefaults} className="p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-medium text-stone-700 dark:text-stone-300">
                Person:
                <select
                  value={defaultsProfileId}
                  onChange={(e) => handleSelectDefaultsProfile(e.target.value)}
                  className="ml-2 px-3 py-1.5 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                >
                  {sortedProfilesForWork.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {(['LD', 'TW', 'N'] as const).map((code) => {
                const cfg = draftDefaults[code];
                return (
                  <div
                    key={code}
                    className="p-3 rounded-xl border border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
                        {code} · {cfg.label}
                      </span>
                      {cfg.overnight && (
                        <span className="text-[10px] font-medium text-stone-500 dark:text-stone-400">
                          Overnight
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-stone-600 dark:text-stone-400">
                        Start
                        <input
                          type="time"
                          value={cfg.startTime}
                          onChange={(e) =>
                            setDraftDefaults((prev) => ({
                              ...prev,
                              [code]: {
                                ...prev[code],
                                startTime: e.target.value,
                                overnight: prev[code].endTime <= e.target.value,
                              },
                            }))
                          }
                          className="mt-1 w-full px-2 py-1 text-xs tabular-nums bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                        />
                      </label>
                      <label className="text-[11px] text-stone-600 dark:text-stone-400">
                        End
                        <input
                          type="time"
                          value={cfg.endTime}
                          onChange={(e) =>
                            setDraftDefaults((prev) => ({
                              ...prev,
                              [code]: {
                                ...prev[code],
                                endTime: e.target.value,
                                overnight: e.target.value <= prev[code].startTime,
                              },
                            }))
                          }
                          className="mt-1 w-full px-2 py-1 text-xs tabular-nums bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                        />
                      </label>
                    </div>
                  </div>
                );
              })}

              <div className="p-3 rounded-xl border border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] space-y-2">
                <span className="block text-xs font-bold text-indigo-700 dark:text-indigo-300">
                  D · {draftDefaults.D.label}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[11px] text-stone-600 dark:text-stone-400">
                    Start
                    <input
                      type="time"
                      value={draftDefaults.D.defaultStartTime}
                      onChange={(e) =>
                        setDraftDefaults((prev) => ({
                          ...prev,
                          D: { ...prev.D, defaultStartTime: e.target.value },
                        }))
                      }
                      className="mt-1 w-full px-2 py-1 text-xs tabular-nums bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                    />
                  </label>
                  <label className="text-[11px] text-stone-600 dark:text-stone-400">
                    Hours
                    <input
                      type="number"
                      step="0.5"
                      min="1"
                      max="24"
                      value={Math.round((draftDefaults.D.durationMinutes / 60) * 10) / 10}
                      onChange={(e) =>
                        setDraftDefaults((prev) => ({
                          ...prev,
                          D: {
                            ...prev.D,
                            durationMinutes: Math.max(
                              60,
                              Math.min(1440, Math.round(Number(e.target.value || 8) * 60))
                            ),
                          },
                        }))
                      }
                      className="mt-1 w-full px-2 py-1 text-xs tabular-nums bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDefaultsOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] rounded-xl"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingDefaults || !defaultsProfileId}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 rounded-xl disabled:opacity-60"
              >
                {savingDefaults ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                Save shift hours
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Main 2-Column Workspace: Monthly Work Calendar (left) + Weekly Hours & Upcoming Shifts (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Monthly Work Calendar + Selected Day Detail */}
        <div className="lg:col-span-8 space-y-4">
          <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
            {/* Month Stepper */}
            <div className="px-4 py-3 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => stepMonth(-1)}
                  aria-label="Previous month"
                  className="p-1.5 rounded-xl border border-[#E6DFCC] dark:border-[#283A5C] bg-white dark:bg-[#152036] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <h2 className="font-display text-base sm:text-lg font-bold text-stone-900 dark:text-stone-50 px-1.5 tabular-nums">
                  {getMonthLabel(viewYear, viewMonth)}
                </h2>
                <button
                  type="button"
                  onClick={() => stepMonth(1)}
                  aria-label="Next month"
                  className="p-1.5 rounded-xl border border-[#E6DFCC] dark:border-[#283A5C] bg-white dark:bg-[#152036] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={jumpToToday}
                  className="px-2.5 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => onAddEvent({ date: selectedDay, category: 'work' })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 dark:text-indigo-200 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800/70 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 rounded-xl"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Add shift</span>
                </button>
              </div>
            </div>

            {/* Weekday Header */}
            <div className="grid grid-cols-7 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FAF6EA] dark:bg-[#111A2B]/60">
              {WEEKDAYS.map((wd) => (
                <div
                  key={wd}
                  className="py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400"
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* Month Cells */}
            <div className="grid grid-cols-7">
              {monthGrid.map((cell, idx) => {
                const dayShifts = monthOccurrencesByDay.get(cell.iso) || [];
                const isSelected = cell.iso === selectedDay;
                const isToday = cell.iso === todayISO;
                const visibleShifts = dayShifts.slice(0, 3);
                const overflowCount = dayShifts.length - visibleShifts.length;

                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onClick={() => {
                      setSelectedDay(cell.iso);
                      setConfirmDeleteDayId(null);
                    }}
                    className={`min-h-[76px] sm:min-h-[96px] p-1.5 text-left border-b border-r border-[#ECE6D6] dark:border-[#223250] flex flex-col gap-1 transition-colors ${
                      (idx + 1) % 7 === 0 ? 'border-r-0' : ''
                    } ${
                      isSelected
                        ? 'bg-indigo-50/75 dark:bg-indigo-950/35 ring-1 ring-inset ring-indigo-500/60 dark:ring-indigo-400/50'
                        : !cell.inCurrentMonth
                          ? 'bg-[#FAF7EE] dark:bg-[#0F1727] text-stone-400 dark:text-stone-500'
                          : 'hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`w-6 h-6 rounded-lg text-xs font-semibold tabular-nums flex items-center justify-center ${
                          isToday
                            ? 'bg-indigo-700 text-white dark:bg-gold-400 dark:text-brand-950 font-bold'
                            : cell.inCurrentMonth
                              ? 'text-stone-800 dark:text-stone-100'
                              : 'text-stone-400 dark:text-stone-500'
                        }`}
                      >
                        {cell.dayNumber}
                      </span>
                      {dayShifts.some((ev) => isWorkRotaStarred(ev)) && (
                        <Star className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" />
                      )}
                    </div>

                    <div className="space-y-0.5 min-w-0">
                      {visibleShifts.map((ev) => {
                        const isDo = isWorkRotaDayOff(ev);
                        const pid = ev.memberIds[0];
                        const prof = pid ? profileMap.get(pid) : undefined;
                        const colorMeta = prof && isPresetMemberColor(prof.color) ? MEMBER_COLORS[prof.color] : null;
                        const customHex = prof && !isPresetMemberColor(prof.color) ? resolveMemberColorHex(prof.color, '') : '';
                        const shiftCode = getWorkShiftBadgeCode(ev);
                        const badgeClass = isDo
                          ? WORK_DAY_OFF_BADGE_CLASS
                          : colorMeta
                            ? colorMeta.shiftBadgeClass
                            : customHex
                              ? ''
                              : DEFAULT_WORK_SHIFT_BADGE_CLASS;
                        const badgeStyle =
                          !isDo && customHex
                            ? getCustomShiftBadgeStyle(customHex, theme === 'dark')
                            : undefined;

                        return (
                          <div
                            key={ev.id}
                            title={prof ? `${prof.name} · ${ev.title}` : ev.title}
                            style={badgeStyle}
                            className={`px-1 py-0.5 rounded-md border text-[11px] font-bold tracking-tight leading-tight text-center truncate tabular-nums ${badgeClass}`}
                          >
                            {shiftCode}
                          </div>
                        );
                      })}
                      {overflowCount > 0 && (
                        <span className="block px-1 text-[10px] font-medium text-stone-500 dark:text-stone-400 tabular-nums">
                          +{overflowCount} more
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Selected Day Shifts Panel */}
          <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center justify-between gap-2">
              <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
                {formatDayHeading(selectedDay)}
              </h3>
              <button
                type="button"
                onClick={() => onAddEvent({ date: selectedDay, category: 'work' })}
                className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
              >
                + Add shift
              </button>
            </div>

            {selectedDayEvents.length === 0 ? (
              <div className="px-4 py-5 text-center text-xs text-stone-500 dark:text-stone-400">
                No work shifts on {formatShortDate(selectedDay)}.
              </div>
            ) : (
              <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                {selectedDayEvents.map((ev) => {
                  const isDo = isWorkRotaDayOff(ev);
                  const starred = isWorkRotaStarred(ev);
                  const prof = ev.memberIds[0] ? profileMap.get(ev.memberIds[0]) : undefined;
                  const c = prof && isPresetMemberColor(prof.color) ? MEMBER_COLORS[prof.color] : null;
                  const customHex = prof && !isPresetMemberColor(prof.color) ? resolveMemberColorHex(prof.color, '') : '';
                  const shiftCode = getWorkShiftBadgeCode(ev);
                  const badgeClass = isDo
                    ? WORK_DAY_OFF_BADGE_CLASS
                    : c
                      ? c.shiftBadgeClass
                      : customHex
                        ? ''
                        : DEFAULT_WORK_SHIFT_BADGE_CLASS;
                  const badgeStyle =
                    !isDo && customHex
                      ? getCustomShiftBadgeStyle(customHex, theme === 'dark')
                      : undefined;
                  const mins = calculateWorkEventDurationMinutes(ev, getDefaultsForEvent(ev));
                  const isHighlighted = highlightedEventId === ev.id;

                  return (
                    <div
                      id={`work-shift-${ev.id}`}
                      key={ev.id}
                      className={`px-4 py-3 flex items-center justify-between gap-3 transition-all duration-300 ${
                        isHighlighted
                          ? 'bg-amber-100/90 dark:bg-amber-950/60 ring-2 ring-inset ring-amber-500 shadow-md'
                          : 'hover:bg-[#FAF6EA]/70 dark:hover:bg-[#1C2A45]/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onEditEvent(ev)}
                        className="min-w-0 flex-1 text-left flex items-center gap-3"
                      >
                        {ev.memberIds.length > 0 && (
                          <MemberAvatarStack
                            memberIds={ev.memberIds}
                            profileMap={profileMap}
                            size="md"
                            className="shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                              {ev.title}
                            </span>
                            <span
                              style={badgeStyle}
                              className={`px-1.5 py-0.5 rounded-md border text-[11px] font-bold leading-none tabular-nums shrink-0 ${badgeClass}`}
                            >
                              {shiftCode}
                            </span>
                            {starred && (
                              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
                            )}
                          </div>
                          <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                            {isDo || ev.allDay
                              ? 'Day off · All day'
                              : ev.startTime && ev.endTime
                                ? `${ev.startTime}–${ev.endTime} (${formatWorkDurationCompact(mins)})`
                                : ev.startTime || 'Timed shift'}
                            {ev.notes ? ` · ${ev.notes}` : ''}
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (confirmDeleteDayId === ev.id) {
                            void deleteEvent(ev.id);
                            setConfirmDeleteDayId(null);
                          } else {
                            setConfirmDeleteDayId(ev.id);
                          }
                        }}
                        className={`px-2.5 py-1.5 text-xs rounded-xl transition-colors shrink-0 inline-flex items-center gap-1 ${
                          confirmDeleteDayId === ev.id
                            ? 'bg-rose-600 text-white font-semibold'
                            : 'text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-[#ECE6D6] dark:hover:bg-[#223250]'
                        }`}
                        aria-label={`Delete ${ev.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {confirmDeleteDayId === ev.id && <span>Delete</span>}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right: Weekly Upcoming Shifts & Hour Totals */}
        <aside className="lg:col-span-4 space-y-4">
          <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-indigo-700 dark:text-indigo-400 shrink-0" />
                  Weekly shifts &amp; hours
                </h2>
                <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                  {formatShortDate(weekStartISO)} – {formatShortDate(weekEndISO)}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setWeekStartISO((w) => addDaysISO(w, -7))}
                  aria-label="Previous week"
                  className="p-1.5 rounded-lg border border-[#E6DFCC] dark:border-[#283A5C] bg-white dark:bg-[#152036] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setWeekStartISO(currentThisWeekStart)}
                  className="px-2 py-1 text-[11px] font-medium rounded-lg border border-[#E6DFCC] dark:border-[#283A5C] bg-white dark:bg-[#152036] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]"
                >
                  This wk
                </button>
                <button
                  type="button"
                  onClick={() => setWeekStartISO((w) => addDaysISO(w, 7))}
                  aria-label="Next week"
                  className="p-1.5 rounded-lg border border-[#E6DFCC] dark:border-[#283A5C] bg-white dark:bg-[#152036] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Summary KPIs */}
            <div className="grid grid-cols-3 divide-x divide-[#ECE6D6] dark:divide-[#223250] border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FAF7EE]/60 dark:bg-[#111A2B]/40">
              <div className="px-3 py-2.5 text-center">
                <p className="text-[11px] text-stone-500 dark:text-stone-400">Hours</p>
                <p className="text-base sm:text-lg font-bold text-indigo-800 dark:text-indigo-300 tabular-nums">
                  {formatWorkDurationCompact(weekStats.totalMinutes)}
                </p>
              </div>
              <div className="px-3 py-2.5 text-center">
                <p className="text-[11px] text-stone-500 dark:text-stone-400">Shifts</p>
                <p className="text-base sm:text-lg font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                  {weekStats.workingCount}
                </p>
              </div>
              <div className="px-3 py-2.5 text-center">
                <p className="text-[11px] text-stone-500 dark:text-stone-400">Days off</p>
                <p className="text-base sm:text-lg font-bold text-stone-700 dark:text-stone-300 tabular-nums">
                  {weekStats.dayOffCount}
                </p>
              </div>
            </div>

            {/* Per-person hours split when viewing Everyone */}
            {personFilter === 'all' && weekStats.perPersonList.length > 1 && (
              <div className="px-4 py-2.5 border-b border-[#ECE6D6] dark:border-[#223250] flex flex-wrap gap-x-4 gap-y-1.5 text-xs tabular-nums">
                {weekStats.perPersonList.map((entry) => (
                  <span key={entry.name} className="inline-flex items-center gap-1.5 text-stone-700 dark:text-stone-200">
                    <MemberAvatar
                      profile={entry.profile}
                      name={entry.name}
                      size="xs"
                      ariaHidden={false}
                      title={entry.name}
                    />
                    <span className="font-semibold">{formatWorkDurationCompact(entry.minutes)}</span>
                    <span className="text-stone-400">({entry.shifts})</span>
                  </span>
                ))}
              </div>
            )}

            {/* Week chronological list (expandable accordion) */}
            {weekShifts.length === 0 ? (
              <div className="px-4 py-6 text-center space-y-1.5">
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  No shifts scheduled for this week.
                </p>
                <button
                  type="button"
                  onClick={() => onImportWorkRota(personFilter !== 'all' ? personFilter : undefined)}
                  className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
                >
                  Import a work rota screenshot
                </button>
              </div>
            ) : (
              <div>
                <button
                  type="button"
                  onClick={() => setWeekListOpen((o) => !o)}
                  aria-expanded={weekListOpen}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-stone-700 dark:text-stone-200 hover:bg-[#FAF7EE] dark:hover:bg-[#1C2A45] transition-colors"
                >
                  <span>
                    {weekListOpen ? 'Hide weekly schedule' : 'View weekly schedule'}
                    <span className="ml-1.5 font-normal text-stone-500 dark:text-stone-400 tabular-nums">
                      ({weekShifts.filter((occ) => showDaysOff || !isWorkRotaDayOff(occ.event)).length})
                    </span>
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-stone-400 transition-transform ${weekListOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {weekListOpen && (
                  <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250] border-t border-[#ECE6D6] dark:border-[#223250] max-h-[380px] overflow-y-auto">
                    {weekShifts.map((occ) => {
                      const ev = occ.event;
                      const isDo = isWorkRotaDayOff(ev);
                      if (!showDaysOff && isDo) return null;
                      const prof = ev.memberIds[0] ? profileMap.get(ev.memberIds[0]) : undefined;
                      const c = prof && isPresetMemberColor(prof.color) ? MEMBER_COLORS[prof.color] : null;
                      const customHex = prof && !isPresetMemberColor(prof.color) ? resolveMemberColorHex(prof.color, '') : '';
                      const shiftCode = getWorkShiftBadgeCode(ev);
                      const badgeClass = isDo
                        ? WORK_DAY_OFF_BADGE_CLASS
                        : c
                          ? c.shiftBadgeClass
                          : customHex
                            ? ''
                            : DEFAULT_WORK_SHIFT_BADGE_CLASS;
                      const badgeStyle =
                        !isDo && customHex
                          ? getCustomShiftBadgeStyle(customHex, theme === 'dark')
                          : undefined;
                      const mins = calculateWorkEventDurationMinutes(ev, getDefaultsForEvent(ev));
                      const isToday = occ.startDate === todayISO;

                      return (
                        <button
                          key={occ.occurrenceKey}
                          type="button"
                          onClick={() => {
                            setSelectedDay(occ.startDate);
                            onEditEvent(ev);
                          }}
                          className="w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] transition-colors"
                        >
                          <div className="min-w-0 flex items-center gap-2.5 flex-1">
                            {ev.memberIds.length > 0 && (
                              <MemberAvatarStack
                                memberIds={ev.memberIds}
                                profileMap={profileMap}
                                size="md"
                                className="shrink-0"
                              />
                            )}
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`text-xs font-semibold tabular-nums ${
                                    isToday ? 'text-indigo-700 dark:text-gold-400' : 'text-stone-600 dark:text-stone-300'
                                  }`}
                                >
                                  {isToday ? 'Today' : formatShortDate(occ.startDate)}
                                </span>
                                <span
                                  style={badgeStyle}
                                  className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold leading-none tabular-nums shrink-0 ${badgeClass}`}
                                >
                                  {shiftCode}
                                </span>
                              </div>
                              <p className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                                {ev.title}
                              </p>
                            </div>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <span className="block text-xs font-semibold text-stone-800 dark:text-stone-200">
                              {isDo ? 'DO' : mins > 0 ? formatWorkDurationCompact(mins) : 'All day'}
                            </span>
                            {!isDo && ev.startTime && (
                              <span className="block text-[11px] text-stone-500 dark:text-stone-400">
                                {ev.endTime ? `${ev.startTime}–${ev.endTime}` : ev.startTime}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Bulk Cleanup, Reassignment & Import Batch Manager */}
      <section
        ref={bulkSectionRef}
        className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 bg-[#FDFBF5] dark:bg-[#111A2B] border-b border-[#ECE6D6] dark:border-[#223250] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
              Bulk shift cleanup &amp; reassignment
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Filter by person, date range, or import batch to bulk-delete mistakes or move shifts to the right person.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBulkOpen((o) => !o)}
            className="px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800/70 rounded-xl hover:bg-indigo-100 dark:hover:bg-indigo-900/60"
          >
            {bulkOpen ? 'Hide bulk tools' : `Open bulk tools (${workEventsAll.length})`}
          </button>
        </div>

        {bulkOpen && (
          <div className="p-5 space-y-4">
            {/* Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <label className="text-xs font-medium text-stone-700 dark:text-stone-300 space-y-1">
                <span className="block">Person</span>
                <select
                  value={bulkPersonFilter}
                  onChange={(e) => {
                    setBulkPersonFilter(e.target.value);
                    setSelectedIds(new Set());
                  }}
                  className="w-full px-3 py-2 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                >
                  <option value="all">Everyone</option>
                  {sortedProfilesForWork.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  <option value="unassigned">Unassigned</option>
                </select>
              </label>

              <label className="text-xs font-medium text-stone-700 dark:text-stone-300 space-y-1">
                <span className="block">Import batch</span>
                <select
                  value={bulkBatchFilter}
                  onChange={(e) => {
                    setBulkBatchFilter(e.target.value);
                    setSelectedIds(new Set());
                  }}
                  className="w-full px-3 py-2 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                >
                  <option value="all">All shifts &amp; batches</option>
                  <option value="manual">Manual work events only</option>
                  {workBatches.map((b) => (
                    <option key={b.batchKey} value={b.batchKey}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs font-medium text-stone-700 dark:text-stone-300 space-y-1">
                <span className="block">From date</span>
                <input
                  type="date"
                  value={bulkFromDate}
                  onChange={(e) => setBulkFromDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                />
              </label>

              <label className="text-xs font-medium text-stone-700 dark:text-stone-300 space-y-1">
                <span className="block">To date</span>
                <input
                  type="date"
                  value={bulkToDate}
                  onChange={(e) => setBulkToDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                />
              </label>

              <label className="text-xs font-medium text-stone-700 dark:text-stone-300 space-y-1">
                <span className="block">Search code / title</span>
                <input
                  type="text"
                  value={bulkSearch}
                  onChange={(e) => setBulkSearch(e.target.value)}
                  placeholder="Filter by shift code or title"
                  className="w-full px-3 py-2 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                />
              </label>
            </div>

            {/* Quick filter helpers + Select All bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={toggleSelectAllFiltered}
                  disabled={bulkFilteredEvents.length === 0}
                  className="inline-flex items-center gap-1.5 font-semibold text-indigo-700 dark:text-indigo-300 hover:underline disabled:opacity-45"
                >
                  {selectedBulkEvents.length === bulkFilteredEvents.length &&
                  bulkFilteredEvents.length > 0 ? (
                    <CheckSquare className="w-4 h-4" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                  {selectedBulkEvents.length === bulkFilteredEvents.length &&
                  bulkFilteredEvents.length > 0
                    ? `Deselect all (${bulkFilteredEvents.length})`
                    : `Select all matching (${bulkFilteredEvents.length})`}
                </button>

                <label className="inline-flex items-center gap-1.5 text-stone-600 dark:text-stone-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkIncludeDo}
                    onChange={(e) => setBulkIncludeDo(e.target.checked)}
                    className="rounded border-stone-300 dark:border-stone-600 text-indigo-600"
                  />
                  Include Days Off (DO)
                </label>
              </div>

              {(bulkFromDate || bulkToDate || bulkSearch || bulkBatchFilter !== 'all' || bulkPersonFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setBulkPersonFilter('all');
                    setBulkBatchFilter('all');
                    setBulkFromDate('');
                    setBulkToDate('');
                    setBulkSearch('');
                    setSelectedIds(new Set());
                  }}
                  className="text-xs text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white underline"
                >
                  Reset filters
                </button>
              )}
            </div>

            {/* Bulk Action Toolbar */}
            {selectedBulkEvents.length > 0 && (
              <div className="p-3.5 rounded-xl border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/70 dark:bg-indigo-950/35 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="text-xs font-semibold text-indigo-950 dark:text-indigo-100 tabular-nums">
                  {selectedBulkEvents.length}{' '}
                  {selectedBulkEvents.length === 1 ? 'shift selected' : 'shifts selected'}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Reassign selected shifts to person"
                      value={reassignTargetId}
                      onChange={(e) => setReassignTargetId(e.target.value)}
                      className="px-3 py-1.5 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    >
                      <option value="">Move to person...</option>
                      {sortedProfilesForWork.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>

                    {reassignConflictCount > 0 && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-900 dark:text-amber-300 font-medium">
                        <input
                          type="checkbox"
                          checked={overwriteConflicts}
                          onChange={(e) => setOverwriteConflicts(e.target.checked)}
                          className="rounded border-amber-400 text-indigo-600"
                        />
                        Overwrite {reassignConflictCount} date {reassignConflictCount === 1 ? 'conflict' : 'conflicts'}
                      </label>
                    )}

                    <button
                      type="button"
                      disabled={!reassignTargetId || bulkActionBusy}
                      onClick={() => void handleBulkReassign()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 rounded-xl disabled:opacity-50"
                    >
                      {bulkActionBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
                      Reassign
                    </button>
                  </div>

                  <div className="h-5 w-px bg-indigo-200 dark:bg-indigo-800 hidden sm:block" />

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={bulkActionBusy}
                      onClick={() => void handleBulkDelete()}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl transition-colors ${
                        confirmBulkDelete
                          ? 'bg-rose-600 hover:bg-rose-700 text-white'
                          : 'bg-white dark:bg-[#152036] text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                      }`}
                    >
                      {bulkActionBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                      {confirmBulkDelete
                        ? `Confirm delete ${selectedBulkEvents.length}`
                        : `Delete ${selectedBulkEvents.length}`}
                    </button>
                    {confirmBulkDelete && (
                      <button
                        type="button"
                        onClick={() => setConfirmBulkDelete(false)}
                        className="text-xs text-stone-600 dark:text-stone-300 hover:underline"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Filtered Table / Rows */}
            {bulkFilteredEvents.length === 0 ? (
              <div className="py-8 text-center text-xs text-stone-500 dark:text-stone-400 border border-dashed border-[#DAD1BA] dark:border-[#283A5C] rounded-xl">
                No work shifts match those filters.
              </div>
            ) : (
              <div className="border border-[#ECE6D6] dark:border-[#223250] rounded-xl divide-y divide-[#ECE6D6] dark:divide-[#223250] max-h-[420px] overflow-y-auto">
                {bulkFilteredEvents.map((ev) => {
                  const checked = selectedIds.has(ev.id);
                  const prof = ev.memberIds[0] ? profileMap.get(ev.memberIds[0]) : undefined;
                  const parsed = parseWorkRotaSourceTag(ev.sourceTag);
                  const isDo = isWorkRotaDayOff(ev);

                  return (
                    <div
                      key={ev.id}
                      className={`px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                        checked
                          ? 'bg-indigo-50/60 dark:bg-indigo-950/30'
                          : 'hover:bg-[#FAF6EA]/60 dark:hover:bg-[#1C2A45]/60'
                      }`}
                    >
                      <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelectId(ev.id)}
                          className="rounded border-stone-300 dark:border-stone-600 text-indigo-600 shrink-0"
                        />
                        <div className="min-w-0 flex-1 grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-2 items-center">
                          <span className="sm:col-span-3 text-xs font-semibold text-stone-800 dark:text-stone-100 tabular-nums">
                            {formatShortDate(ev.startDate)}
                          </span>
                          <span className="sm:col-span-3 inline-flex items-center gap-1.5 text-xs text-stone-700 dark:text-stone-200 truncate">
                            {prof ? (
                              <>
                                <MemberAvatar profile={prof} size="sm" ariaHidden />
                                <span className="truncate">{prof.name}</span>
                              </>
                            ) : (
                              <span className="text-stone-400">Unassigned</span>
                            )}
                          </span>
                          <span className="sm:col-span-4 text-xs font-medium text-stone-900 dark:text-stone-100 truncate">
                            {ev.title}
                          </span>
                          <span className="sm:col-span-2 text-[11px] text-stone-500 dark:text-stone-400 tabular-nums sm:text-right">
                            {isDo
                              ? 'Day off'
                              : ev.startTime && ev.endTime
                                ? `${ev.startTime}–${ev.endTime}`
                                : parsed.versionStamp || 'Manual'}
                          </span>
                        </div>
                      </label>

                      <button
                        type="button"
                        onClick={() => onEditEvent(ev)}
                        className="px-2 py-1 text-[11px] font-medium text-stone-600 dark:text-stone-300 hover:text-indigo-700 dark:hover:text-indigo-300 shrink-0"
                      >
                        Edit
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
