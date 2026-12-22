import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFamily } from '../context/FamilyContext';
import { formatFirestoreUserError } from '../lib/firebase';
import {
  BIRTHDAY_GROUPS,
  CATEGORIES,
  MEMBER_COLORS,
  MEMBER_ROLES,
  OTHER_EVENT_OPTIONS,
  PRESET_COLOR_KEYS,
  RECURRENCE_OPTIONS,
  birthdayGroupToSourceTag,
  formatBirthdayAutoTitle,
  formatBirthdayTitleForSave,
  formatOtherSubtypeTag,
  formatSinglePersonEventTitle,
  getContrastTextColor,
  isBirthdayCategory,
  isPresetMemberColor,
  isSelectablePillRole,
  normalizeHexColor,
  resolveBirthdayGroup,
  resolveMemberColorHex,
  resolveOtherSubtype,
  type BirthdayGroup,
} from '../data/categories';
import { MemberAvatar, MemberAvatarSelector } from './MemberAvatar';
import {
  LIMITS,
  PATTERNS,
  type ChecklistItem,
  type EventCategory,
  type FamilyEvent,
  type MemberColor,
  type MemberColorPreset,
  type MemberRole,
  type RecurrenceConfig,
  type RecurrenceEndType,
  type RecurrenceRule,
  type RecurrenceUnit,
  type WeekdayCode,
} from '../types';
import {
  calculateHolidayFromTermDates,
  countWeekdaysISO,
  exportEventsToICS,
  extractSavedSchoolNames,
  formatDateRange,
  formatFullDate,
  getTodayISO,
  isSafeHttpUrl,
  makeSafeId,
  parseSchoolList,
  toggleSchoolInLocation,
} from '../utils/dateUtils';
import {
  WEEKDAY_ITEMS,
  formatRecurrenceSummary,
  isoToWeekdayCode,
  presetToBaseSpec,
  sortAndDedupeWeekdays,
  suggestDefaultEndDate,
} from '../utils/recurrenceUtils';

const COLOR_CYCLE: MemberColorPreset[] = PRESET_COLOR_KEYS;

const CATEGORY_CHIP_THEME: Record<
  EventCategory,
  { idle: string; active: string }
> = {
  school: {
    idle: 'bg-sky-50/90 text-sky-900 border-sky-200/80 hover:bg-sky-100/80 dark:bg-sky-950/40 dark:text-sky-200 dark:border-sky-800/60 dark:hover:bg-sky-950/65',
    active: 'bg-sky-100 text-sky-950 border-sky-500 ring-1 ring-sky-500/35 font-semibold dark:bg-sky-900/70 dark:text-sky-50 dark:border-sky-400',
  },
  health: {
    idle: 'bg-rose-50/90 text-rose-900 border-rose-200/80 hover:bg-rose-100/80 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800/60 dark:hover:bg-rose-950/65',
    active: 'bg-rose-100 text-rose-950 border-rose-500 ring-1 ring-rose-500/35 font-semibold dark:bg-rose-900/70 dark:text-rose-50 dark:border-rose-400',
  },
  sports: {
    idle: 'bg-emerald-50/90 text-emerald-900 border-emerald-200/80 hover:bg-emerald-100/80 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800/60 dark:hover:bg-emerald-950/65',
    active: 'bg-emerald-100 text-emerald-950 border-emerald-500 ring-1 ring-emerald-500/35 font-semibold dark:bg-emerald-900/70 dark:text-emerald-50 dark:border-emerald-400',
  },
  occasion: {
    idle: 'bg-fuchsia-50/90 text-fuchsia-900 border-fuchsia-200/80 hover:bg-fuchsia-100/80 dark:bg-fuchsia-950/40 dark:text-fuchsia-200 dark:border-fuchsia-800/60 dark:hover:bg-fuchsia-950/65',
    active: 'bg-fuchsia-100 text-fuchsia-950 border-fuchsia-500 ring-1 ring-fuchsia-500/35 font-semibold dark:bg-fuchsia-900/70 dark:text-fuchsia-50 dark:border-fuchsia-400',
  },
  birthday: {
    idle: 'bg-fuchsia-50/90 text-fuchsia-900 border-fuchsia-200/80 hover:bg-fuchsia-100/80 dark:bg-fuchsia-950/40 dark:text-fuchsia-200 dark:border-fuchsia-800/60 dark:hover:bg-fuchsia-950/65',
    active: 'bg-fuchsia-100 text-fuchsia-950 border-fuchsia-500 ring-1 ring-fuchsia-500/35 font-semibold dark:bg-fuchsia-900/70 dark:text-fuchsia-50 dark:border-fuchsia-400',
  },
  school_holiday: {
    idle: 'bg-amber-50/95 text-amber-900 border-amber-200/85 hover:bg-amber-100/85 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800/60 dark:hover:bg-amber-950/65',
    active: 'bg-amber-100 text-amber-950 border-amber-500 ring-1 ring-amber-500/35 font-semibold dark:bg-amber-900/70 dark:text-amber-50 dark:border-amber-400',
  },
  inset: {
    idle: 'bg-orange-50/95 text-orange-900 border-orange-200/85 hover:bg-orange-100/85 dark:bg-orange-950/40 dark:text-orange-200 dark:border-orange-800/60 dark:hover:bg-orange-950/65',
    active: 'bg-orange-100 text-orange-950 border-orange-500 ring-1 ring-orange-500/35 font-semibold dark:bg-orange-900/70 dark:text-orange-50 dark:border-orange-400',
  },
  bank_holiday: {
    idle: 'bg-teal-50/90 text-teal-900 border-teal-200/80 hover:bg-teal-100/80 dark:bg-teal-950/40 dark:text-teal-200 dark:border-teal-800/60 dark:hover:bg-teal-950/65',
    active: 'bg-teal-100 text-teal-950 border-teal-600 ring-1 ring-teal-500/35 font-semibold dark:bg-teal-900/70 dark:text-teal-50 dark:border-teal-400',
  },
  work: {
    idle: 'bg-indigo-50/90 text-indigo-900 border-indigo-200/80 hover:bg-indigo-100/80 dark:bg-indigo-950/40 dark:text-indigo-200 dark:border-indigo-800/60 dark:hover:bg-indigo-950/65',
    active: 'bg-indigo-100 text-indigo-950 border-indigo-500 ring-1 ring-indigo-500/35 font-semibold dark:bg-indigo-900/70 dark:text-indigo-50 dark:border-indigo-400',
  },
  other: {
    idle: 'bg-stone-100/90 text-stone-800 border-stone-200/90 hover:bg-stone-200/70 dark:bg-stone-800/60 dark:text-stone-200 dark:border-stone-700 dark:hover:bg-stone-800',
    active: 'bg-stone-200 text-stone-950 border-stone-500 ring-1 ring-stone-500/35 font-semibold dark:bg-stone-700 dark:text-stone-50 dark:border-stone-400',
  },
};

const UNIT_OPTIONS: Array<{ id: RecurrenceUnit; singular: string; plural: string }> = [
  { id: 'day', singular: 'day', plural: 'days' },
  { id: 'week', singular: 'week', plural: 'weeks' },
  { id: 'month', singular: 'month', plural: 'months' },
  { id: 'year', singular: 'year', plural: 'years' },
];

interface EventModalProps {
  open: boolean;
  editingEvent: FamilyEvent | null;
  defaultDate?: string;
  defaultCategory?: EventCategory;
  displayMode?: boolean;
  onClose: () => void;
  onViewLetterId?: (letterId: string) => void;
  onScanAndAttach?: (event: FamilyEvent | null) => void;
  onSyncToGoogle?: (event: FamilyEvent) => void;
}

