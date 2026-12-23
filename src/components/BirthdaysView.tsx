import React, { useMemo, useState } from 'react';
import { Cake, ChevronDown, Heart, PawPrint, Plus, Users, X } from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import {
  BIRTHDAY_GROUPS,
  birthdayGroupToSourceTag,
  isBirthdayCategory,
  resolveBirthdayGroup,
  type BirthdayGroup,
} from '../data/categories';
import {
  LIMITS,
  type EventCategory,
  type FamilyEvent,
  type MemberColor,
  type MemberRole,
} from '../types';
import { useLiveTodayISO } from '../hooks/useLiveToday';
import {
  formatCountdown,
  formatShortDate,
  getNextBirthdayOccurrence,
} from '../utils/dateUtils';
import { isUKOccasionEvent } from '../utils/ukOccasions';
import { formatFirestoreUserError } from '../lib/firebase';
import { PageHeader } from './PageHeader';

interface BirthdaysViewProps {
  events: FamilyEvent[];
  onEditEvent: (event: FamilyEvent) => void;
  onAddEvent: (opts?: { date?: string; category?: EventCategory }) => void;
}

type BirthdayFilter = 'all' | 'household' | 'extended' | 'pet' | 'other';

const MONTHS_UK = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const COLOR_CYCLE: MemberColor[] = [
  'amber',
  'emerald',
  'blue',
  'rose',
  'violet',
  'cyan',
  'orange',
  'slate',
];

function groupToProfileRole(group: BirthdayGroup): MemberRole {
  if (group === 'pet') return 'pet';
  if (group === 'extended') return 'relative';
  if (group === 'household') return 'child';
  return 'other';
}

function renderGroupIcon(group: BirthdayGroup, className = 'w-4 h-4') {
  switch (group) {
    case 'pet':
      return <PawPrint className={className} />;
    case 'extended':
      return <Users className={className} />;
    case 'anniversary':
      return <Heart className={className} />;
    default:
      return <Cake className={className} />;
  }
}

function getGroupIconBoxClass(group: BirthdayGroup): string {
  switch (group) {
    case 'pet':
      return 'bg-amber-100/90 text-amber-800 dark:bg-amber-950/65 dark:text-amber-300';
    case 'extended':
      return 'bg-sky-100/90 text-sky-800 dark:bg-sky-950/65 dark:text-sky-300';
    case 'anniversary':
      return 'bg-rose-100/90 text-rose-800 dark:bg-rose-950/65 dark:text-rose-300';
    default:
      return 'bg-fuchsia-100/80 text-fuchsia-800 dark:bg-fuchsia-950/60 dark:text-fuchsia-300';
  }
}

function getGroupLabel(group: BirthdayGroup): string {
  switch (group) {
    case 'household':
      return 'Household';
    case 'extended':
      return 'Extended family';
    case 'pet':
      return 'Pet';
    case 'anniversary':
      return 'Milestone';
    default:
      return 'Friend';
  }
}

function formatBirthdayTitle(rawName: string, group: BirthdayGroup, isGotchaDay: boolean): string {
  const clean = rawName.trim();
  if (!clean) return '';
  if (/\b(birthday|bday|anniversary|gotcha|day)\b/i.test(clean)) {
    return clean.slice(0, LIMITS.EVENT_TITLE_MAX);
  }
  if (group === 'anniversary') {
    return `${clean} Anniversary`.slice(0, LIMITS.EVENT_TITLE_MAX);
  }
  const possessive = clean.endsWith('s') || clean.endsWith('S') ? `${clean}’` : `${clean}’s`;
  if (group === 'pet' && isGotchaDay) {
    return `${possessive} Gotcha Day`.slice(0, LIMITS.EVENT_TITLE_MAX);
  }
  return `${possessive} Birthday`.slice(0, LIMITS.EVENT_TITLE_MAX);
}

