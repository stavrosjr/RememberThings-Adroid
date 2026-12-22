import { useMemo, useState } from 'react';
import { Cake, Heart, PawPrint, Plus, Users } from 'lucide-react';
import { useFamily } from '../../context/FamilyContext';
import {
  formatBirthdayDisplayTitle,
  isBirthdayCategory,
  resolveBirthdayGroup,
  type BirthdayGroup,
} from '../../data/categories';
import type { EventCategory, FamilyEvent } from '../../types';
import {
  formatCountdown,
  formatShortDate,
  getNextBirthdayOccurrence,
} from '../../utils/dateUtils';

type BirthdayFilter = 'all' | 'household' | 'extended' | 'pet' | 'other';

interface KitchenBirthdaysPanelProps {
  todayISO: string;
  isLarge: boolean;
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
  onEditEvent: (event: FamilyEvent) => void;
}

function renderGroupIcon(group: BirthdayGroup) {
  switch (group) {
    case 'pet':
      return <PawPrint className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />;
    case 'extended':
      return <Users className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />;
    case 'anniversary':
      return <Heart className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0" />;
    default:
      return <Cake className="w-4 h-4 text-fuchsia-700 dark:text-fuchsia-400 shrink-0" />;
  }
}

export function KitchenBirthdaysPanel({
  todayISO,
  isLarge,
  onAddEvent,
  onEditEvent,
}: KitchenBirthdaysPanelProps) {
  const { events: allEvents, profiles } = useFamily();
  const events = useMemo(() => allEvents.filter((ev) => !ev.isPrivate), [allEvents]);
  const [filter, setFilter] = useState<BirthdayFilter>('all');

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const birthdayItems = useMemo(() => {
    return events
      .filter((e) => isBirthdayCategory(e.category))
      .map((event) => {
        const occ = getNextBirthdayOccurrence(event, todayISO);
        const group = resolveBirthdayGroup(event, profiles);
        const title = formatBirthdayDisplayTitle(event, profileMap);
        return { event, occ, group, title };
      })
      .filter((item) => {
        if (filter === 'all') return true;
        if (filter === 'other') return item.group === 'friend' || item.group === 'anniversary';
        return item.group === filter;
      })
      .sort((a, b) => a.occ.daysAway - b.occ.daysAway || a.title.localeCompare(b.title));
  }, [events, profiles, profileMap, todayISO, filter]);

  const comingUpSoon = useMemo(
    () => birthdayItems.filter((item) => item.occ.daysAway <= 30),
    [birthdayItems]
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'household', label: 'Household' },
              { id: 'extended', label: 'Extended' },
              { id: 'pet', label: 'Pets' },
              { id: 'other', label: 'Friends & more' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[40px] px-3.5 rounded-xl border text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors ${
                filter === tab.id
                  ? 'bg-brand-50 dark:bg-brand-900/60 border-brand-400 dark:border-gold-400 text-brand-900 dark:text-gold-300'
                  : 'bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#283A5C] text-stone-700 dark:text-stone-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onAddEvent({ date: todayISO, category: 'occasion' })}
          className="min-h-[42px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Add birthday
        </button>
      </div>

      {/* Next 30 days callout strip */}
      {comingUpSoon.length > 0 && (
        <section className="shrink-0 bg-fuchsia-50/75 dark:bg-fuchsia-950/30 border border-fuchsia-200/80 dark:border-fuchsia-900/70 rounded-2xl p-3.5 sm:p-4">
          <p className="text-xs font-semibold text-fuchsia-900 dark:text-fuchsia-300 mb-2">
            Coming up in the next 30 days
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {comingUpSoon.slice(0, 6).map(({ event, occ, group, title }) => (
              <button
                key={event.id}
                type="button"
                onClick={() => onEditEvent(event)}
                className="min-h-[54px] px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#152036] border border-fuchsia-200/70 dark:border-fuchsia-900/60 hover:bg-fuchsia-50/60 dark:hover:bg-[#1C2A45] text-left flex items-center gap-3 transition-colors"
              >
                {renderGroupIcon(group)}
                <div className="min-w-0 flex-1">
                  <p className={`font-semibold text-stone-900 dark:text-stone-50 truncate ${isLarge ? 'text-base' : 'text-sm'}`}>
                    {title}
                    {occ.turningAge !== null ? ` · ${occ.turningAge}` : ''}
                  </p>
                  <p className="text-xs text-fuchsia-800 dark:text-fuchsia-300 tabular-nums">
                    {occ.daysAway === 0 ? 'Today!' : formatCountdown(occ.daysAway)} · {formatShortDate(occ.nextDate)}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Full sorted countdown list */}
      <section className="flex-1 min-h-0 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden flex flex-col">
        {birthdayItems.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-2 text-stone-500 dark:text-stone-400">
            <Cake className="w-8 h-8 opacity-75" />
            <p className={`font-display font-bold text-stone-800 dark:text-stone-100 ${isLarge ? 'text-xl' : 'text-lg'}`}>
              No birthdays found
            </p>
            <p className="text-sm">Tap Add birthday above to save a date and age countdown.</p>
          </div>
        ) : (
          <ul className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#ECE6D6] dark:divide-[#223250]">
            {birthdayItems.map(({ event, occ, group, title }) => (
              <li key={event.id}>
                <button
                  type="button"
                  onClick={() => onEditEvent(event)}
                  className="w-full min-h-[58px] px-4 sm:px-5 py-3 text-left flex items-center gap-3.5 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors"
                >
                  <div className={`shrink-0 tabular-nums ${isLarge ? 'w-24 text-sm' : 'w-20 text-xs sm:text-sm'}`}>
                    <span className={`font-bold block leading-tight ${occ.daysAway <= 14 ? 'text-fuchsia-700 dark:text-fuchsia-400' : 'text-brand-800 dark:text-gold-400'}`}>
                      {occ.daysAway === 0 ? 'Today!' : formatCountdown(occ.daysAway)}
                    </span>
                    <span className="text-xs text-stone-500 dark:text-stone-400">
                      {formatShortDate(occ.nextDate)}
                    </span>
                  </div>

                  {renderGroupIcon(group)}

                  <div className="min-w-0 flex-1">
                    <p className={`font-semibold text-stone-900 dark:text-stone-50 truncate ${isLarge ? 'text-lg' : 'text-sm sm:text-base'}`}>
                      {title}
                      {occ.turningAge !== null ? (
                        <span className="font-normal text-fuchsia-700 dark:text-fuchsia-300">
                          {' '}· Turns {occ.turningAge}
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400 capitalize">
                      {group === 'anniversary' ? 'Anniversary / milestone' : group}
                      {event.notes ? ` · ${event.notes}` : ''}
                    </p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
