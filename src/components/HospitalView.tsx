import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDownUp,
  ArrowRight,
  Camera,
  Check,
  CheckSquare,
  Copy,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Square,
  Stethoscope,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { isSelectablePillRole } from '../data/categories';
import type { AppointmentLetter, EventCategory, FamilyEvent } from '../types';
import { useLiveTodayISO } from '../hooks/useLiveToday';
import {
  diffDaysISO,
  formatCountdown,
  formatFullDate,
  formatShortDate,
} from '../utils/dateUtils';
import {
  LETTER_CATEGORY_LABELS,
  findLetterSearchMatch,
  getEffectiveLetterDate,
  inferLetterCategory,
  isSafeJpegDataUrl,
  sortLettersByDate,
  type LetterSearchMatch,
} from '../utils/letterUtils';
import { MemberAvatarSelector, MemberAvatarStack } from './MemberAvatar';
import { PageHeader } from './PageHeader';

interface HospitalViewProps {
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
  onEditEvent: (event: FamilyEvent) => void;
  onScanLetter: (attachEvent?: FamilyEvent | null, mode?: 'appointment' | 'archive') => void;
  onViewLetter: (letter: AppointmentLetter) => void;
  onViewLetterId: (letterId: string) => void;
  focusRequest?: {
    dateISO?: string;
    memberId?: string;
    eventId?: string;
    nonce: number;
  } | null;
}

type HospitalTab = 'appointments' | 'letters';
type LetterScopeFilter = 'all' | 'appointments' | 'archive';