export function BirthdaysView({ events, onEditEvent, onAddEvent }: BirthdaysViewProps) {
  const { profiles, addEvent, addProfile } = useFamily();
  const todayISO = useLiveTodayISO();

  const [activeFilter, setActiveFilter] = useState<BirthdayFilter>('all');
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [spotlightOpen, setSpotlightOpen] = useState(false);

  // Quick-add form state
  const [group, setGroup] = useState<BirthdayGroup>('extended');
  const [name, setName] = useState('');
  const [fullDate, setFullDate] = useState('');
  const [yearUnknown, setYearUnknown] = useState(false);
  const [dayNum, setDayNum] = useState('1');
  const [monthNum, setMonthNum] = useState('1');
  const [isGotchaDay, setIsGotchaDay] = useState(false);
  const [notes, setNotes] = useState('');
  const [alsoCreateProfile, setAlsoCreateProfile] = useState(false);
  const [householdRole, setHouseholdRole] = useState<'parent' | 'child'>('child');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const birthdays = useMemo(() => {
    return events
      .filter((e) => isBirthdayCategory(e.category) && !isUKOccasionEvent(e))
      .map((event) => ({
        event,
        group: resolveBirthdayGroup(event, profiles),
        ...getNextBirthdayOccurrence(event, todayISO),
      }))
      .sort((a, b) => a.daysAway - b.daysAway);
  }, [events, profiles, todayISO]);

  const counts = useMemo(() => {
    let household = 0;
    let extended = 0;
    let pet = 0;
    let other = 0;
    for (const item of birthdays) {
      if (item.group === 'household') household++;
      else if (item.group === 'extended') extended++;
      else if (item.group === 'pet') pet++;
      else other++;
    }
    return { all: birthdays.length, household, extended, pet, other };
  }, [birthdays]);

  const filteredBirthdays = useMemo(() => {
    if (activeFilter === 'all') return birthdays;
    if (activeFilter === 'other') {
      return birthdays.filter((b) => b.group === 'friend' || b.group === 'anniversary');
    }
    return birthdays.filter((b) => b.group === activeFilter);
  }, [birthdays, activeFilter]);

  const upcoming30Days = useMemo(
    () => birthdays.filter((b) => b.daysAway <= 30),
    [birthdays]
  );
  const thisMonthCount = upcoming30Days.length;

  const openQuickAdd = (presetGroup?: BirthdayGroup) => {
    setFormError('');
    const nextGroup =
      presetGroup ??
      (activeFilter === 'pet'
        ? 'pet'
        : activeFilter === 'household'
          ? 'household'
          : activeFilter === 'other'
            ? 'friend'
            : 'extended');
    setGroup(nextGroup);
    setName('');
    setFullDate('');
    setYearUnknown(false);
    setDayNum('1');
    setMonthNum('1');
    setIsGotchaDay(false);
    setNotes('');
    setAlsoCreateProfile(nextGroup === 'household');
    setQuickAddOpen(true);
  };

  const handleGroupPick = (next: BirthdayGroup) => {
    setGroup(next);
    if (next !== 'pet') setIsGotchaDay(false);
    if (next === 'anniversary') setAlsoCreateProfile(false);
    else if (next === 'household') setAlsoCreateProfile(true);
    else setAlsoCreateProfile(false);
  };

  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const cleanName = name.trim();
    if (!cleanName) {
      setFormError('Please enter a name.');
      return;
    }

    let resolvedDate = '';
    let birthYear: number | null = null;

    if (yearUnknown) {
      const m = Number.parseInt(monthNum, 10);
      const d = Number.parseInt(dayNum, 10);
      const currentYear = Number.parseInt(todayISO.slice(0, 4), 10) || 2026;
      // Validate day in month (allow 29 Feb using leap year 2024 as anchor)
      const checkYear = m === 2 && d === 29 ? 2024 : currentYear;
      const probe = new Date(Date.UTC(checkYear, m - 1, d));
      if (
        probe.getUTCMonth() !== m - 1 ||
        probe.getUTCDate() !== d
      ) {
        setFormError('Please choose a valid day for that month.');
        return;
      }
      resolvedDate = `${checkYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      birthYear = null;
    } else {
      if (!fullDate) {
        setFormError('Please pick a date, or tick “Birth year unknown”.');
        return;
      }
      resolvedDate = fullDate;
      const parsedY = Number.parseInt(fullDate.slice(0, 4), 10);
      if (
        !Number.isNaN(parsedY) &&
        parsedY >= LIMITS.BIRTH_YEAR_MIN &&
        parsedY <= LIMITS.BIRTH_YEAR_MAX
      ) {
        birthYear = parsedY;
      }
    }

    setSaving(true);
    try {
      const cleanNotes = notes.trim();
      const canAddProfile =
        alsoCreateProfile && group !== 'anniversary' && !isGotchaDay && !yearUnknown && !cleanNotes;

      if (canAddProfile) {
        const nextColor = COLOR_CYCLE[profiles.length % COLOR_CYCLE.length];
        const role: MemberRole =
          group === 'household' ? householdRole : groupToProfileRole(group);
        await addProfile({
          name: cleanName.slice(0, LIMITS.PROFILE_NAME_MAX),
          role,
          color: nextColor,
          birthDate: resolvedDate,
          birthYear,
        });
      } else if (alsoCreateProfile && group !== 'anniversary') {
        // Create the shared profile without auto-birthday only if we need custom notes/gotcha-day/no-year
        const nextColor = COLOR_CYCLE[profiles.length % COLOR_CYCLE.length];
        const role: MemberRole =
          group === 'household' ? householdRole : groupToProfileRole(group);
        const pid = await addProfile({
          name: cleanName.slice(0, LIMITS.PROFILE_NAME_MAX),
          role,
          color: nextColor,
          birthYear,
          birthDate: '',
        });
        await addEvent({
          title: formatBirthdayTitle(cleanName, group, isGotchaDay),
          category: 'occasion',
          startDate: resolvedDate,
          endDate: resolvedDate,
          allDay: true,
          startTime: '',
          endTime: '',
          memberIds: pid ? [pid] : [],
          location: '',
          clinician: '',
          recurrence: 'yearly',
          birthYear,
          childcareNeeded: false,
          checklist: [],
          sourceTag: birthdayGroupToSourceTag(group),
          notes: cleanNotes,
        });
      } else {
        await addEvent({
          title: formatBirthdayTitle(cleanName, group, isGotchaDay),
          category: 'occasion',
          startDate: resolvedDate,
          endDate: resolvedDate,
          allDay: true,
          startTime: '',
          endTime: '',
          memberIds: [],
          location: '',
          clinician: '',
          recurrence: 'yearly',
          birthYear,
          childcareNeeded: false,
          checklist: [],
          sourceTag: birthdayGroupToSourceTag(group),
          notes: cleanNotes,
        });
      }

      setQuickAddOpen(false);
      setName('');
      setNotes('');
      setFullDate('');
    } catch (err) {
      setFormError(formatFirestoreUserError(err, 'Could not save birthday.'));
    } finally {
      setSaving(false);
    }
  };

  const activeGroupMeta =
    BIRTHDAY_GROUPS.find((g) => g.id === group) || BIRTHDAY_GROUPS[0];

  const filterTabs: Array<{ id: BirthdayFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'household', label: 'Household', count: counts.household },
    { id: 'extended', label: 'Extended family', count: counts.extended },
    { id: 'pet', label: 'Pets', count: counts.pet },
    { id: 'other', label: 'Friends & milestones', count: counts.other },
  ];

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Birthdays & milestones"
        subtitle={`${birthdays.length} saved · ${thisMonthCount} in next 30 days`}
        actions={
          <button
            type="button"
            onClick={() => (quickAddOpen ? setQuickAddOpen(false) : openQuickAdd())}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[38px] text-xs sm:text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            {quickAddOpen ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>{quickAddOpen ? 'Close form' : 'Add birthday'}</span>
          </button>
        }
      />

      {/* Inline Quick-Add Drawer */}
      {quickAddOpen && (
        <form
          onSubmit={handleQuickAddSubmit}
          className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-4 sm:p-5 space-y-3.5 sm:space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
                Quick add birthday or milestone
              </h3>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Repeats yearly on your shared calendar and calculates ages automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setQuickAddOpen(false);
                onAddEvent({ category: 'occasion' });
              }}
              className="text-xs font-medium text-brand-800 dark:text-gold-400 hover:underline whitespace-nowrap"
            >
              Open full event form
            </button>
          </div>

          {formError && (
            <div className="text-xs text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5 break-words">
              {formError}
            </div>
          )}

          {/* Group selector */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-stone-700 dark:text-stone-300">
              Who is this for?
            </span>
            <div className="flex flex-wrap gap-1.5">
              {BIRTHDAY_GROUPS.map((item) => {
                const active = group === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleGroupPick(item.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-xl border transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#1D2939] dark:bg-stone-100 text-white dark:text-stone-950 border-[#1D2939] dark:border-stone-100'
                        : 'bg-[#FFFDF8] dark:bg-[#111A2B] text-stone-700 dark:text-stone-300 border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                    }`}
                  >
                    {renderGroupIcon(item.id, 'w-3.5 h-3.5 shrink-0')}
                    <span>{item.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Name + Date */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6 space-y-1.5">
              <label
                htmlFor="quick-bday-name"
                className="block text-xs font-medium text-stone-700 dark:text-stone-300"
              >
                {group === 'pet'
                  ? 'Pet’s name'
                  : group === 'anniversary'
                    ? 'Milestone title'
                    : 'Name'}
              </label>
              <input
                id="quick-bday-name"
                type="text"
                required
                autoFocus
                maxLength={LIMITS.PROFILE_NAME_MAX + 20}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={activeGroupMeta.placeholder}
                className="w-full px-3.5 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
              />
            </div>

            <div className="sm:col-span-6 space-y-1.5">
              <label
                htmlFor="quick-bday-date"
                className="block text-xs font-medium text-stone-700 dark:text-stone-300"
              >
                {group === 'pet' && isGotchaDay
                  ? 'Gotcha / adoption date'
                  : group === 'anniversary'
                    ? 'Date'
                    : yearUnknown
                      ? 'Day & month'
                      : 'Date of birth'}
              </label>
              {yearUnknown ? (
                <div className="grid grid-cols-2 gap-2">
                  <select
                    aria-label="Day of month"
                    value={dayNum}
                    onChange={(e) => setDayNum(e.target.value)}
                    className="px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                  >
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                      <option key={d} value={String(d)}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Month"
                    value={monthNum}
                    onChange={(e) => setMonthNum(e.target.value)}
                    className="px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                  >
                    {MONTHS_UK.map((label, idx) => (
                      <option key={label} value={String(idx + 1)}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <input
                  id="quick-bday-date"
                  type="date"
                  required
                  value={fullDate}
                  onChange={(e) => setFullDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                />
              )}
            </div>
          </div>

          {/* Options row */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-stone-600 dark:text-stone-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={yearUnknown}
                onChange={(e) => setYearUnknown(e.target.checked)}
                className="w-4 h-4 rounded accent-brand-700"
              />
              <span>{group === 'anniversary' ? 'Year unknown' : 'Birth year unknown'}</span>
            </label>

            {group === 'pet' && (
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isGotchaDay}
                  onChange={(e) => setIsGotchaDay(e.target.checked)}
                  className="w-4 h-4 rounded accent-brand-700"
                />
                <span>Gotcha day / adoption date</span>
              </label>
            )}

            {group !== 'anniversary' && (
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={alsoCreateProfile}
                  onChange={(e) => setAlsoCreateProfile(e.target.checked)}
                  className="w-4 h-4 rounded accent-brand-700"
                />
                <span>Also add to calendar member profiles</span>
              </label>
            )}

            {alsoCreateProfile && group === 'household' && (
              <select
                aria-label="Household role"
                value={householdRole}
                onChange={(e) => setHouseholdRole(e.target.value as 'parent' | 'child')}
                className="px-2.5 py-1 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-800 dark:text-stone-200"
              >
                <option value="child">Child</option>
                <option value="parent">Parent / Carer</option>
              </select>
            )}
          </div>

          {/* Notes / breed / relationship / gift ideas */}
          <div className="space-y-1.5">
            <label
              htmlFor="quick-bday-notes"
              className="block text-xs font-medium text-stone-700 dark:text-stone-300"
            >
              {group === 'pet'
                ? 'Breed, species or treat ideas'
                : group === 'extended'
                  ? 'Relationship or gift ideas'
                  : 'Notes or gift ideas'}{' '}
              <span className="text-stone-400 font-normal">(optional)</span>
            </label>
            <input
              id="quick-bday-notes"
              type="text"
              maxLength={LIMITS.EVENT_NOTES_MAX}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={activeGroupMeta.detailPlaceholder}
              className="w-full px-3.5 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-stone-500 dark:text-stone-400">
              {group !== 'anniversary' && !alsoCreateProfile
                ? 'Saved as a birthday only so your calendar filter bar stays tidy.'
                : group !== 'anniversary' && alsoCreateProfile
                  ? 'Will also appear in your shared member list so you can assign vet visits or events.'
                  : 'Repeats automatically every year on your calendar.'}
            </p>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={() => setQuickAddOpen(false)}
                disabled={saving}
                className="px-3.5 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] rounded-xl hover:bg-[#F4EFE0] dark:hover:bg-[#223250]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !name.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-50 rounded-xl transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save birthday'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Next 30 days spotlight (expandable accordion) */}
      {upcoming30Days.length > 0 && (
        <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setSpotlightOpen((o) => !o)}
            aria-expanded={spotlightOpen}
            className="w-full px-4 py-2.5 bg-fuchsia-50/70 dark:bg-fuchsia-950/25 flex items-center justify-between gap-2 text-left hover:bg-fuchsia-50 dark:hover:bg-fuchsia-950/40 transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Cake className="w-4 h-4 text-fuchsia-800 dark:text-fuchsia-300 shrink-0" />
              <span className="text-xs font-semibold text-fuchsia-900 dark:text-fuchsia-200 truncate">
                Next 30 days
                {!spotlightOpen && upcoming30Days[0] && (
                  <span className="ml-1.5 font-normal text-fuchsia-800/90 dark:text-fuchsia-300/90">
                    · {upcoming30Days[0].event.title} ({formatCountdown(upcoming30Days[0].daysAway)})
                  </span>
                )}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-xs font-medium text-fuchsia-800 dark:text-fuchsia-300 tabular-nums">
                {upcoming30Days.length} coming up
              </span>
              <ChevronDown
                className={`w-4 h-4 text-fuchsia-700 dark:text-fuchsia-300 transition-transform ${
                  spotlightOpen ? 'rotate-180' : ''
                }`}
              />
            </div>
          </button>

          {spotlightOpen && (
            <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250] border-t border-fuchsia-200/70 dark:border-fuchsia-900/40">
              {upcoming30Days.map(({ event, group: itemGroup, nextDate, daysAway, turningAge }) => {
                const isGotcha = /\bgotcha\b/i.test(event.title);
                const ageNote =
                  turningAge !== null
                    ? itemGroup === 'anniversary'
                      ? `${turningAge} yrs`
                      : isGotcha
                        ? `${turningAge} yr${turningAge === 1 ? '' : 's'} together`
                        : `Turning ${turningAge}`
                    : '';
                return (
                  <button
                    key={`next-${event.id}`}
                    type="button"
                    onClick={() => onEditEvent(event)}
                    className="w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${getGroupIconBoxClass(itemGroup)}`}
                        aria-hidden="true"
                      >
                        {renderGroupIcon(itemGroup, 'w-3.5 h-3.5')}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                          {event.title}
                        </p>
                        <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums truncate">
                          {formatShortDate(nextDate)}
                          {ageNote ? ` · ${ageNote}` : ''}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-fuchsia-800 dark:text-fuchsia-300 tabular-nums whitespace-nowrap shrink-0">
                      {formatCountdown(daysAway)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Underline filter tabs */}
      <div
        role="tablist"
        aria-label="Filter birthdays by group"
        className="flex items-center gap-1 overflow-x-auto scrollbar-none border-b border-[#E6DFCC] dark:border-[#283A5C]"
      >
        {filterTabs.map((tab) => {
          const active = activeFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveFilter(tab.id)}
              className={`px-3 py-2 text-xs sm:text-sm font-medium border-b-2 -mb-px whitespace-nowrap transition-colors tabular-nums ${
                active
                  ? 'border-brand-700 dark:border-gold-400 text-stone-950 dark:text-stone-50 font-semibold'
                  : 'border-transparent text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
              }`}
            >
              {tab.label}
              <span className="ml-1.5 text-[11px] text-stone-400 dark:text-stone-500">
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Birthday list */}
      <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
        {filteredBirthdays.length === 0 ? (
          <div className="px-6 py-14 text-center space-y-3">
            <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
              {birthdays.length === 0
                ? 'No birthdays or anniversaries yet'
                : activeFilter === 'pet'
                  ? 'No pet birthdays saved yet'
                  : activeFilter === 'extended'
                    ? 'No extended family birthdays saved yet'
                    : activeFilter === 'household'
                      ? 'No household birthdays saved yet'
                      : 'No friend birthdays or milestones saved yet'}
            </p>
            <p className="text-sm text-stone-500 dark:text-stone-400 max-w-md mx-auto">
              {activeFilter === 'pet'
                ? 'Track dogs, cats, rabbits and more — including gotcha days, turning ages, and favourite treats.'
                : activeFilter === 'extended'
                  ? 'Add grandparents, aunts, uncles, cousins, and in-laws without cluttering your calendar filter bar.'
                  : 'Add a birth year to automatically calculate turning ages every year and keep gift ideas right in the notes.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  openQuickAdd(
                    activeFilter === 'pet'
                      ? 'pet'
                      : activeFilter === 'extended'
                        ? 'extended'
                        : activeFilter === 'household'
                          ? 'household'
                          : activeFilter === 'other'
                            ? 'friend'
                            : 'household'
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 rounded-xl transition-colors"
              >
                <Plus className="w-4 h-4" />
                {activeFilter === 'pet'
                  ? 'Add pet birthday'
                  : activeFilter === 'extended'
                    ? 'Add relative’s birthday'
                    : 'Add birthday'}
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
            {filteredBirthdays.map(({ event, group: itemGroup, nextDate, daysAway, turningAge }) => {
              const weekday = new Date(`${nextDate}T12:00:00`).toLocaleDateString('en-GB', {
                weekday: 'short',
              });
              const doneChecklist = event.checklist.filter((c) => c.done).length;
              const isGotcha = /\bgotcha\b/i.test(event.title);
              const yearLabel =
                turningAge !== null
                  ? itemGroup === 'anniversary'
                    ? `${turningAge} years`
                    : isGotcha
                      ? `${turningAge} ${turningAge === 1 ? 'year' : 'years'} together`
                      : `Turning ${turningAge}`
                  : '';

              return (
                <button
                  key={event.id}
                  type="button"
                  onClick={() => onEditEvent(event)}
                  className="w-full px-4 py-2.5 sm:py-3 text-left flex items-start justify-between gap-3 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className={`mt-0.5 w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${getGroupIconBoxClass(itemGroup)}`}
                      aria-hidden="true"
                    >
                      {renderGroupIcon(itemGroup, 'w-4 h-4')}
                    </span>
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                        {event.title}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        {weekday}, {formatShortDate(nextDate)} {nextDate.slice(0, 4)}
                        {' · '}
                        {getGroupLabel(itemGroup)}
                        {yearLabel ? ` · ${yearLabel}` : ''}
                        {event.birthYear && itemGroup !== 'anniversary' && !isGotcha
                          ? ` (born ${event.birthYear})`
                          : ''}
                        {event.checklist.length > 0
                          ? ` · ${doneChecklist}/${event.checklist.length} prep done`
                          : ''}
                        {event.sourceTag === 'profile-birthday' ? ' · Synced profile' : ''}
                      </p>
                      {event.notes && (
                        <p className="text-xs text-stone-600 dark:text-stone-400 line-clamp-1">
                          {event.notes}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="text-right shrink-0 whitespace-nowrap tabular-nums">
                    <span
                      className={`text-sm font-semibold ${
                        daysAway <= 7
                          ? 'text-fuchsia-800 dark:text-fuchsia-300'
                          : 'text-stone-700 dark:text-stone-300'
                      }`}
                    >
                      {formatCountdown(daysAway)}
                    </span>
                    {daysAway > 0 && (
                      <span className="block text-[11px] text-stone-400 dark:text-stone-500">
                        {daysAway}d away
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