export function EventModal({
  open,
  editingEvent,
  defaultDate,
  defaultCategory,
  displayMode = false,
  onClose,
  onViewLetterId,
  onScanAndAttach,
  onSyncToGoogle,
}: EventModalProps) {
  const { user, household, profiles, events, addProfile, addEvent, updateEvent, deleteEvent } = useFamily();
  const profilesRef = useRef(profiles);
  profilesRef.current = profiles;

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<EventCategory>('school');
  const [startDate, setStartDate] = useState(getTodayISO());
  const [endDate, setEndDate] = useState(getTodayISO());
  const [allDay, setAllDay] = useState(true);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [location, setLocation] = useState('');
  const [clinician, setClinician] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [recurrence, setRecurrence] = useState<RecurrenceRule>('none');
  const [recurrenceConfig, setRecurrenceConfig] = useState<RecurrenceConfig | null>(null);
  const [birthYear, setBirthYear] = useState('');
  const [birthdayPersonName, setBirthdayPersonName] = useState('');
  const [birthdayGroup, setBirthdayGroup] = useState<BirthdayGroup>('extended');
  const [childcareNeeded, setChildcareNeeded] = useState(false);
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [newCheckItem, setNewCheckItem] = useState('');
  const [notes, setNotes] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const lastAutoBirthdayTitleRef = useRef('');

  // Recurrence draft state for inline custom interval & repeat count inputs
  const [intervalDraft, setIntervalDraft] = useState('1');
  const [countDraft, setCountDraft] = useState('6');

  // Term-date helper (for School holiday)
  const [showTermCalc, setShowTermCalc] = useState(false);
  const [termEndsDate, setTermEndsDate] = useState('');
  const [backToSchoolDate, setBackToSchoolDate] = useState('');

  // Other category sub-options state
  const [otherSubType, setOtherSubType] = useState<string>('general');
  const [otherCustomLabel, setOtherCustomLabel] = useState<string>('');

  // Inline "+ Add member" quick form
  const [addingChildOpen, setAddingChildOpen] = useState(false);
  const [newChildName, setNewChildName] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<MemberRole>('child');
  const [newMemberColor, setNewMemberColor] = useState<MemberColor>('blue');
  const [newMemberHexDraft, setNewMemberHexDraft] = useState(MEMBER_COLORS.blue.hex.toUpperCase());
  const [savingChild, setSavingChild] = useState(false);

  const [showEndDate, setShowEndDate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');

  const savedSchools = useMemo(() => extractSavedSchoolNames(events), [events]);
  const isSchoolRelated =
    category === 'school' || category === 'school_holiday' || category === 'inset';
  const showSchoolSelector = category === 'school' || category === 'inset';

  const orderedProfiles = useMemo(() => {
    const selectable = profiles.filter((p) => isSelectablePillRole(p.role));
    if (!isSchoolRelated) return selectable;
    return [...selectable].sort((a, b) => {
      if (a.role === 'child' && b.role !== 'child') return -1;
      if (a.role !== 'child' && b.role === 'child') return 1;
      return a.name.localeCompare(b.name);
    });
  }, [profiles, isSchoolRelated]);

  const selectableMemberRoles = useMemo(
    () => MEMBER_ROLES.filter((r) => isSelectablePillRole(r.id)),
    []
  );

  const calculatedBreak = useMemo(
    () => calculateHolidayFromTermDates(termEndsDate, backToSchoolDate, title),
    [termEndsDate, backToSchoolDate, title]
  );

  const baseFromRule = presetToBaseSpec(recurrence);
  const currentInterval = recurrenceConfig?.interval ?? baseFromRule.interval;
  const currentUnit: RecurrenceUnit =
    recurrence === 'custom' ? (recurrenceConfig?.unit ?? 'week') : baseFromRule.unit;
  const currentWeekdays: WeekdayCode[] =
    recurrence === 'custom' && currentUnit === 'week' ? (recurrenceConfig?.weekdays ?? []) : [];
  const currentEndType: RecurrenceEndType = recurrenceConfig?.endType ?? 'never';
  const currentEndDate = recurrenceConfig?.endDate ?? '';
  const currentEndCount =
    recurrenceConfig?.endCount && recurrenceConfig.endCount >= 1 ? recurrenceConfig.endCount : 6;
  const recurrenceSummary = formatRecurrenceSummary(recurrence, recurrenceConfig);

  useEffect(() => {
    setIntervalDraft(String(currentInterval));
  }, [currentInterval]);

  useEffect(() => {
    setCountDraft(String(currentEndCount));
  }, [currentEndCount]);

  useEffect(() => {
    if (!open) return;
    setError('');
    setConfirmDelete(false);
    setNewCheckItem('');
    setShowTermCalc(false);
    setTermEndsDate('');
    setBackToSchoolDate('');
    setAddingChildOpen(false);
    setNewChildName('');

    if (editingEvent) {
      setTitle(editingEvent.title);
      setCategory(editingEvent.category);
      setStartDate(editingEvent.startDate);
      const endsOn = editingEvent.endDate || editingEvent.startDate;
      setEndDate(endsOn);
      setShowEndDate(Boolean(endsOn && endsOn > editingEvent.startDate));
      setAllDay(editingEvent.allDay);
      setStartTime(editingEvent.startTime || '09:00');
      setEndTime(editingEvent.endTime || '10:00');
      setMemberIds(editingEvent.memberIds || []);
      setLocation(editingEvent.location || '');
      setClinician(editingEvent.clinician || '');
      setReferenceNumber(editingEvent.referenceNumber || '');
      setRecurrence(editingEvent.recurrence || 'none');
      setRecurrenceConfig(editingEvent.recurrenceConfig ?? null);
      setBirthYear(editingEvent.birthYear ? String(editingEvent.birthYear) : '');
      const inferredBirthdayName =
        isBirthdayCategory(editingEvent.category) && editingEvent.sourceTag !== 'profile-birthday'
          ? editingEvent.title
              .replace(/(?:['’]s?|’s)\s+(?:birthday|anniversary)\s*$/i, '')
              .trim()
          : '';
      setBirthdayPersonName(inferredBirthdayName);
      lastAutoBirthdayTitleRef.current = '';
      setBirthdayGroup(
        isBirthdayCategory(editingEvent.category)
          ? resolveBirthdayGroup(editingEvent, profilesRef.current)
          : 'extended'
      );
      setChildcareNeeded(Boolean(editingEvent.childcareNeeded));
      setChecklist(editingEvent.checklist || []);
      setNotes(editingEvent.notes || '');
      setIsPrivate(Boolean(editingEvent.isPrivate));
      if (editingEvent.category === 'other') {
        const { id, customLabel } = resolveOtherSubtype(editingEvent.sourceTag);
        setOtherSubType(id);
        setOtherCustomLabel(customLabel);
      } else {
        setOtherSubType('general');
        setOtherCustomLabel('');
      }
      setNewMemberRole(
        editingEvent.category === 'school' ||
          editingEvent.category === 'school_holiday' ||
          editingEvent.category === 'inset'
          ? 'child'
          : 'other'
      );
    } else {
      const cat = defaultCategory || 'school';
      const baseDate = defaultDate || getTodayISO();
      setTitle('');
      setCategory(cat);
      setOtherSubType('general');
      setOtherCustomLabel('');
      setStartDate(baseDate);
      setEndDate(baseDate);
      setShowEndDate(false);
      const startsAllDay =
        isBirthdayCategory(cat) || cat === 'school_holiday' || cat === 'inset' || cat === 'bank_holiday';
      setAllDay(startsAllDay);
      setStartTime('09:00');
      setEndTime('10:00');
      setMemberIds([]);
      setLocation('');
      setClinician('');
      setReferenceNumber('');
      setRecurrence(isBirthdayCategory(cat) ? 'yearly' : 'none');
      setRecurrenceConfig(null);
      setBirthYear('');
      setBirthdayPersonName('');
      lastAutoBirthdayTitleRef.current = '';
      setBirthdayGroup('extended');
      setChildcareNeeded(cat === 'inset');
      setChecklist([]);
      setNotes('');
      setIsPrivate(false);
      setNewMemberRole(
        cat === 'school' || cat === 'school_holiday' || cat === 'inset' ? 'child' : 'other'
      );
    }
  }, [open, editingEvent, defaultDate, defaultCategory]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const makeRecurrenceConfig = (
    overrides: Partial<RecurrenceConfig>,
    targetRule = recurrence
  ): RecurrenceConfig => {
    const base = presetToBaseSpec(targetRule);
    const nextUnit = overrides.unit ?? (targetRule === 'custom' ? currentUnit : base.unit);
    const nextInterval =
      overrides.interval ?? (targetRule === 'custom' ? currentInterval : base.interval);
    const nextWeekdays =
      nextUnit === 'week' && targetRule === 'custom'
        ? sortAndDedupeWeekdays(overrides.weekdays ?? currentWeekdays)
        : [];
    const nextEndType = overrides.endType ?? currentEndType;
    const nextEndDate =
      nextEndType === 'date'
        ? (overrides.endDate ?? (currentEndDate || suggestDefaultEndDate(startDate, nextUnit)))
        : '';
    const nextEndCount =
      nextEndType === 'count'
        ? Math.min(
            LIMITS.RECURRENCE_COUNT_MAX,
            Math.max(LIMITS.RECURRENCE_COUNT_MIN, Math.trunc(overrides.endCount ?? currentEndCount))
          )
        : 0;

    return {
      interval: Math.min(
        LIMITS.RECURRENCE_INTERVAL_MAX,
        Math.max(LIMITS.RECURRENCE_INTERVAL_MIN, Math.trunc(nextInterval))
      ),
      unit: nextUnit,
      weekdays: nextWeekdays,
      endType: nextEndType,
      endDate: nextEndDate,
      endCount: nextEndCount,
    };
  };

  const handleRecurrenceRuleChange = (nextRule: RecurrenceRule) => {
    if (nextRule === 'none') {
      setRecurrence('none');
      setRecurrenceConfig(null);
      return;
    }

    if (nextRule === 'custom') {
      const prevBase =
        recurrence !== 'none' && recurrence !== 'custom' ? presetToBaseSpec(recurrence) : null;
      const seedUnit: RecurrenceUnit = prevBase?.unit ?? recurrenceConfig?.unit ?? 'week';
      const seedInterval = prevBase?.interval ?? recurrenceConfig?.interval ?? 1;
      const seedWeekdays: WeekdayCode[] =
        seedUnit === 'week'
          ? recurrenceConfig?.weekdays && recurrenceConfig.weekdays.length > 0
            ? recurrenceConfig.weekdays
            : startDate && PATTERNS.DATE.test(startDate)
              ? [isoToWeekdayCode(startDate)]
              : []
          : [];
      setRecurrence('custom');
      setRecurrenceConfig(
        makeRecurrenceConfig(
          {
            interval: seedInterval,
            unit: seedUnit,
            weekdays: seedWeekdays,
          },
          'custom'
        )
      );
      return;
    }

    if (currentEndType === 'never') {
      setRecurrence(nextRule);
      setRecurrenceConfig(null);
    } else {
      const base = presetToBaseSpec(nextRule);
      setRecurrence(nextRule);
      setRecurrenceConfig(
        makeRecurrenceConfig(
          {
            interval: base.interval,
            unit: base.unit,
            weekdays: [],
          },
          nextRule
        )
      );
    }
  };

  const handleIntervalChange = (raw: string) => {
    setIntervalDraft(raw);
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isNaN(parsed) && parsed >= LIMITS.RECURRENCE_INTERVAL_MIN) {
      setRecurrence('custom');
      setRecurrenceConfig(makeRecurrenceConfig({ interval: parsed }, 'custom'));
    }
  };

  const handleIntervalBlur = () => {
    const parsed = Number.parseInt(intervalDraft, 10);
    const clamped = Number.isNaN(parsed)
      ? currentInterval
      : Math.min(LIMITS.RECURRENCE_INTERVAL_MAX, Math.max(LIMITS.RECURRENCE_INTERVAL_MIN, parsed));
    setIntervalDraft(String(clamped));
    if (clamped !== currentInterval) {
      setRecurrence('custom');
      setRecurrenceConfig(makeRecurrenceConfig({ interval: clamped }, 'custom'));
    }
  };

  const handleCountChange = (raw: string) => {
    setCountDraft(raw);
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isNaN(parsed) && parsed >= LIMITS.RECURRENCE_COUNT_MIN) {
      setRecurrenceConfig(makeRecurrenceConfig({ endCount: parsed }, recurrence));
    }
  };

  const handleCountBlur = () => {
    const parsed = Number.parseInt(countDraft, 10);
    const clamped = Number.isNaN(parsed)
      ? currentEndCount
      : Math.min(LIMITS.RECURRENCE_COUNT_MAX, Math.max(LIMITS.RECURRENCE_COUNT_MIN, parsed));
    setCountDraft(String(clamped));
    if (clamped !== currentEndCount) {
      setRecurrenceConfig(makeRecurrenceConfig({ endCount: clamped }, recurrence));
    }
  };

  const handleUnitChange = (nextUnit: RecurrenceUnit) => {
    const nextWeekdays: WeekdayCode[] =
      nextUnit === 'week'
        ? currentWeekdays.length > 0
          ? currentWeekdays
          : startDate && PATTERNS.DATE.test(startDate)
            ? [isoToWeekdayCode(startDate)]
            : []
        : [];
    setRecurrence('custom');
    setRecurrenceConfig(makeRecurrenceConfig({ unit: nextUnit, weekdays: nextWeekdays }, 'custom'));
  };

  const toggleWeekday = (code: WeekdayCode) => {
    const exists = currentWeekdays.includes(code);
    const next = exists
      ? currentWeekdays.filter((c) => c !== code)
      : [...currentWeekdays, code];
    setRecurrence('custom');
    setRecurrenceConfig(makeRecurrenceConfig({ weekdays: next }, 'custom'));
  };

  const handleRecurrenceEndTypeChange = (nextEndType: RecurrenceEndType) => {
    if (recurrence !== 'custom' && nextEndType === 'never') {
      setRecurrenceConfig(null);
      return;
    }
    setRecurrenceConfig(
      makeRecurrenceConfig(
        {
          endType: nextEndType,
          endDate:
            nextEndType === 'date'
              ? currentEndDate || suggestDefaultEndDate(startDate, currentUnit)
              : '',
          endCount: nextEndType === 'count' ? currentEndCount : 0,
        },
        recurrence
      )
    );
  };

  const syncAutoBirthdayTitle = (nextName: string, nextGroup: BirthdayGroup) => {
    const clean = nextName.trim();
    const currentTitle = title.trim();
    const canAutoUpdate =
      currentTitle === '' || currentTitle === lastAutoBirthdayTitleRef.current;
    if (!canAutoUpdate) return;
    if (!clean) {
      if (currentTitle === lastAutoBirthdayTitleRef.current) {
        setTitle('');
      }
      lastAutoBirthdayTitleRef.current = '';
      return;
    }
    const autoTitle = formatBirthdayAutoTitle(clean, nextGroup, LIMITS.EVENT_TITLE_MAX);
    setTitle(autoTitle);
    lastAutoBirthdayTitleRef.current = autoTitle;
  };

  const handleBirthdayPersonNameChange = (nextName: string) => {
    setBirthdayPersonName(nextName);
    syncAutoBirthdayTitle(nextName, birthdayGroup);
  };

  const handleBirthdayGroupChange = (nextGroup: BirthdayGroup) => {
    setBirthdayGroup(nextGroup);
    if (birthdayPersonName.trim()) {
      syncAutoBirthdayTitle(birthdayPersonName, nextGroup);
    } else if (memberIds.length === 1) {
      const prof = profiles.find((p) => p.id === memberIds[0]);
      if (prof) syncAutoBirthdayTitle(prof.name, nextGroup);
    }
  };

  const handleCategoryChange = (next: EventCategory) => {
    setCategory(next);
    if (!editingEvent) {
      if (isBirthdayCategory(next)) {
        setAllDay(true);
        setRecurrence('yearly');
        setRecurrenceConfig(null);
      } else if (next === 'school_holiday' || next === 'inset' || next === 'bank_holiday') {
        setAllDay(true);
        setRecurrence('none');
        setRecurrenceConfig(null);
        if (next === 'inset') setChildcareNeeded(true);
      } else if (next === 'health' || next === 'sports' || next === 'work') {
        setAllDay(false);
      }
    }
  };

  const toggleMember = (id: string) => {
    const nextIds = memberIds.includes(id)
      ? memberIds.filter((x) => x !== id)
      : memberIds.length < LIMITS.MEMBER_IDS_MAX
        ? [...memberIds, id]
        : memberIds;
    setMemberIds(nextIds);
    if (isBirthdayCategory(category) && !editingEvent && !birthdayPersonName.trim() && nextIds.length === 1) {
      const prof = profiles.find((p) => p.id === nextIds[0]);
      if (prof) {
        syncAutoBirthdayTitle(prof.name, birthdayGroup);
      }
    }
  };

  const handleAddCheckItem = () => {
    const clean = newCheckItem.trim().slice(0, LIMITS.CHECKLIST_TEXT_MAX);
    if (!clean || checklist.length >= LIMITS.CHECKLIST_MAX) return;
    setChecklist((prev) => [...prev, { id: makeSafeId('chk'), text: clean, done: false }]);
    setNewCheckItem('');
  };

  const handleQuickAddMember = async () => {
    const clean = newChildName.trim().slice(0, LIMITS.PROFILE_NAME_MAX);
    if (!clean) return;
    setSavingChild(true);
    setError('');
    try {
      const resolvedColor: MemberColor = isPresetMemberColor(newMemberColor)
        ? newMemberColor
        : resolveMemberColorHex(newMemberColor);
      const pid = await addProfile({
        name: clean,
        role: isSchoolRelated ? 'child' : newMemberRole,
        color: resolvedColor,
        birthYear: null,
      });
      if (pid) {
        setMemberIds((prev) =>
          prev.includes(pid) || prev.length >= LIMITS.MEMBER_IDS_MAX ? prev : [...prev, pid]
        );
      }
      setNewChildName('');
      setAddingChildOpen(false);
    } catch (err) {
      setError(formatFirestoreUserError(err, 'Could not add member.'));
    } finally {
      setSavingChild(false);
    }
  };

  const handleApplyCalculatedBreak = () => {
    if (!calculatedBreak) return;
    setStartDate(calculatedBreak.startDate);
    setEndDate(calculatedBreak.endDate);
    setShowEndDate(calculatedBreak.endDate > calculatedBreak.startDate);
    setAllDay(true);
    if (!title.trim()) {
      setTitle(calculatedBreak.title);
    }
    if (!notes.trim()) {
      setNotes(`${calculatedBreak.termNote} · ${calculatedBreak.weekdayCount} weekdays off (Mon–Fri)`);
    }
    setShowTermCalc(false);
  };

  const buildPayload = () => {
    const parsedYear = birthYear.trim() ? Number.parseInt(birthYear.trim(), 10) : null;
    const validYear =
      parsedYear !== null &&
      !Number.isNaN(parsedYear) &&
      parsedYear >= LIMITS.BIRTH_YEAR_MIN &&
      parsedYear <= LIMITS.BIRTH_YEAR_MAX
        ? parsedYear
        : null;

    const finalChecklist = newCheckItem.trim()
      ? [
          ...checklist,
          {
            id: makeSafeId('chk'),
            text: newCheckItem.trim().slice(0, LIMITS.CHECKLIST_TEXT_MAX),
            done: false,
          },
        ].slice(0, LIMITS.CHECKLIST_MAX)
      : checklist;

    const isSyncedProfileBirthday = editingEvent?.sourceTag === 'profile-birthday';
    const nextSourceTag =
      isBirthdayCategory(category)
        ? isSyncedProfileBirthday
          ? 'profile-birthday'
          : birthdayGroupToSourceTag(birthdayGroup)
        : category === 'other'
          ? formatOtherSubtypeTag(otherSubType, otherCustomLabel)
          : editingEvent?.sourceTag;

    const linkedNames = memberIds
      .map((id) => profiles.find((p) => p.id === id)?.name)
      .filter((n): n is string => Boolean(n));
    const resolvedTitle =
      isBirthdayCategory(category) && !title.trim() && birthdayPersonName.trim()
        ? formatBirthdayAutoTitle(birthdayPersonName, birthdayGroup, LIMITS.EVENT_TITLE_MAX)
        : title.trim();
    const finalTitle =
      isBirthdayCategory(category)
        ? formatBirthdayTitleForSave(resolvedTitle, linkedNames, LIMITS.EVENT_TITLE_MAX)
        : memberIds.length === 1
          ? formatSinglePersonEventTitle(resolvedTitle, linkedNames[0], LIMITS.EVENT_TITLE_MAX)
          : resolvedTitle;

    return {
      title: finalTitle,
      category,
      startDate,
      endDate: endDate >= startDate ? endDate : startDate,
      allDay,
      startTime: allDay ? '' : startTime,
      endTime: allDay ? '' : endTime,
      memberIds,
      location: location.trim(),
      clinician: clinician.trim(),
      referenceNumber: referenceNumber.trim(),
      recurrence: isBirthdayCategory(category) ? ('yearly' as RecurrenceRule) : recurrence,
      recurrenceConfig: isBirthdayCategory(category) ? null : recurrenceConfig,
      birthYear: isBirthdayCategory(category) ? validYear : null,
      sourceTag: nextSourceTag,
      childcareNeeded:
        category === 'inset' || category === 'school_holiday' || category === 'bank_holiday'
          ? childcareNeeded
          : false,
      checklist: finalChecklist,
      isPrivate,
      notes: notes.trim(),
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const effectiveTitle =
      isBirthdayCategory(category) && !title.trim() && birthdayPersonName.trim()
        ? formatBirthdayAutoTitle(birthdayPersonName, birthdayGroup, LIMITS.EVENT_TITLE_MAX)
        : title.trim();
    if (!effectiveTitle) {
      setError(isBirthdayCategory(category) ? 'Please enter a name or title.' : 'Please enter a title.');
      return;
    }
    if (!startDate) {
      setError('Please pick a start date.');
      return;
    }
    if (endDate && endDate < startDate) {
      setError('End date cannot be earlier than start date.');
      return;
    }
    if (birthYear.trim()) {
      const y = Number.parseInt(birthYear.trim(), 10);
      if (Number.isNaN(y) || y < LIMITS.BIRTH_YEAR_MIN || y > LIMITS.BIRTH_YEAR_MAX) {
        setError(`Birth year must be between ${LIMITS.BIRTH_YEAR_MIN} and ${LIMITS.BIRTH_YEAR_MAX}.`);
        return;
      }
    }
    if (
      !isBirthdayCategory(category) &&
      recurrence !== 'none' &&
      recurrenceConfig?.endType === 'date'
    ) {
      if (!recurrenceConfig.endDate) {
        setError('Please pick a repeat end date.');
        return;
      }
      if (recurrenceConfig.endDate < startDate) {
        setError('Repeat end date cannot be earlier than start date.');
        return;
      }
    }

    setSaving(true);
    try {
      const payload = buildPayload();
      if (editingEvent) {
        await updateEvent(editingEvent.id, payload);
      } else {
        await addEvent(payload);
      }
      onClose();
    } catch (err) {
      setError(formatFirestoreUserError(err, 'Could not save event.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async () => {
    if (!editingEvent) return;
    setSaving(true);
    setError('');
    try {
      const payload = buildPayload();
      await addEvent({
        ...payload,
        title: `${payload.title} (copy)`.slice(0, LIMITS.EVENT_TITLE_MAX),
      });
      onClose();
    } catch (err) {
      setError(formatFirestoreUserError(err, 'Could not duplicate event.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingEvent) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    try {
      await deleteEvent(editingEvent.id);
      onClose();
    } catch (err) {
      setError(formatFirestoreUserError(err, 'Could not delete event.'));
      setSaving(false);
    }
  };

  const showHolidayOptions =
    category === 'inset' || category === 'school_holiday' || category === 'bank_holiday';
  const isEndDateVisible = allDay || showEndDate;
  const formattedStartDate = PATTERNS.DATE.test(startDate) ? formatFullDate(startDate) : 'Select date';
  const formattedEndDate = PATTERNS.DATE.test(endDate) ? formatFullDate(endDate) : formattedStartDate;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center pt-[var(--safe-top)] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-drawer-title"
    >
      <div
        className="fixed inset-0 bg-stone-950/45 backdrop-blur-[2px] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-lg max-h-[calc(94dvh-var(--safe-top))] sm:max-h-[calc(88dvh-var(--safe-top)-var(--safe-bottom))] bg-[#FDFBF5] dark:bg-[#152036] border-t sm:border border-[#E6DFCC] dark:border-[#283A5C] rounded-t-3xl sm:rounded-3xl flex flex-col shadow-2xl overflow-hidden">
        {/* Mobile bottom-sheet drag handle */}
        <div className="flex justify-center pt-2.5 pb-1 shrink-0 sm:hidden" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-stone-300 dark:bg-[#33486E]" />
        </div>

        {/* Sheet header: title + single top-right X close button */}
        <div className="px-5 pt-2 sm:pt-4 pb-3 flex items-center justify-between gap-3 shrink-0">
          <h2
            id="event-drawer-title"
            className="font-display text-lg font-bold tracking-tight text-stone-900 dark:text-stone-100"
          >
            {editingEvent ? 'Edit event' : 'Add event'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full bg-[#EFEAE0] dark:bg-[#223250] text-stone-600 dark:text-stone-300 hover:bg-[#E4DDD0] dark:hover:bg-[#2C3F63] hover:text-stone-900 dark:hover:text-white flex items-center justify-center transition-colors shrink-0"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>

        {/* Scrollable form body */}
        <form id="event-drawer-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 pb-4 space-y-4">
          {error && (
            <div className="text-xs font-medium text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5">
              {error}
            </div>
          )}

          {/* Attached hospital letter quick bar */}
          {editingEvent?.letterId && onViewLetterId && (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-brand-50/70 dark:bg-brand-950/35 border border-brand-200 dark:border-brand-800 rounded-xl">
              <div className="flex items-center gap-2 min-w-0">
                <svg className="w-4 h-4 text-brand-800 dark:text-brand-300 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
                  <polyline points="14 2 14 8 20 8" />
                  <line x1="16" x2="8" y1="13" y2="13" />
                  <line x1="16" x2="8" y1="17" y2="17" />
                </svg>
                <span className="text-xs font-medium text-brand-950 dark:text-brand-100 truncate">
                  Scanned appointment letter attached
                </span>
              </div>
              <button
                type="button"
                onClick={() => onViewLetterId(editingEvent.letterId)}
                className="text-xs font-semibold text-brand-800 dark:text-brand-300 hover:underline whitespace-nowrap shrink-0"
              >
                View letter
              </button>
            </div>
          )}

          {!editingEvent?.letterId && onScanAndAttach && (category === 'health' || Boolean(editingEvent)) && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onScanAndAttach(editingEvent);
              }}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-brand-900 dark:text-brand-100 bg-[#F4EFE0] dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#ECE6D6] dark:hover:bg-[#223250] rounded-xl transition-colors"
            >
              <svg className="w-4 h-4 text-brand-700 dark:text-brand-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                <circle cx="12" cy="13" r="3" />
              </svg>
              <span>{editingEvent ? 'Scan & attach appointment letter' : 'Have a paper letter? Scan it to auto-fill'}</span>
            </button>
          )}

          {/* Birthday dedicated Name box */}
          {isBirthdayCategory(category) && (
            <div className="bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
              <label htmlFor="evt-bname" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400">
                {birthdayGroup === 'anniversary' ? 'Couple / milestone name' : 'Person or pet name'}
              </label>
              <input
                id="evt-bname"
                type="text"
                autoFocus={!editingEvent}
                maxLength={LIMITS.PROFILE_NAME_MAX + 20}
                value={birthdayPersonName}
                onChange={(e) => handleBirthdayPersonNameChange(e.target.value)}
                placeholder={
                  birthdayGroup === 'anniversary'
                    ? 'Couple or milestone name'
                    : birthdayGroup === 'pet'
                      ? 'Pet name'
                      : 'Person name'
                }
                className="w-full pt-0.5 text-sm font-medium bg-transparent text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none"
              />
            </div>
          )}

          {/* Title box */}
          <div className="space-y-1">
            <div className="bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
              <label htmlFor="evt-title" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400">
                Title
              </label>
              <input
                id="evt-title"
                type="text"
                required={!(isBirthdayCategory(category) && birthdayPersonName.trim().length > 0)}
                autoFocus={!isBirthdayCategory(category)}
                maxLength={LIMITS.EVENT_TITLE_MAX}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  category === 'health'
                    ? 'Appointment or clinic title'
                    : category === 'sports'
                      ? 'Activity or match title'
                      : isBirthdayCategory(category)
                        ? 'Occasion, birthday or milestone title'
                        : category === 'inset'
                          ? 'Inset day title'
                          : category === 'other'
                            ? (OTHER_EVENT_OPTIONS.find((o) => o.id === otherSubType)?.placeholder || 'Event title')
                            : 'Event title'
                }
                className="w-full pt-0.5 text-base font-medium bg-transparent text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none"
              />
            </div>
            {isBirthdayCategory(category) ? (
              <p className="text-[11px] text-stone-500 dark:text-stone-400 px-1">
                Auto-fills from the name above — no profile selection needed.
              </p>
            ) : memberIds.length === 1 && title.trim() ? (() => {
              const singlePerson = profiles.find((p) => p.id === memberIds[0]);
              if (!singlePerson) return null;
              const preview = formatSinglePersonEventTitle(title, singlePerson.name, LIMITS.EVENT_TITLE_MAX);
              if (preview === title.trim()) return null;
              return (
                <p className="text-[11px] text-brand-700 dark:text-gold-400 px-1">
                  Will save as: <span className="font-semibold">{preview}</span>
                </p>
              );
            })() : null}
          </div>

          {/* Compact wrap-around category chips */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
              Category
            </span>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((cat) => {
                const active = category === cat.id;
                const theme = CATEGORY_CHIP_THEME[cat.id];
                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleCategoryChange(cat.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-full border transition-all whitespace-nowrap ${
                      active ? theme.active : `${theme.idle} font-medium`
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full shrink-0 ${cat.dotClass}`} />
                    <span>{cat.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {/* Other category sub-options */}
            {category === 'other' && (
              <div className="mt-2 p-2.5 bg-[#F7F3E7] dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#283A5C] rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-stone-700 dark:text-stone-300">
                    Option / Type
                  </span>
                  <span className="text-[11px] text-stone-500 dark:text-stone-400">
                    Select tag or custom
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {OTHER_EVENT_OPTIONS.map((opt) => {
                    const active = otherSubType === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setOtherSubType(opt.id)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-full border transition-colors ${
                          active
                            ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-950 border-stone-900 dark:border-stone-100'
                            : 'bg-white dark:bg-[#152036] text-stone-700 dark:text-stone-300 border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#1E2C44]'
                        }`}
                      >
                        {opt.shortLabel}
                      </button>
                    );
                  })}
                </div>
                {otherSubType === 'custom' && (
                  <input
                    type="text"
                    value={otherCustomLabel}
                    onChange={(e) => setOtherCustomLabel(e.target.value.slice(0, 40))}
                    placeholder="Custom category label"
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#0E1726] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none"
                  />
                )}
              </div>
            )}
          </div>

          {/* Streamlined Date, All-day, Times & Repeat */}
          <div className="space-y-2.5">
            {category === 'school_holiday' && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowTermCalc((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-800 dark:text-gold-400 hover:underline"
                >
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect width="16" height="20" x="4" y="2" rx="2" />
                    <line x1="8" x2="16" y1="6" y2="6" />
                    <line x1="16" x2="16" y1="14" y2="18" />
                    <path d="M16 10h.01" />
                    <path d="M12 10h.01" />
                    <path d="M8 10h.01" />
                    <path d="M12 14h.01" />
                    <path d="M8 14h.01" />
                    <path d="M12 18h.01" />
                    <path d="M8 18h.01" />
                  </svg>
                  <span>{showTermCalc ? 'Hide term-date calculator' : 'Work out from term end & back-to-school dates'}</span>
                </button>
                {showTermCalc && (
                  <div className="p-3 bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#283A5C] rounded-xl space-y-2.5">
                    <p className="text-[11px] text-stone-500 dark:text-stone-400">
                      Calculates weekdays only (Mon–Fri) between the last day of term and the first day back.
                    </p>
                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="text-[11px] font-medium text-stone-700 dark:text-stone-300 space-y-1">
                        <span>Last day of term</span>
                        <input
                          type="date"
                          value={termEndsDate}
                          onChange={(e) => setTermEndsDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs tabular-nums bg-[#FDFBF5] dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                        />
                      </label>
                      <label className="text-[11px] font-medium text-stone-700 dark:text-stone-300 space-y-1">
                        <span>First day back</span>
                        <input
                          type="date"
                          min={termEndsDate || undefined}
                          value={backToSchoolDate}
                          onChange={(e) => setBackToSchoolDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs tabular-nums bg-[#FDFBF5] dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                        />
                      </label>
                    </div>
                    {calculatedBreak ? (
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-xs text-stone-800 dark:text-stone-200 tabular-nums">
                          <strong>{formatDateRange(calculatedBreak.startDate, calculatedBreak.endDate)}</strong>{' '}
                          ({calculatedBreak.weekdayCount} weekdays)
                        </span>
                        <button
                          type="button"
                          onClick={handleApplyCalculatedBreak}
                          className="px-2.5 py-1 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 rounded-lg whitespace-nowrap"
                        >
                          Use these dates
                        </button>
                      </div>
                    ) : termEndsDate && backToSchoolDate ? (
                      <p className="text-[11px] text-rose-700 dark:text-rose-300">
                        Choose a return date with at least one weekday off after term ends.
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            )}

            {/* Single-row Date + inline All-day toggle */}
            <div className="bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 flex items-center justify-between gap-3 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
              <div className="relative flex items-center gap-2.5 min-w-0 flex-1">
                <svg className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect width="18" height="18" x="3" y="4" rx="2" ry="2" />
                  <line x1="16" x2="16" y1="2" y2="6" />
                  <line x1="8" x2="8" y1="2" y2="6" />
                  <line x1="3" x2="21" y1="10" y2="10" />
                </svg>
                <div className="min-w-0 flex-1">
                  <label htmlFor="evt-start" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400 leading-tight">
                    Date:
                  </label>
                  <div className="text-sm font-medium text-stone-900 dark:text-stone-100 tabular-nums truncate">
                    {formattedStartDate}
                  </div>
                </div>
                <input
                  id="evt-start"
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => {
                    const next = e.target.value;
                    setStartDate(next);
                    if (!showEndDate || !endDate || endDate < next) setEndDate(next);
                  }}
                  onClick={(e) => {
                    try {
                      (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
                    } catch {
                      // Browser handles native input focus/picker automatically
                    }
                  }}
                  aria-label="Start date"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-calendar-picker-indicator]:cursor-pointer"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs font-medium text-stone-600 dark:text-stone-300 select-none">
                  All-day
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={allDay}
                  aria-label="All-day event"
                  onClick={() => setAllDay((prev) => !prev)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    allDay
                      ? 'bg-[#1D2939] dark:bg-gold-500'
                      : 'bg-stone-300 dark:bg-[#283A5C]'
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform ${
                      allDay ? 'translate-x-5.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Subtle + End date toggle when collapsed, or End date box when All-day / expanded */}
            {!isEndDateVisible ? (
              <div className="flex items-center justify-between px-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowEndDate(true);
                    if (!endDate || endDate < startDate) setEndDate(startDate);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-stone-500 dark:text-stone-400 hover:text-brand-800 dark:hover:text-gold-400 transition-colors"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 12h14" />
                    <path d="M12 5v14" />
                  </svg>
                  <span>End date</span>
                </button>
                {isBirthdayCategory(category) && (
                  <span className="text-[11px] text-stone-500 dark:text-stone-400">Repeats yearly</span>
                )}
              </div>
            ) : (
              <div className="bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 flex items-center justify-between gap-2 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
                <div className="relative flex items-center gap-2.5 min-w-0 flex-1">
                  <svg className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect width="18" height="18" x="3" y="4" rx="2" ry="2" />
                    <line x1="16" x2="16" y1="2" y2="6" />
                    <line x1="8" x2="8" y1="2" y2="6" />
                    <line x1="3" x2="21" y1="10" y2="10" />
                  </svg>
                  <div className="min-w-0 flex-1">
                    <label htmlFor="evt-end" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400 leading-tight">
                      End date:
                    </label>
                    <div className="text-sm font-medium text-stone-900 dark:text-stone-100 tabular-nums truncate">
                      {formattedEndDate}
                    </div>
                  </div>
                  <input
                    id="evt-end"
                    type="date"
                    required
                    min={startDate}
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    onClick={(e) => {
                      try {
                        (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
                      } catch {
                        // Browser handles native input focus/picker automatically
                      }
                    }}
                    aria-label="End date"
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-calendar-picker-indicator]:cursor-pointer"
                  />
                </div>
                {!allDay && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowEndDate(false);
                      setEndDate(startDate);
                    }}
                    aria-label="Remove end date"
                    className="p-1 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 shrink-0"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M18 6 6 18" />
                      <path d="m6 6 12 12" />
                    </svg>
                  </button>
                )}
              </div>
            )}

            {category === 'school_holiday' && startDate && endDate >= startDate && (
              <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums px-1">
                {countWeekdaysISO(startDate, endDate)}{' '}
                {countWeekdaysISO(startDate, endDate) === 1 ? 'weekday' : 'weekdays'} off (Mon–Fri shown on calendar)
              </p>
            )}

            {/* Side-by-side Start time & End time (hidden when All-day is on) */}
            {!allDay && (
              <div className="grid grid-cols-2 gap-2.5">
                <div className="relative bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 flex items-center justify-between gap-2 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="evt-stime" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400 leading-tight">
                      Start time:
                    </label>
                    <input
                      id="evt-stime"
                      type="time"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="w-full pt-0.5 text-sm font-medium tabular-nums bg-transparent text-stone-900 dark:text-stone-100 focus:outline-none [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:cursor-pointer"
                    />
                  </div>
                  <svg className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="10" />
                    <polyline points="12 6 12 12 16 14" />
                  </svg>
                </div>

                <div className="relative bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 flex items-center justify-between gap-2 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="evt-etime" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400 leading-tight">
                      End time:
                    </label>
                    <input
                      id="evt-etime"
                      type="time"
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className="w-full pt-0.5 text-sm font-medium tabular-nums bg-transparent text-stone-900 dark:text-stone-100 focus:outline-none [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:cursor-pointer"
                    />
                  </div>
                  <svg className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="10" />
                    <polyline points="12 6 12 12 16 14" />
                  </svg>
                </div>
              </div>
            )}

            {/* Full-width Repeat row matching the input boxes above */}
            {!isBirthdayCategory(category) && (
              <div className="space-y-2">
                <div className="relative bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 flex items-center justify-between gap-2 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="evt-rec-rule" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400 leading-tight">
                      Repeat:
                    </label>
                    <select
                      id="evt-rec-rule"
                      aria-label="Repeat frequency"
                      value={recurrence}
                      onChange={(e) => handleRecurrenceRuleChange(e.target.value as RecurrenceRule)}
                      className="w-full pt-0.5 text-sm font-medium bg-transparent text-stone-900 dark:text-stone-100 appearance-none focus:outline-none pr-6 cursor-pointer"
                    >
                      {RECURRENCE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id} className="bg-white dark:bg-[#152036] text-stone-900 dark:text-stone-100">
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <svg className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </div>

                {/* Expanded custom interval / weekdays / stop rules when repeating */}
                {recurrence !== 'none' && (
                  <div className="p-3 bg-[#F7F3E7] dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#283A5C] rounded-xl space-y-2.5">
                    {recurrence === 'custom' && (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <label htmlFor="evt-rec-interval" className="text-xs font-medium text-stone-600 dark:text-stone-400">
                            Every
                          </label>
                          <input
                            id="evt-rec-interval"
                            type="number"
                            inputMode="numeric"
                            min={LIMITS.RECURRENCE_INTERVAL_MIN}
                            max={LIMITS.RECURRENCE_INTERVAL_MAX}
                            value={intervalDraft}
                            onChange={(e) => handleIntervalChange(e.target.value)}
                            onBlur={handleIntervalBlur}
                            className="w-16 px-2.5 py-1.5 text-xs tabular-nums bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                          />
                          <select
                            aria-label="Repeat interval unit"
                            value={currentUnit}
                            onChange={(e) => handleUnitChange(e.target.value as RecurrenceUnit)}
                            className="px-2.5 py-1.5 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                          >
                            {UNIT_OPTIONS.map((u) => (
                              <option key={u.id} value={u.id}>
                                {currentInterval === 1 ? u.singular : u.plural}
                              </option>
                            ))}
                          </select>
                        </div>

                        {currentUnit === 'week' && (
                          <div className="space-y-1.5">
                            <span className="block text-[11px] font-medium text-stone-600 dark:text-stone-400">
                              Repeat on
                            </span>
                            <div className="grid grid-cols-7 gap-1" role="group" aria-label="Repeat weekdays">
                              {WEEKDAY_ITEMS.map((day) => {
                                const selected = currentWeekdays.includes(day.code);
                                return (
                                  <button
                                    key={day.code}
                                    type="button"
                                    aria-label={day.full}
                                    aria-pressed={selected}
                                    onClick={() => toggleWeekday(day.code)}
                                    className={`py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                                      selected
                                        ? 'bg-[#1D2939] dark:bg-gold-500 text-white dark:text-stone-950 border-[#1D2939] dark:border-gold-500'
                                        : 'bg-white dark:bg-[#152036] text-stone-700 dark:text-stone-300 border-[#DAD1BA] dark:border-[#33486E]'
                                    }`}
                                  >
                                    {day.letter}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <label htmlFor="evt-rec-end-type" className="text-xs font-medium text-stone-600 dark:text-stone-400">
                        Ends
                      </label>
                      <select
                        id="evt-rec-end-type"
                        aria-label="When repeat stops"
                        value={currentEndType}
                        onChange={(e) => handleRecurrenceEndTypeChange(e.target.value as RecurrenceEndType)}
                        className="px-2.5 py-1.5 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-800 dark:text-stone-100"
                      >
                        <option value="never">Never</option>
                        <option value="date">On a date</option>
                        <option value="count">After N times</option>
                      </select>

                      {currentEndType === 'date' && (
                        <input
                          type="date"
                          aria-label="Repeat end date"
                          min={startDate || undefined}
                          value={currentEndDate}
                          onChange={(e) =>
                            setRecurrenceConfig(makeRecurrenceConfig({ endDate: e.target.value }, recurrence))
                          }
                          className="px-2.5 py-1.5 text-xs tabular-nums bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                        />
                      )}

                      {currentEndType === 'count' && (
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            type="number"
                            inputMode="numeric"
                            aria-label="Number of occurrences"
                            min={LIMITS.RECURRENCE_COUNT_MIN}
                            max={LIMITS.RECURRENCE_COUNT_MAX}
                            value={countDraft}
                            onChange={(e) => handleCountChange(e.target.value)}
                            onBlur={handleCountBlur}
                            className="w-16 px-2.5 py-1.5 text-xs tabular-nums bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                          />
                          <span className="text-xs text-stone-500 dark:text-stone-400">
                            {currentEndCount === 1 ? 'time' : 'times'}
                          </span>
                        </div>
                      )}
                    </div>

                    {recurrenceSummary && (
                      <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                        {recurrenceSummary}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Compact Location input with map-pin SVG */}
          <div className="space-y-2">
            <div className="bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 flex items-center gap-2.5 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
              <svg className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
                <circle cx="12" cy="10" r="3" />
              </svg>
              <div className="min-w-0 flex-1">
                <label htmlFor="evt-loc" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400 leading-tight">
                  Location:
                </label>
                <input
                  id="evt-loc"
                  type="text"
                  list={showSchoolSelector && savedSchools.length > 0 ? 'evt-saved-schools' : undefined}
                  maxLength={LIMITS.EVENT_LOCATION_MAX}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder={
                    category === 'health'
                      ? 'Hospital or clinic location'
                      : category === 'sports'
                        ? 'Venue or pitch location'
                        : showSchoolSelector
                          ? 'School or venue location'
                          : 'Event location'
                  }
                  className="w-full pt-0.5 text-sm font-medium bg-transparent text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none"
                />
              </div>
            </div>

            {/* Conditional School(s) one-tap chip selector (only when School or Inset is selected) */}
            {showSchoolSelector && (
              <div className="space-y-1.5 px-0.5">
                <span className="block text-[11px] font-medium text-stone-500 dark:text-stone-400">
                  School(s)
                </span>
                {savedSchools.length > 0 ? (
                  <>
                    <datalist id="evt-saved-schools">
                      {savedSchools.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                    <div className="flex flex-wrap gap-1.5">
                      {savedSchools.map((s) => {
                        const selected = parseSchoolList(location).some(
                          (item) => item.toLowerCase() === s.toLowerCase()
                        );
                        return (
                          <button
                            key={s}
                            type="button"
                            aria-pressed={selected}
                            onClick={() =>
                              setLocation((prev) =>
                                toggleSchoolInLocation(prev, s).slice(0, LIMITS.EVENT_LOCATION_MAX)
                              )
                            }
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-full border transition-colors ${
                              selected
                                ? 'bg-[#1D2939] dark:bg-gold-500 text-white dark:text-stone-950 border-[#1D2939] dark:border-gold-500 font-medium'
                                : 'bg-white dark:bg-[#111A2B] text-stone-700 dark:text-stone-300 border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                            }`}
                          >
                            {selected && (
                              <svg className="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="20 6 9 17 4 12" />
                              </svg>
                            )}
                            <span>{s}</span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    Type a school name in Location above — saved schools will appear here for one-tap selection.
                  </p>
                )}
              </div>
            )}

            {/* Health-specific clinician & reference fields */}
            {category === 'health' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
                  <label htmlFor="evt-clin" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    Doctor / department
                  </label>
                  <input
                    id="evt-clin"
                    type="text"
                    maxLength={LIMITS.EVENT_CLINICIAN_MAX}
                    value={clinician}
                    onChange={(e) => setClinician(e.target.value)}
                    placeholder="Doctor or clinic department"
                    className="w-full pt-0.5 text-sm bg-transparent text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none"
                  />
                </div>
                <div className="bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
                  <label htmlFor="evt-ref" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    Booking / letter ref
                  </label>
                  <input
                    id="evt-ref"
                    type="text"
                    maxLength={LIMITS.EVENT_REFERENCE_MAX}
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    placeholder="Booking or clinic reference"
                    className="w-full pt-0.5 text-sm font-mono tabular-nums bg-transparent text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Birthday-specific group & birth year */}
          {isBirthdayCategory(category) && (
            <div className="space-y-3 pt-1">
              {editingEvent?.sourceTag !== 'profile-birthday' &&
                (!editingEvent ||
                  !user ||
                  editingEvent.createdBy === user.uid ||
                  household?.ownerId === user.uid) && (
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                      Birthday group
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {BIRTHDAY_GROUPS.map((g) => {
                        const active = birthdayGroup === g.id;
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => handleBirthdayGroupChange(g.id)}
                            className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-[#1D2939] dark:bg-stone-100 text-white dark:text-stone-950 border-[#1D2939] dark:border-stone-100'
                                : 'bg-white dark:bg-[#111A2B] text-stone-700 dark:text-stone-300 border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                            }`}
                          >
                            {g.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              {editingEvent?.sourceTag === 'profile-birthday' && (
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  Synced from a saved profile — edit their role in Family &amp; settings.
                </p>
              )}
              <div className="flex items-center gap-3">
                <div className="w-44 bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
                  <label htmlFor="evt-byear" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    {birthdayGroup === 'anniversary' ? 'Year started' : 'Birth year (optional)'}
                  </label>
                  <input
                    id="evt-byear"
                    type="number"
                    min={LIMITS.BIRTH_YEAR_MIN}
                    max={LIMITS.BIRTH_YEAR_MAX}
                    value={birthYear}
                    onChange={(e) => setBirthYear(e.target.value)}
                    placeholder="YYYY"
                    className="w-full pt-0.5 text-sm tabular-nums bg-transparent text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none"
                  />
                </div>
                {(() => {
                  const parsedY = Number.parseInt(birthYear.trim(), 10);
                  const refYear =
                    Number.parseInt((startDate || '').slice(0, 4), 10) || new Date().getFullYear();
                  if (
                    !Number.isNaN(parsedY) &&
                    parsedY >= LIMITS.BIRTH_YEAR_MIN &&
                    parsedY <= refYear &&
                    refYear - parsedY >= 0 &&
                    refYear - parsedY <= 130
                  ) {
                    const age = refYear - parsedY;
                    return (
                      <span className="text-xs font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                        {birthdayGroup === 'anniversary'
                          ? `${age} ${age === 1 ? 'year' : 'years'}`
                          : age === 0
                            ? 'Born this year'
                            : `Turns ${age}`}
                      </span>
                    );
                  }
                  return null;
                })()}
              </div>
            </div>
          )}

          {/* Childcare toggle for holiday / inset / bank holiday */}
          {showHolidayOptions && (
            <label className="flex items-start gap-2.5 p-3 bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl text-sm text-stone-700 dark:text-stone-300 cursor-pointer">
              <input
                type="checkbox"
                checked={childcareNeeded}
                onChange={(e) => setChildcareNeeded(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded border-stone-300 dark:border-stone-600 accent-brand-700"
              />
              <span>
                <span className="text-xs font-semibold text-stone-900 dark:text-stone-100 block">
                  Childcare needed
                </span>
                <span className="text-[11px] text-stone-500 dark:text-stone-400">
                  Flags this break so cover can be arranged ahead of time.
                </span>
              </span>
            </label>
          )}

          {/* Who is this for? Circular Avatars */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400">
                {isBirthdayCategory(category) ? 'Link to member (optional)' : 'Who is this for?'}
              </span>
              <button
                type="button"
                onClick={() => setMemberIds([])}
                className={`text-xs transition-colors ${
                  memberIds.length === 0
                    ? 'font-semibold text-brand-700 dark:text-gold-400'
                    : 'text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'
                }`}
              >
                Everyone
              </button>
            </div>

            <MemberAvatarSelector
              profiles={orderedProfiles}
              selectedIds={memberIds}
              onToggle={toggleMember}
              size="xl"
              ringOffsetClass="ring-offset-[#FDFBF5] dark:ring-offset-[#152036]"
              addButton={
                !addingChildOpen
                  ? {
                      label: 'Add member',
                      onClick: () => {
                        const defaultColor = COLOR_CYCLE[profiles.length % COLOR_CYCLE.length];
                        setNewMemberRole(
                          isSchoolRelated ? 'child' : birthdayGroup === 'pet' ? 'pet' : 'other'
                        );
                        setNewMemberColor(defaultColor);
                        setNewMemberHexDraft(resolveMemberColorHex(defaultColor).toUpperCase());
                        setAddingChildOpen(true);
                      },
                    }
                  : undefined
              }
            />

            {addingChildOpen && (
              <div className="pt-1.5 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <MemberAvatar
                    name={newChildName.trim() || '?'}
                    role={isSchoolRelated ? 'child' : newMemberRole}
                    color={newMemberColor}
                    size="sm"
                    ariaHidden
                  />
                  <input
                    type="text"
                    autoFocus
                    maxLength={LIMITS.PROFILE_NAME_MAX}
                    value={newChildName}
                    onChange={(e) => setNewChildName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleQuickAddMember();
                      } else if (e.key === 'Escape') {
                        setAddingChildOpen(false);
                        setNewChildName('');
                      }
                    }}
                    placeholder={isSchoolRelated ? "Child's name" : 'Member or pet name'}
                    aria-label={isSchoolRelated ? "New child's name" : 'New member or pet name'}
                    className="flex-1 min-w-[130px] px-3 py-1.5 text-xs bg-white dark:bg-[#111A2B] border border-brand-600 rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none"
                  />
                  {!isSchoolRelated && (
                    <select
                      aria-label="Member role"
                      value={newMemberRole}
                      onChange={(e) => setNewMemberRole(e.target.value as MemberRole)}
                      className="px-2.5 py-1.5 text-xs bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-800 dark:text-stone-100"
                    >
                      {selectableMemberRoles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={savingChild || !newChildName.trim()}
                    onClick={() => void handleQuickAddMember()}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-[#1D2939] hover:bg-stone-800 dark:bg-gold-500 dark:text-stone-950 disabled:opacity-50 rounded-xl"
                  >
                    {savingChild ? '...' : 'Add'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingChildOpen(false);
                      setNewChildName('');
                    }}
                    aria-label="Cancel adding member"
                    className="p-1.5 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M18 6 6 18" />
                      <path d="m6 6 12 12" />
                    </svg>
                  </button>
                </div>

                {(() => {
                  const activeHex = resolveMemberColorHex(newMemberColor);
                  const isCustomHex = !isPresetMemberColor(newMemberColor);
                  return (
                    <div className="flex flex-wrap items-center gap-1.5 pl-1">
                      {COLOR_CYCLE.map((key) => {
                        const presetHex = MEMBER_COLORS[key].hex;
                        const selected = newMemberColor === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => {
                              setNewMemberColor(key);
                              setNewMemberHexDraft(presetHex.toUpperCase());
                            }}
                            aria-label={`Select ${MEMBER_COLORS[key].label}`}
                            style={{ backgroundColor: presetHex }}
                            className={`w-5 h-5 rounded-full flex items-center justify-center transition-transform ${
                              selected
                                ? 'ring-2 ring-offset-1 ring-stone-900 dark:ring-stone-100 dark:ring-offset-[#152036] scale-110'
                                : 'opacity-75 hover:opacity-100'
                            }`}
                          >
                            {selected && (
                              <svg
                                className="w-2.5 h-2.5"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke={getContrastTextColor(presetHex)}
                                strokeWidth="3"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <polyline points="20 6 9 17 4 12" />
                              </svg>
                            )}
                          </button>
                        );
                      })}
                      <label
                        title="Custom colour"
                        className={`relative w-5 h-5 rounded-full flex items-center justify-center cursor-pointer border border-[#DAD1BA] dark:border-[#33486E] ${
                          isCustomHex
                            ? 'ring-2 ring-offset-1 ring-stone-900 dark:ring-stone-100 dark:ring-offset-[#152036] scale-110'
                            : 'hover:scale-105'
                        }`}
                        style={
                          isCustomHex
                            ? { backgroundColor: activeHex }
                            : {
                                background:
                                  'conic-gradient(#ef4444, #f59e0b, #10b981, #06b6d4, #6366f1, #ec4899, #ef4444)',
                              }
                        }
                      >
                        <input
                          type="color"
                          aria-label="Pick custom member colour"
                          value={activeHex}
                          onChange={(e) => {
                            setNewMemberColor(e.target.value);
                            setNewMemberHexDraft(e.target.value.toUpperCase());
                          }}
                          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                        />
                        {!isCustomHex && (
                          <span className="w-2 h-2 rounded-full bg-white/90 dark:bg-[#111A2B]/90 pointer-events-none" />
                        )}
                      </label>
                      <input
                        type="text"
                        value={newMemberHexDraft}
                        maxLength={7}
                        spellCheck={false}
                        aria-label="Custom hex colour code"
                        onChange={(e) => {
                          const raw = e.target.value.toUpperCase();
                          setNewMemberHexDraft(raw);
                          if (/^#?[0-9A-F]{6}$/i.test(raw.trim())) {
                            const norm = normalizeHexColor(raw);
                            if (norm) setNewMemberColor(norm);
                          }
                        }}
                        onBlur={() => {
                          const norm = normalizeHexColor(newMemberHexDraft);
                          if (norm) {
                            setNewMemberColor(norm);
                            setNewMemberHexDraft(norm.toUpperCase());
                          } else {
                            setNewMemberHexDraft(resolveMemberColorHex(newMemberColor).toUpperCase());
                          }
                        }}
                        className="w-[74px] px-1.5 py-0.5 text-[11px] font-mono uppercase tabular-nums bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-800 dark:text-stone-100"
                      />
                    </div>
                  );
                })()}
              </div>
            )}
          </div>

          {/* Preparation Checklist */}
          <div className="space-y-2 pt-2 border-t border-[#ECE6D6] dark:border-[#223250]">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-stone-700 dark:text-stone-300">
                Preparation checklist
              </span>
              {checklist.length > 0 && (
                <span className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                  {checklist.filter((c) => c.done).length}/{checklist.length} done
                </span>
              )}
            </div>

            {checklist.length > 0 && (
              <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250] bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#283A5C] rounded-xl overflow-hidden">
                {checklist.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setChecklist((prev) =>
                          prev.map((c) => (c.id === item.id ? { ...c, done: !c.done } : c))
                        )
                      }
                      className="flex items-center gap-2 min-w-0 text-left flex-1"
                    >
                      {item.done ? (
                        <svg className="w-4 h-4 text-brand-700 dark:text-gold-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="9 11 12 14 22 4" />
                          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                        </svg>
                      ) : (
                        <svg className="w-4 h-4 text-stone-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <rect width="18" height="18" x="3" y="3" rx="2" />
                        </svg>
                      )}
                      <span
                        className={`truncate ${
                          item.done
                            ? 'line-through text-stone-400 dark:text-stone-500'
                            : 'text-stone-800 dark:text-stone-200'
                        }`}
                      >
                        {item.text}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setChecklist((prev) => prev.filter((c) => c.id !== item.id))}
                      aria-label={`Remove ${item.text}`}
                      className="p-1 text-stone-400 hover:text-rose-600 dark:hover:text-rose-400"
                    >
                      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M18 6 6 18" />
                        <path d="m6 6 12 12" />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                maxLength={LIMITS.CHECKLIST_TEXT_MAX}
                value={newCheckItem}
                onChange={(e) => setNewCheckItem(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCheckItem();
                  }
                }}
                placeholder={
                  category === 'health'
                    ? 'Add clinic item or reminder...'
                    : category === 'sports'
                      ? 'Add kit or equipment item...'
                      : isBirthdayCategory(category)
                        ? 'Add card, gift, or task...'
                        : 'Add something to pack or remember...'
                }
                className="flex-1 px-3 py-2 text-xs bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-brand-700 dark:focus:border-gold-400"
              />
              <button
                type="button"
                onClick={handleAddCheckItem}
                disabled={!newCheckItem.trim() || checklist.length >= LIMITS.CHECKLIST_MAX}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-40 rounded-xl transition-colors whitespace-nowrap"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14" />
                  <path d="M12 5v14" />
                </svg>
                <span>Add</span>
              </button>
            </div>
          </div>

          {/* Notes */}
          <div className="bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl px-3.5 py-2 focus-within:border-brand-700 dark:focus-within:border-gold-400 transition-colors">
            <label htmlFor="evt-notes" className="block text-[11px] font-medium text-stone-500 dark:text-stone-400">
              Notes (optional)
            </label>
            <textarea
              id="evt-notes"
              rows={2}
              maxLength={LIMITS.EVENT_NOTES_MAX}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Parking info, gift ideas, reference numbers, kit colours..."
              className="w-full pt-0.5 text-xs bg-transparent text-stone-900 dark:text-stone-100 placeholder:text-stone-400 resize-y focus:outline-none"
            />
          </div>

          {/* Private event (hide from Show / Display screens) */}
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white dark:bg-[#111A2B] border border-[#E3DCB8] dark:border-[#33486E] rounded-xl">
            <div className="flex items-start gap-2.5 min-w-0">
              <svg
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  isPrivate
                    ? 'text-brand-700 dark:text-gold-400'
                    : 'text-stone-400 dark:text-stone-500'
                }`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
                <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
                <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
                <line x1="2" x2="22" y1="2" y2="22" />
              </svg>
              <div className="min-w-0">
                <span className="text-xs font-semibold text-stone-900 dark:text-stone-100 block">
                  Private event
                </span>
                <span className="text-[11px] text-stone-500 dark:text-stone-400 block">
                  {displayMode
                    ? 'Hides from Show & Display screens immediately on save; stays visible in the main app.'
                    : 'Hidden from Show & Display screens; stays visible in this app.'}
                </span>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isPrivate}
              aria-label="Private event (hide from Show and Display screens)"
              onClick={() => setIsPrivate((prev) => !prev)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${
                isPrivate
                  ? 'bg-brand-700 dark:bg-gold-500'
                  : 'bg-stone-300 dark:bg-[#2B3D5E]'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-[#0D1422] shadow-sm transition-transform ${
                  isPrivate ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {editingEvent?.sourceUrl && isSafeHttpUrl(editingEvent.sourceUrl) && (
            <div className="text-[11px] text-stone-500 dark:text-stone-400 flex items-center gap-1.5 px-0.5">
              <span>Imported source:</span>
              <a
                href={editingEvent.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-brand-800 dark:text-brand-300 hover:underline truncate"
              >
                <span className="truncate">{editingEvent.sourceUrl}</span>
                <svg className="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  <polyline points="15 3 21 3 21 9" />
                  <line x1="10" x2="21" y1="14" y2="3" />
                </svg>
              </a>
            </div>
          )}

          {/* Edit-only secondary utility actions inside the scrollable body */}
          {editingEvent && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#ECE6D6] dark:border-[#223250]">
              <button
                type="button"
                onClick={handleDelete}
                disabled={saving}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  confirmDelete
                    ? 'bg-rose-600 text-white hover:bg-rose-700'
                    : 'text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                }`}
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 6h18" />
                  <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                  <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                </svg>
                <span>{confirmDelete ? 'Confirm delete' : 'Delete'}</span>
              </button>

              <div className="flex items-center gap-1">
                {onSyncToGoogle && (
                  <button
                    type="button"
                    onClick={() => onSyncToGoogle(editingEvent)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-[#EFEAE0] dark:hover:bg-[#223250] rounded-lg transition-colors whitespace-nowrap"
                  >
                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect width="18" height="18" x="3" y="4" rx="2" ry="2" />
                      <line x1="16" x2="16" y1="2" y2="6" />
                      <line x1="8" x2="8" y1="2" y2="6" />
                      <line x1="3" x2="21" y1="10" y2="10" />
                    </svg>
                    <span>Google</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    exportEventsToICS(
                      [editingEvent],
                      `${editingEvent.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'event'}.ics`
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-[#EFEAE0] dark:hover:bg-[#223250] rounded-lg transition-colors whitespace-nowrap"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" x2="12" y1="15" y2="3" />
                  </svg>
                  <span>.ics</span>
                </button>
                <button
                  type="button"
                  onClick={handleDuplicate}
                  disabled={saving}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-[#EFEAE0] dark:hover:bg-[#223250] rounded-lg transition-colors whitespace-nowrap"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                  </svg>
                  <span>Duplicate</span>
                </button>
              </div>
            </div>
          )}
        </form>

        {/* Pinned bottom CTA bar: single full-width primary button */}
        <div className="px-5 pt-2.5 pb-[max(1rem,var(--safe-bottom))] border-t border-[#ECE6D6] dark:border-[#223250] shrink-0 bg-[#FDFBF5] dark:bg-[#152036]">
          <button
            type="submit"
            form="event-drawer-form"
            disabled={saving}
            className="w-full h-12 text-sm font-semibold text-white bg-[#1D2939] hover:bg-[#151F2C] dark:bg-gold-500 dark:hover:bg-gold-400 dark:text-stone-950 disabled:opacity-60 rounded-xl shadow-sm active:scale-[0.99] transition-all flex items-center justify-center"
          >
            {saving ? 'Saving...' : editingEvent ? 'Save changes' : 'Add event'}
          </button>
        </div>
      </div>
    </div>
  );
}
