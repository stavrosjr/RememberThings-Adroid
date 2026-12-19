import { useMemo, useState } from 'react';
import { Check, PawPrint, Pin, Plus } from 'lucide-react';
import { useFamily } from '../../context/FamilyContext';
import { REMINDER_TOPICS } from '../../data/categories';
import type { ReminderNote, ReminderTopic } from '../../types';
import { diffDaysISO, formatShortDate } from '../../utils/dateUtils';
import { formatRecurrenceSummary } from '../../utils/recurrenceUtils';
import { MemberAvatarStack } from '../MemberAvatar';

interface KitchenRemindersPanelProps {
  todayISO: string;
  isLarge: boolean;
  onAddReminder: (opts?: { date?: string; topic?: ReminderTopic }) => void;
}

export function KitchenRemindersPanel({
  todayISO,
  isLarge,
  onAddReminder,
}: KitchenRemindersPanelProps) {
  const { reminders, profiles, toggleReminderComplete, toggleReminderPin } = useFamily();
  const [topicFilter, setTopicFilter] = useState<ReminderTopic | 'all'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const sections = useMemo(() => {
    const active = reminders.filter((r) => {
      if (r.completed) return false;
      if (topicFilter === 'all') return true;
      return r.topic === topicFilter;
    });

    const overdue: ReminderNote[] = [];
    const dueToday: ReminderNote[] = [];
    const pinned: ReminderNote[] = [];
    const upcoming: ReminderNote[] = [];
    const noDate: ReminderNote[] = [];

    for (const r of active) {
      if (r.dueDate && r.dueDate < todayISO) {
        overdue.push(r);
      } else if (r.dueDate === todayISO) {
        dueToday.push(r);
      } else if (r.pinned) {
        pinned.push(r);
      } else if (r.dueDate) {
        upcoming.push(r);
      } else {
        noDate.push(r);
      }
    }

    const byDateTitle = (a: ReminderNote, b: ReminderNote) => {
      if (a.dueDate !== b.dueDate) return (a.dueDate || '9999').localeCompare(b.dueDate || '9999');
      return a.title.localeCompare(b.title);
    };

    overdue.sort(byDateTitle);
    dueToday.sort(byDateTitle);
    pinned.sort(byDateTitle);
    upcoming.sort(byDateTitle);
    noDate.sort(byDateTitle);

    return { overdue, dueToday, pinned, upcoming, noDate, total: active.length };
  }, [reminders, topicFilter, todayISO]);

  const handleToggle = async (rem: ReminderNote) => {
    if (busyId) return;
    setBusyId(rem.id);
    try {
      await toggleReminderComplete(rem);
    } finally {
      setBusyId(null);
    }
  };

  const handlePin = async (rem: ReminderNote) => {
    if (busyId) return;
    setBusyId(rem.id);
    try {
      await toggleReminderPin(rem);
    } finally {
      setBusyId(null);
    }
  };

  const renderGroup = (title: string, items: ReminderNote[], tone: 'danger' | 'today' | 'normal') => {
    if (items.length === 0) return null;
    return (
      <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-2.5 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5]/80 dark:bg-[#111A2B]/80 flex items-center justify-between gap-2">
          <h3
            className={`font-display font-bold ${
              tone === 'danger'
                ? 'text-rose-700 dark:text-rose-400'
                : tone === 'today'
                  ? 'text-brand-900 dark:text-gold-400'
                  : 'text-stone-800 dark:text-stone-100'
            } ${isLarge ? 'text-lg' : 'text-base'}`}
          >
            {title}
          </h3>
          <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">{items.length}</span>
        </div>
        <ul className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
          {items.map((rem) => {
            const busy = busyId === rem.id;
            const isOverdue = Boolean(rem.dueDate && rem.dueDate < todayISO);
            const repeat =
              rem.recurrence && rem.recurrence !== 'none'
                ? formatRecurrenceSummary(rem.recurrence, rem.recurrenceConfig, rem.recurrenceCompleted)
                : '';
            return (
              <li key={rem.id} className="flex items-center gap-1 pr-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggle(rem)}
                  className="flex-1 min-w-0 min-h-[56px] px-4 sm:px-5 py-3 text-left flex items-center gap-3.5 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors disabled:opacity-60"
                >
                  <span
                    aria-hidden="true"
                    className={`shrink-0 rounded-lg border-2 flex items-center justify-center ${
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
                    <div className={`font-semibold text-stone-900 dark:text-stone-50 flex items-center gap-2 ${isLarge ? 'text-lg' : 'text-sm sm:text-base'}`}>
                      {rem.topic === 'pet' && !rem.memberIds.some((id) => profileMap.has(id)) && (
                        <PawPrint className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                      )}
                      <span className="truncate">{rem.title}</span>
                    </div>
                    <p className={`text-stone-500 dark:text-stone-400 tabular-nums truncate ${isLarge ? 'text-sm' : 'text-xs'}`}>
                      {rem.dueDate
                        ? isOverdue
                          ? `Overdue · ${formatShortDate(rem.dueDate)} (${Math.abs(diffDaysISO(todayISO, rem.dueDate))}d)`
                          : rem.dueDate === todayISO
                            ? 'Due today'
                            : `Due ${formatShortDate(rem.dueDate)}`
                        : 'No due date'}
                      {repeat ? ` · ${repeat}` : ''}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePin(rem)}
                  aria-label={rem.pinned ? 'Unpin reminder' : 'Pin reminder'}
                  aria-pressed={rem.pinned}
                  className={`min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                    rem.pinned
                      ? 'text-gold-600 dark:text-gold-400 bg-gold-50 dark:bg-gold-400/15'
                      : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]'
                  }`}
                >
                  <Pin className="w-4 h-4" />
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
          <button
            type="button"
            onClick={() => setTopicFilter('all')}
            className={`min-h-[40px] px-3.5 rounded-xl border text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors ${
              topicFilter === 'all'
                ? 'bg-brand-50 dark:bg-brand-900/60 border-brand-400 dark:border-gold-400 text-brand-900 dark:text-gold-300'
                : 'bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#283A5C] text-stone-700 dark:text-stone-200'
            }`}
          >
            All
          </button>
          {REMINDER_TOPICS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTopicFilter(t.id)}
              className={`min-h-[40px] px-3.5 rounded-xl border text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors ${
                topicFilter === t.id
                  ? 'bg-brand-50 dark:bg-brand-900/60 border-brand-400 dark:border-gold-400 text-brand-900 dark:text-gold-300'
                  : 'bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#283A5C] text-stone-700 dark:text-stone-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() =>
            onAddReminder({
              date: todayISO,
              topic: topicFilter === 'all' ? 'other' : topicFilter,
            })
          }
          className="min-h-[42px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Add reminder
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto space-y-3.5 pr-0.5">
        {sections.total === 0 ? (
          <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-8 text-center text-stone-500 dark:text-stone-400">
            <p className={`font-display font-bold text-stone-800 dark:text-stone-100 ${isLarge ? 'text-xl' : 'text-lg'}`}>
              All caught up
            </p>
            <p className="text-sm mt-1">No active reminders in this category.</p>
          </section>
        ) : (
          <>
            {renderGroup('Overdue', sections.overdue, 'danger')}
            {renderGroup('Due today', sections.dueToday, 'today')}
            {renderGroup('Pinned', sections.pinned, 'normal')}
            {renderGroup('Upcoming', sections.upcoming, 'normal')}
            {renderGroup('Checklist & notes', sections.noDate, 'normal')}
          </>
        )}
      </div>
    </div>
  );
}