export function HospitalView({
  onAddEvent,
  onEditEvent,
  onScanLetter,
  onViewLetter,
  onViewLetterId,
  focusRequest,
}: HospitalViewProps) {
  const {
    events,
    profiles,
    letters,
    lettersLoading,
    lettersLoadingMore,
    lettersLoaded,
    lettersHasMore,
    loadLetters,
    loadMoreLetters,
    toggleEventChecklistItem,
    showToast,
  } = useFamily();

  const [subTab, setSubTab] = useState<HospitalTab>('appointments');
  const [apptScope, setApptScope] = useState<'upcoming' | 'past'>('upcoming');
  const [secondaryApptsOpen, setSecondaryApptsOpen] = useState(false);
  const [letterScope, setLetterScope] = useState<LetterScopeFilter>('all');
  const [letterSortOrder, setLetterSortOrder] = useState<'desc' | 'asc'>('desc');
  const [selectedMemberId, setSelectedMemberId] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [copiedRef, setCopiedRef] = useState<string | null>(null);
  const [highlightedEventId, setHighlightedEventId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const highlightTimeoutRef = useRef<number | null>(null);

  const todayISO = useLiveTodayISO();

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!focusRequest) return;
    setSubTab('appointments');
    setQuery('');
    setSelectedMemberId('all');

    if (focusRequest.eventId) {
      const targetEv = events.find((e) => e.id === focusRequest.eventId);
      if (targetEv) {
        if (targetEv.endDate < todayISO) {
          setApptScope('past');
          setSecondaryApptsOpen(true);
        } else {
          setApptScope('upcoming');
          const upcomingAll = events
            .filter((ev) => ev.category === 'health' && ev.endDate >= todayISO)
            .sort((a, b) => {
              if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
              return (a.startTime || '').localeCompare(b.startTime || '');
            });
          if (upcomingAll[0]?.id !== targetEv.id) {
            setSecondaryApptsOpen(true);
          }
        }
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
        const el = document.getElementById(`hospital-appt-${targetId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 80);
    }
  }, [focusRequest, events, todayISO]);

  useEffect(() => {
    if (!lettersLoaded) {
      void loadLetters().catch(() => {
        showToast('Could not load saved letters right now.', 'error');
      });
    }
  }, [lettersLoaded, loadLetters, showToast]);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const linkedEventIds = useMemo(() => new Set(events.map((e) => e.id)), [events]);

  const healthEvents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((ev) => {
      if (ev.category !== 'health') return false;
      if (selectedMemberId !== 'all' && ev.memberIds.length > 0 && !ev.memberIds.includes(selectedMemberId)) {
        return false;
      }
      if (!q) return true;
      return (
        ev.title.toLowerCase().includes(q) ||
        ev.location.toLowerCase().includes(q) ||
        ev.clinician.toLowerCase().includes(q) ||
        ev.referenceNumber.toLowerCase().includes(q) ||
        ev.notes.toLowerCase().includes(q)
      );
    });
  }, [events, selectedMemberId, query]);

  const upcomingAppointments = useMemo(() => {
    return healthEvents
      .filter((ev) => ev.endDate >= todayISO)
      .sort((a, b) => {
        if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
        return (a.startTime || '').localeCompare(b.startTime || '');
      });
  }, [healthEvents, todayISO]);

  const pastAppointments = useMemo(() => {
    return healthEvents
      .filter((ev) => ev.endDate < todayISO)
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
  }, [healthEvents, todayISO]);

  const { filteredLetters, searchMatchMap } = useMemo(() => {
    const q = query.trim();
    const selectedProfileName =
      selectedMemberId !== 'all'
        ? (profileMap.get(selectedMemberId)?.name || '').trim().toLowerCase()
        : '';

    const matchMap = new Map<string, LetterSearchMatch>();
    const matching = letters.filter((l) => {
      if (selectedMemberId !== 'all') {
        const linked = l.eventId ? events.find((e) => e.id === l.eventId) : undefined;
        const patientMatches =
          Boolean(selectedProfileName) &&
          l.patientName.toLowerCase().includes(selectedProfileName);
        const eventMatches =
          Boolean(linked) &&
          (linked!.memberIds.length === 0 || linked!.memberIds.includes(selectedMemberId));
        if (!patientMatches && !eventMatches) {
          return false;
        }
      }

      const category = inferLetterCategory(l);
      if (letterScope === 'appointments' && category !== 'appointment') return false;
      if (letterScope === 'archive' && category === 'appointment') return false;

      if (!q) return true;
      const m = findLetterSearchMatch(l, q);
      if (!m.matched) return false;
      matchMap.set(l.id, m);
      return true;
    });

    return {
      filteredLetters: sortLettersByDate(matching, letterSortOrder),
      searchMatchMap: matchMap,
    };
  }, [letters, query, selectedMemberId, profileMap, events, letterScope, letterSortOrder]);

  const totalUpcomingCount = useMemo(
    () => events.filter((e) => e.category === 'health' && e.endDate >= todayISO).length,
    [events, todayISO]
  );

  const handleCopyRef = async (ref: string) => {
    try {
      await navigator.clipboard.writeText(ref);
      setCopiedRef(ref);
      showToast(`Copied reference ${ref}`, 'success');
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedRef((cur) => (cur === ref ? null : cur));
      }, 2000);
    } catch {
      showToast('Could not copy reference number.', 'error');
    }
  };

  const renderAppointmentRow = (ev: FamilyEvent, showCountdown = true) => {
    const daysAway = diffDaysISO(todayISO, ev.startDate);
    const isHighlighted = highlightedEventId === ev.id;
    return (
      <div
        id={`hospital-appt-${ev.id}`}
        key={ev.id}
        className={`px-3.5 sm:px-5 py-3 sm:py-4 space-y-2 sm:space-y-2.5 transition-all duration-300 ${
          isHighlighted
            ? 'bg-amber-100/90 dark:bg-amber-950/60 ring-2 ring-inset ring-amber-500 shadow-md'
            : ''
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onEditEvent(ev)}
            className="flex-1 min-w-0 text-left group flex items-center gap-3.5"
          >
            {ev.memberIds.length > 0 ? (
              <MemberAvatarStack
                memberIds={ev.memberIds}
                profileMap={profileMap}
                size="lg"
                className="shrink-0"
              />
            ) : (
              <span
                className="w-10 h-10 rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0"
                aria-hidden="true"
              >
                <Stethoscope className="w-4 h-4" />
              </span>
            )}
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 group-hover:text-brand-700 dark:group-hover:text-gold-400 transition-colors">
                  {ev.title}
                </p>
                {showCountdown && (
                  <span className="text-xs font-medium text-rose-700 dark:text-rose-400 tabular-nums">
                    · {formatCountdown(daysAway)}
                  </span>
                )}
              </div>
              <p className="text-xs text-stone-600 dark:text-stone-400 tabular-nums">
                {formatFullDate(ev.startDate)}
                {!ev.allDay && ev.startTime
                  ? ` · ${ev.startTime}${ev.endTime ? `–${ev.endTime}` : ''}`
                  : ' · All day'}
              </p>
              {(ev.location || ev.clinician) && (
                <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                  {[ev.location, ev.clinician].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-[54px] sm:pl-0">
            {ev.referenceNumber && (
              <button
                type="button"
                onClick={() => void handleCopyRef(ev.referenceNumber)}
                title="Copy reference number"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-mono text-stone-700 dark:text-stone-200 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg transition-colors"
              >
                {copiedRef === ev.referenceNumber ? (
                  <Check className="w-3 h-3 text-brand-700 dark:text-gold-400" />
                ) : (
                  <Copy className="w-3 h-3 text-stone-400" />
                )}
                <span>{ev.referenceNumber}</span>
              </button>
            )}

            {ev.letterId ? (
              <button
                type="button"
                onClick={() => onViewLetterId(ev.letterId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-brand-800 dark:text-gold-400 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 hover:bg-brand-100/70 dark:hover:bg-brand-950/80 rounded-lg transition-colors whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                View letter
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onScanLetter(ev)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-stone-600 dark:text-stone-300 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg transition-colors whitespace-nowrap"
              >
                <Camera className="w-3.5 h-3.5" />
                Attach letter
              </button>
            )}
          </div>
        </div>

        {ev.checklist.length > 0 && (
          <ul className="space-y-1 pt-0.5 pl-[54px]">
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

  const renderLetterCard = (letter: AppointmentLetter) => {
    const hasLinkedEvent = letter.eventId && linkedEventIds.has(letter.eventId);
    const hasImage = isSafeJpegDataUrl(letter.imageDataUrl);
    const category = inferLetterCategory(letter);
    const effectiveDate = getEffectiveLetterDate(letter);
    const searchMatch = query.trim() ? searchMatchMap.get(letter.id) : undefined;
    const dateLabel = letter.letterDate
      ? `Dated ${formatShortDate(letter.letterDate)}`
      : letter.appointmentDate
        ? `Appt ${formatShortDate(letter.appointmentDate)}`
        : 'No date set';
    return (
      <button
        key={letter.id}
        type="button"
        onClick={() => onViewLetter(letter)}
        className="text-left bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:border-brand-300 dark:hover:border-brand-700 rounded-2xl overflow-hidden flex flex-row sm:flex-col transition-colors group"
      >
        <div className="w-20 h-20 sm:w-full sm:h-auto sm:aspect-[4/3] shrink-0 bg-[#F4EFE0] dark:bg-[#0D1422] overflow-hidden border-r sm:border-r-0 sm:border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-center">
          {hasImage ? (
            <img
              src={letter.imageDataUrl}
              alt={letter.title}
              loading="lazy"
              className="w-full h-full object-cover object-top group-hover:scale-[1.02] transition-transform duration-200"
            />
          ) : (
            <FileText className="w-7 h-7 sm:w-8 sm:h-8 text-stone-400" />
          )}
        </div>
        <div className="p-3 sm:p-3.5 space-y-0.5 sm:space-y-1 flex-1 min-w-0">
          <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400 tabular-nums truncate">
            {[dateLabel, LETTER_CATEGORY_LABELS[category], letter.patientName]
              .filter(Boolean)
              .join(' · ')}
          </div>
            <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 line-clamp-1 sm:line-clamp-2 group-hover:text-brand-700 dark:group-hover:text-gold-400 transition-colors">
              {letter.title}
            </p>
            <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
              {letter.hospital || letter.department || (effectiveDate ? 'Saved record copy' : 'Edit details to add letter date')}
            </p>
            {searchMatch?.snippet && (
              <p className="text-[11px] text-brand-800 dark:text-gold-300 bg-brand-50/80 dark:bg-brand-950/40 border border-brand-200/70 dark:border-brand-800/60 rounded-lg px-2 py-1 line-clamp-2 leading-snug">
                {searchMatch.pageNumber ? (
                  <span className="font-semibold">Page {searchMatch.pageNumber}: </span>
                ) : null}
                {searchMatch.snippet}
              </p>
            )}
            <div className="pt-0.5 sm:pt-1 flex items-center justify-between gap-2 text-[11px] text-stone-400 dark:text-stone-500 tabular-nums">
              <span className="truncate">
                {[
                  letter.pageCount > 1 ? `${letter.pageCount} pages` : '',
                  letter.referenceNumber ? `Ref ${letter.referenceNumber}` : letter.pageCount === 1 ? '1 page' : '',
                  hasLinkedEvent ? 'Linked' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <span className="inline-flex items-center gap-0.5 font-medium text-brand-700 dark:text-gold-400 shrink-0 group-hover:underline">
                Open
                <ArrowRight className="w-3 h-3" />
              </span>
            </div>
        </div>
      </button>
    );
  };

  const nextAppt = upcomingAppointments[0] || null;
  const remainingUpcoming = nextAppt ? upcomingAppointments.slice(1) : [];
  const displayedAppointments = apptScope === 'upcoming' ? remainingUpcoming : pastAppointments;

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Hospital & health"
        subtitle={`${totalUpcomingCount} upcoming · ${letters.length} saved ${letters.length === 1 ? 'letter' : 'letters'}`}
        actions={
          <>
            <button
              type="button"
              onClick={() => onAddEvent({ category: 'health' })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[40px] text-xs sm:text-sm font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Add appointment</span>
              <span className="sm:hidden">Add</span>
            </button>
            <button
              type="button"
              onClick={() => onScanLetter(null)}
              className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 min-h-[44px] sm:min-h-[40px] text-xs sm:text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl transition-colors whitespace-nowrap"
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>Scan letter</span>
            </button>
          </>
        }
      />

      {/* Controls: 2 focused sub-tabs + search + expandable People filter */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
        <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs self-start max-w-full overflow-x-auto scrollbar-none">
          {(
            [
              {
                id: 'appointments',
                label: `Appointments (${healthEvents.length})`,
              },
              {
                id: 'letters',
                label: `Scanned letters (${filteredLetters.length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3.5 py-1.5 min-h-[36px] rounded-lg font-medium transition-colors whitespace-nowrap tabular-nums ${
                subTab === tab.id
                  ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 border border-[#E6DFCC]/70 dark:border-[#283A5C]'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200 border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <div className="relative flex-1 md:w-56">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search letters, words, clinic, ref..."
              aria-label="Search hospital appointments and letters"
              className="w-full pl-9 pr-3 py-1.5 min-h-[38px] text-sm bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
            />
          </div>
          <button
            type="button"
            onClick={() => void loadLetters(true)}
            disabled={lettersLoading}
            title="Refresh saved letters"
            aria-label="Refresh saved letters"
            className="min-w-[38px] min-h-[38px] flex items-center justify-center text-stone-600 dark:text-stone-300 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${lettersLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {profiles.some((p) => isSelectablePillRole(p.role)) && (
        <MemberAvatarSelector
          profiles={profiles.filter((p) => isSelectablePillRole(p.role))}
          selectedIds={selectedMemberId === 'all' ? [] : [selectedMemberId]}
          onToggle={(id) => setSelectedMemberId((prev) => (prev === id ? 'all' : id))}
          size="lg"
          nowrapScroll
          showCheckBadgeOnSelect={false}
          ringOffsetClass="ring-offset-[#FDFBF5] dark:ring-offset-[#0D1422]"
          allOption={{
            active: selectedMemberId === 'all',
            label: 'Everyone',
            circleText: 'All',
            onClick: () => setSelectedMemberId('all'),
          }}
        />
      )}

      {/* APPOINTMENTS TAB (with integrated Next Appointment spotlight + Upcoming / Past) */}
      {subTab === 'appointments' && (
        <div className="space-y-4">
          {nextAppt ? (
            <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-2.5 bg-rose-50/70 dark:bg-rose-950/25 border-b border-rose-200/70 dark:border-rose-900/40 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-rose-800 dark:text-rose-300">
                  <Stethoscope className="w-4 h-4 shrink-0" />
                  Next appointment
                </span>
                <span className="text-xs font-semibold text-rose-700 dark:text-rose-400 tabular-nums">
                  {formatCountdown(diffDaysISO(todayISO, nextAppt.startDate))}
                </span>
              </div>
              {renderAppointmentRow(nextAppt, false)}
            </section>
          ) : (
            <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-6 sm:p-8 text-center space-y-3">
              <Stethoscope className="w-7 h-7 text-stone-400 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                  {query.trim() ? 'No upcoming appointments match your search' : 'No upcoming hospital appointments'}
                </p>
                <p className="text-xs text-stone-500 dark:text-stone-400 max-w-md mx-auto">
                  Scan an appointment letter to extract the date, clinic, and reference automatically, or add one manually.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onScanLetter(null)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl transition-colors"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Scan letter
                </button>
                <button
                  type="button"
                  onClick={() => onAddEvent({ category: 'health' })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add manually
                </button>
              </div>
            </section>
          )}

          {(remainingUpcoming.length > 0 || pastAppointments.length > 0) && (
            <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-2.5 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setApptScope('upcoming');
                      setSecondaryApptsOpen(true);
                    }}
                    className={`px-3 py-1.5 min-h-[34px] rounded-md font-medium transition-colors tabular-nums ${
                      apptScope === 'upcoming'
                        ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50'
                        : 'text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    Also upcoming ({remainingUpcoming.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setApptScope('past');
                      setSecondaryApptsOpen(true);
                    }}
                    className={`px-3 py-1.5 min-h-[34px] rounded-md font-medium transition-colors tabular-nums ${
                      apptScope === 'past'
                        ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50'
                        : 'text-stone-600 dark:text-stone-400'
                    }`}
                  >
                    Past ({pastAppointments.length})
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  {filteredLetters.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSubTab('letters')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap"
                    >
                      Letters ({filteredLetters.length})
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSecondaryApptsOpen((v) => !v)}
                    aria-expanded={secondaryApptsOpen}
                    className="text-xs font-semibold text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white whitespace-nowrap"
                  >
                    {secondaryApptsOpen ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              {secondaryApptsOpen && (
                displayedAppointments.length === 0 ? (
                  <div className="px-5 py-8 text-center text-sm text-stone-500 dark:text-stone-400">
                    {apptScope === 'upcoming'
                      ? 'No other upcoming appointments after the next one above.'
                      : 'No past hospital or health appointments match your filter.'}
                  </div>
                ) : (
                  <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                    {displayedAppointments.map((ev) =>
                      renderAppointmentRow(ev, apptScope === 'upcoming')
                    )}
                  </div>
                )
              )}
            </section>
          )}
        </div>
      )}

      {/* SCANNED LETTERS TAB */}
      {subTab === 'letters' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs max-w-full overflow-x-auto scrollbar-none">
              {(
                [
                  { id: 'all', label: 'All letters' },
                  { id: 'appointments', label: 'Appointments' },
                  { id: 'archive', label: 'Clinic & results' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setLetterScope(item.id)}
                  className={`px-3 py-1.5 min-h-[34px] rounded-lg font-medium transition-colors whitespace-nowrap ${
                    letterScope === item.id
                      ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setLetterSortOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
                title="Change letter date sort direction"
              >
                <ArrowDownUp className="w-3.5 h-3.5 text-stone-500" />
                {letterSortOrder === 'desc' ? 'Letter date: newest first' : 'Letter date: oldest first'}
              </button>

              <button
                type="button"
                onClick={() => onScanLetter(null, 'archive')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium text-brand-800 dark:text-gold-400 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 hover:bg-brand-100/70 dark:hover:bg-brand-950/80 rounded-xl transition-colors whitespace-nowrap"
              >
                <Archive className="w-3.5 h-3.5" />
                Archive letter
              </button>
            </div>
          </div>

          {lettersLoading && !lettersLoaded ? (
            <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl py-20 flex flex-col items-center gap-3 text-stone-500 dark:text-stone-400">
              <Loader2 className="w-6 h-6 animate-spin text-brand-700 dark:text-brand-400" />
              <span className="text-sm">Loading household letters...</span>
            </div>
          ) : filteredLetters.length === 0 ? (
            <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl py-16 px-6 text-center space-y-3">
              <FileText className="w-8 h-8 text-stone-400 mx-auto" />
              <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                {query.trim() || letterScope !== 'all' || selectedMemberId !== 'all'
                  ? 'No letters match those filters'
                  : 'No saved letters yet'}
              </p>
              <p className="text-xs text-stone-500 dark:text-stone-400 max-w-md mx-auto">
                Scan appointment letters into your calendar, or archive clinic letters, test results, and referrals ordered automatically by the date on each letter.
              </p>
              {!query.trim() && (
                <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => onScanLetter(null, 'archive')}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl transition-colors"
                  >
                    <Archive className="w-4 h-4" />
                    Archive a letter
                  </button>
                  <button
                    type="button"
                    onClick={() => onScanLetter(null, 'appointment')}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
                  >
                    <Camera className="w-4 h-4" />
                    Scan appointment letter
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {filteredLetters.map(renderLetterCard)}
              </div>
              {lettersHasMore && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    disabled={lettersLoadingMore}
                    onClick={() => {
                      void loadMoreLetters().catch(() => {
                        showToast('Could not load more letters right now.', 'error');
                      });
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-60 rounded-xl transition-colors"
                  >
                    {lettersLoadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {lettersLoadingMore ? 'Loading more...' : 'Load more letters'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
