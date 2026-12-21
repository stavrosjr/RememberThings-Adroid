import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, MapPin, Plus, Stethoscope } from 'lucide-react';
import { useFamily } from '../../context/FamilyContext';
import type { EventCategory, FamilyEvent } from '../../types';
import { diffDaysISO, formatCountdown, formatFullDate, formatShortDate } from '../../utils/dateUtils';
import { MemberAvatarStack } from '../MemberAvatar';
import type { DisplayFocusRequest } from './kitchenTypes';

interface KitchenHospitalPanelProps {
  todayISO: string;
  isLarge: boolean;
  focusRequest?: DisplayFocusRequest | null;
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
  onEditEvent: (event: FamilyEvent) => void;
}

export function KitchenHospitalPanel({
  todayISO,
  isLarge,
  focusRequest,
  onAddEvent,
  onEditEvent,
}: KitchenHospitalPanelProps) {
  const { events: allEvents, profiles, toggleEventChecklistItem, showToast } = useFamily();
  const events = useMemo(() => allEvents.filter((ev) => !ev.isPrivate), [allEvents]);
  const [scope, setScope] = useState<'upcoming' | 'past'>('upcoming');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [highlightedEventId, setHighlightedEventId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const rowRefs = useRef<Map<string, HTMLLIElement>>(new Map());

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!focusRequest?.eventId) return;
    const match = events.find((e) => e.id === focusRequest.eventId);
    if (match) {
      setScope(match.endDate < todayISO ? 'past' : 'upcoming');
    } else {
      setScope('upcoming');
    }
    setHighlightedEventId(focusRequest.eventId);
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedEventId(null);
    }, 2800);
    window.setTimeout(() => {
      const el = rowRefs.current.get(focusRequest.eventId!);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  }, [focusRequest, events, todayISO]);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const appointments = useMemo(() => {
    const health = events.filter((e) => e.category === 'health');
    if (scope === 'upcoming') {
      return health
        .filter((e) => e.endDate >= todayISO)
        .sort((a, b) => {
          if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
          return (a.startTime || '').localeCompare(b.startTime || '');
        });
    }
    return health
      .filter((e) => e.endDate < todayISO)
      .sort((a, b) => b.startDate.localeCompare(a.startDate));
  }, [events, scope, todayISO]);

  const handleCopyRef = async (ev: FamilyEvent) => {
    if (!ev.referenceNumber) return;
    try {
      await navigator.clipboard.writeText(ev.referenceNumber);
      setCopiedId(ev.id);
      showToast('Booking reference copied', 'success');
      window.setTimeout(() => setCopiedId((cur) => (cur === ev.id ? null : cur)), 1800);
    } catch {
      showToast(ev.referenceNumber, 'default');
    }
  };

  const handleToggleChecklist = async (ev: FamilyEvent, itemId: string) => {
    const key = `${ev.id}:${itemId}`;
    if (busyKey) return;
    setBusyKey(key);
    try {
      await toggleEventChecklistItem(ev, itemId);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label="Appointment scope"
          className="inline-flex items-center bg-[#F4EFE0] dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'upcoming'}
            onClick={() => setScope('upcoming')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors ${
              scope === 'upcoming'
                ? 'bg-white dark:bg-gold-400 text-brand-900 dark:text-brand-950 shadow-xs'
                : 'text-stone-600 dark:text-stone-300'
            }`}
          >
            Upcoming
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'past'}
            onClick={() => setScope('past')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-colors ${
              scope === 'past'
                ? 'bg-white dark:bg-gold-400 text-brand-900 dark:text-brand-950 shadow-xs'
                : 'text-stone-600 dark:text-stone-300'
            }`}
          >
            Past
          </button>
        </div>

        <button
          type="button"
          onClick={() => onAddEvent({ date: todayISO, category: 'health' })}
          className="min-h-[42px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Add appointment
        </button>
      </div>

      <section className="flex-1 min-h-0 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden flex flex-col">
        {appointments.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-2 text-stone-500 dark:text-stone-400">
            <Stethoscope className="w-8 h-8 opacity-75" />
            <p className={`font-display font-bold text-stone-800 dark:text-stone-100 ${isLarge ? 'text-xl' : 'text-lg'}`}>
              {scope === 'upcoming' ? 'No upcoming appointments' : 'No past appointments'}
            </p>
            <p className="text-sm">
              {scope === 'upcoming'
                ? 'Tap Add appointment above to record a clinic or GP visit.'
                : 'Past health appointments appear here once they have passed.'}
            </p>
          </div>
        ) : (
          <ul className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#ECE6D6] dark:divide-[#223250]">
            {appointments.map((ev) => {
              const days = diffDaysISO(todayISO, ev.startDate);
              const isHighlighted = highlightedEventId === ev.id;
              return (
                <li
                  key={ev.id}
                  ref={(el) => {
                    if (el) rowRefs.current.set(ev.id, el);
                    else rowRefs.current.delete(ev.id);
                  }}
                  className={`p-4 sm:p-5 space-y-3 transition-colors ${
                    isHighlighted
                      ? 'bg-gold-50/85 dark:bg-gold-400/12 ring-2 ring-inset ring-gold-400/80'
                      : ''
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <button
                      type="button"
                      onClick={() => onEditEvent(ev)}
                      className="flex-1 min-w-0 text-left flex items-start gap-3.5 hover:opacity-85 transition-opacity"
                    >
                      <div className={`shrink-0 tabular-nums pt-0.5 ${isLarge ? 'w-28 text-sm' : 'w-24 text-xs sm:text-sm'}`}>
                        <span className="font-bold text-rose-700 dark:text-rose-400 block leading-tight">
                          {scope === 'upcoming'
                            ? days <= 0
                              ? 'Today'
                              : formatCountdown(days)
                            : formatShortDate(ev.startDate)}
                        </span>
                        <span className="text-xs text-stone-500 dark:text-stone-400">
                          {ev.allDay || !ev.startTime ? 'All day' : ev.startTime}
                          {!ev.allDay && ev.endTime ? `–${ev.endTime}` : ''}
                        </span>
                      </div>

                      <MemberAvatarStack
                        memberIds={ev.memberIds}
                        profileMap={profileMap}
                        size={isLarge ? 'lg' : 'md'}
                        max={2}
                      />

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className={`font-display font-bold text-stone-900 dark:text-stone-50 leading-snug ${isLarge ? 'text-lg sm:text-xl' : 'text-base'}`}>
                          {ev.title}
                        </p>
                        <p className={`text-stone-600 dark:text-stone-300 ${isLarge ? 'text-sm' : 'text-xs sm:text-sm'}`}>
                          {formatFullDate(ev.startDate)}
                          {ev.clinician ? ` · ${ev.clinician}` : ''}
                        </p>
                        {ev.location && (
                          <p className={`text-stone-500 dark:text-stone-400 inline-flex items-center gap-1 ${isLarge ? 'text-sm' : 'text-xs'}`}>
                            <MapPin className="w-3.5 h-3.5 shrink-0" />
                            <span>{ev.location}</span>
                          </p>
                        )}
                      </div>
                    </button>

                    {ev.referenceNumber && (
                      <button
                        type="button"
                        onClick={() => void handleCopyRef(ev)}
                        className="min-h-[42px] px-3 rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-[#FDFBF5] dark:bg-[#111A2B] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] text-xs font-semibold tabular-nums inline-flex items-center gap-1.5 shrink-0"
                        title="Copy booking reference"
                      >
                        {copiedId === ev.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-stone-500" />
                        )}
                        <span className="max-w-[120px] truncate">{ev.referenceNumber}</span>
                      </button>
                    )}
                  </div>

                  {/* Interactive pre-appointment checklist */}
                  {ev.checklist && ev.checklist.length > 0 && (
                    <div className="pl-0 sm:pl-28 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {ev.checklist.map((item) => {
                        const busy = busyKey === `${ev.id}:${item.id}`;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleChecklist(ev, item.id)}
                            className={`min-h-[44px] px-3 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-colors disabled:opacity-60 ${
                              item.done
                                ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900 text-stone-500 dark:text-stone-400 line-through'
                                : 'bg-[#FDFBF5] dark:bg-[#111A2B] border-[#ECE6D6] dark:border-[#223250] text-stone-800 dark:text-stone-100 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`w-5 h-5 rounded-md border-2 shrink-0 flex items-center justify-center ${
                                item.done
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : 'border-brand-700/45 dark:border-gold-400/60'
                              }`}
                            >
                              {item.done && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                            </span>
                            <span className={`truncate ${isLarge ? 'text-sm' : 'text-xs sm:text-sm'}`}>
                              {item.text}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
